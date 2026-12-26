/**
 * Pure Web Serial rules for the door display setup (no Electron imports).
 *
 * The platform page /engineer/bus-displays installs firmware on an ESP32 door display
 * and sends it a sealed key over Web Serial (navigator.serial + esptool-js). The shell
 * allows Web Serial only for:
 *  - platform main frames on a page in SERIAL_PAGE_PATHS (or below it),
 *  - the USB-serial chips used on ESP32 boards (ESP_SERIAL_VENDOR_IDS),
 *  - a port the user clicks in the native picker (main.js, "select-serial-port").
 * WebUSB, WebHID and Web Bluetooth stay denied (lib/permissions.js).
 *
 * Electron 35 hands serial ports to the main process in two shapes; both are read here:
 *  - SerialPort ("select-serial-port", "serial-port-revoked"): camelCase, and vendorId /
 *    productId are DECIMAL strings ("4292" is 0x10C4; base::NumberToString in Electron).
 *  - setDevicePermissionHandler details.device for deviceType "serial": Chromium's stored
 *    port record, not a SerialPort. macOS/Linux: { name, vendor_id, product_id,
 *    serial_number, usb_driver (macOS only) } with numeric ids. Windows: { name,
 *    device_instance_id } such as "USB\VID_10C4&PID_EA60\0001". Ports that Chromium
 *    cannot recognise after a replug (no USB serial number, for example) never reach
 *    that handler; Electron keeps their grant itself until they are unplugged.
 */
const { resolveWebOrigin, isPlatformUrl } = require("./url-policy");

/** Platform pages (and the pages below them) that may use Web Serial. One path per line. */
const SERIAL_PAGE_PATHS = Object.freeze([
  "/engineer/bus-displays", // ESP32 door display: firmware install and sealed key
]);

/** USB-serial chips on ESP32 boards: USB vendor id -> name shown in the picker. */
const ESP_SERIAL_VENDORS = new Map([
  [0x10c4, "Silicon Labs CP210x"],
  [0x1a86, "WCH CH340/CH343/CH9102"],
  [0x0403, "FTDI"],
  [0x303a, "Espressif USB"],
]);
const ESP_SERIAL_VENDOR_IDS = Object.freeze([...ESP_SERIAL_VENDORS.keys()]);

const MAX_NAME_LENGTH = 60;
const MAX_PORT_NAME_LENGTH = 40;

/** The platform origin must be one resolveWebOrigin accepts: https, or http on localhost only. */
function isTrustedWebOrigin(webOrigin) {
  try {
    return typeof webOrigin === "string" && webOrigin !== "" && resolveWebOrigin(webOrigin) === webOrigin;
  } catch {
    return false;
  }
}

/**
 * True when `raw` is a platform page that may use Web Serial: exactly the platform
 * origin (same rule as navigation) and a path in SERIAL_PAGE_PATHS or below it.
 */
function isSerialPageUrl(raw, webOrigin) {
  if (!isTrustedWebOrigin(webOrigin) || !isPlatformUrl(raw, webOrigin)) return false;
  const url = new URL(raw);
  // blob: URLs report the origin of the page that made them; only real pages count.
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return SERIAL_PAGE_PATHS.some((page) => url.pathname === page || url.pathname.startsWith(`${page}/`));
}

/**
 * A 16-bit USB id: a number, a decimal string (what Electron sends) or a hex string
 * with a 0x prefix in any case. Bare hex such as "10C4" is refused: without the prefix
 * it cannot be told apart from Electron's decimal strings ("1027" is FTDI in decimal).
 */
function parseUsbId(value) {
  /** @type {number | null} */
  let id = null;
  if (typeof value === "number") id = value;
  else if (typeof value === "string" && /^0x[0-9a-f]{1,4}$/i.test(value)) id = parseInt(value.slice(2), 16);
  else if (typeof value === "string" && /^(0|[1-9][0-9]{0,4})$/.test(value)) id = Number(value);
  return id !== null && Number.isInteger(id) && id >= 0 && id <= 0xffff ? id : null;
}

/** First defined value of a SerialPort key or its stored-record key. */
function field(device, camelKey, snakeKey) {
  return device[camelKey] !== undefined && device[camelKey] !== null ? device[camelKey] : device[snakeKey];
}

function windowsInstanceId(device) {
  const id = field(device, "deviceInstanceId", "device_instance_id");
  return typeof id === "string" && id ? id : null;
}

function isBluetoothPort(device) {
  return device.bluetooth_device_path !== undefined && device.bluetooth_device_path !== null;
}

/** USB vendor id of a port in either shape, or null. */
function vendorIdOf(device) {
  if (!device || typeof device !== "object") return null;
  const explicit = field(device, "vendorId", "vendor_id");
  if (explicit !== undefined && explicit !== null) return parseUsbId(explicit);
  // Windows records carry only the instance id. Chromium reads the vendor id from it
  // with the same pattern (first "VID_<hex>", serial_device_enumerator_win.cc).
  const instanceId = windowsInstanceId(device);
  const match = instanceId ? /VID_([0-9a-fA-F]+)/.exec(instanceId) : null;
  const id = match ? parseInt(match[1], 16) : NaN;
  return Number.isInteger(id) && id <= 0xffff ? id : null;
}

/** True for a USB-serial chip used on ESP32 boards (by USB vendor id). Bluetooth ports never match. */
function isAllowedSerialDevice(device) {
  if (!device || typeof device !== "object" || isBluetoothPort(device)) return false;
  const vendorId = vendorIdOf(device);
  return vendorId !== null && ESP_SERIAL_VENDOR_IDS.includes(vendorId);
}

/**
 * Identity of a port that is the same in both shapes, so a click in the picker
 * (SerialPort) can be matched in the device permission check (stored record). It uses
 * what Chromium uses to recognise a port again: the Windows instance id, or vendor id +
 * product id + USB serial number (+ driver name on macOS). Null when Chromium cannot
 * recognise the port again; Electron then keeps the grant itself.
 */
function serialDeviceKey(device) {
  if (!device || typeof device !== "object" || isBluetoothPort(device)) return null;
  const instanceId = windowsInstanceId(device);
  if (instanceId) return JSON.stringify(["win", instanceId]);
  const vendorId = vendorIdOf(device);
  const productId = parseUsbId(field(device, "productId", "product_id"));
  const serial = field(device, "serialNumber", "serial_number");
  const driver = field(device, "usbDriverName", "usb_driver");
  if (vendorId === null || productId === null || typeof serial !== "string" || !serial) return null;
  return JSON.stringify(["usb", vendorId, productId, serial, typeof driver === "string" ? driver : ""]);
}

/** Device-supplied text made safe for one line: no control or bidi characters, bounded length. */
function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join("").trimEnd()}…` : text;
}

/**
 * Button label for the native picker, e.g. "CP2102N USB to UART Bridge Controller (COM3)".
 * The port name stays visible so two identical boards can be told apart.
 */
function portLabel(port) {
  const p = port && typeof port === "object" ? port : {};
  const vendorId = vendorIdOf(p);
  const name =
    cleanText(p.displayName, MAX_NAME_LENGTH) || (vendorId !== null && ESP_SERIAL_VENDORS.get(vendorId)) || "USB serial device";
  const where = cleanText(p.portName, MAX_PORT_NAME_LENGTH);
  return where && where !== name ? `${name} (${where})` : name;
}

module.exports = {
  SERIAL_PAGE_PATHS,
  ESP_SERIAL_VENDOR_IDS,
  isSerialPageUrl,
  isAllowedSerialDevice,
  serialDeviceKey,
  portLabel,
};
