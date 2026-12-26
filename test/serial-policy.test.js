// Unit tests for the Web Serial rules (door display setup). Run with `npm test`.
const test = require("node:test");
const assert = require("node:assert/strict");
const serial = require("../lib/serial-policy");
const { decidePermissionRequest, decidePermissionCheck, decideDevicePermission } = require("../lib/permissions");

const WEB = "https://campusfleet.vercel.app";
const PAGE = `${WEB}/engineer/bus-displays`;

// Port shapes as Electron 35.7.5 builds them (shell/common/gin_converters/serial_port_info_converter.h
// and shell/browser/serial/serial_chooser_context.cc); the values are examples.
// "select-serial-port" SerialPort on macOS: ids are decimal strings (4292 = 0x10C4, 60000 = 0xEA60).
const MAC_PORT = {
  portId: "6F1B2C3D4E5F",
  portName: "cu.usbserial-0001",
  displayName: "CP2102N USB to UART Bridge Controller",
  vendorId: "4292",
  productId: "60000",
  serialNumber: "0001",
  usbDriverName: "AppleUSBSLCOM",
};
// setDevicePermissionHandler details.device for the same port on macOS (Chromium's stored record).
const MAC_RECORD = {
  name: "CP2102N USB to UART Bridge Controller",
  vendor_id: 4292,
  product_id: 60000,
  serial_number: "0001",
  usb_driver: "AppleUSBSLCOM",
};
// Windows: the record holds only the instance id; the vendor id is read from "VID_<hex>".
const WIN_PORT = {
  portId: "A1B2C3",
  portName: "COM3",
  displayName: "USB-SERIAL CH340",
  vendorId: "6790",
  productId: "29987",
  deviceInstanceId: "USB\\VID_1A86&PID_7523\\5&2C8B3C2&0&2",
};
const WIN_RECORD = { name: "USB-SERIAL CH340", device_instance_id: "USB\\VID_1A86&PID_7523\\5&2C8B3C2&0&2" };

test("serial pages: one listed path, exact platform origin", () => {
  assert.deepEqual(serial.SERIAL_PAGE_PATHS, ["/engineer/bus-displays"]);
  assert.ok(Object.isFrozen(serial.SERIAL_PAGE_PATHS));

  for (const good of [
    PAGE,
    `${PAGE}/`,
    `${PAGE}/bus-7`,
    `${PAGE}?bus=7#key`,
    "https://CAMPUSFLEET.vercel.app:443/engineer/bus-displays",
    `${WEB}/engineer/x/../bus-displays`,
  ]) {
    assert.ok(serial.isSerialPageUrl(good, WEB), `should allow ${good}`);
  }

  for (const bad of [
    // Other paths on the platform.
    `${WEB}/`,
    `${WEB}/engineer`,
    `${WEB}/engineer/bus-display`,
    `${WEB}/engineer/bus-displays-old`,
    `${WEB}/engineer/bus-displaysX/y`,
    `${WEB}/Engineer/Bus-Displays`,
    `${WEB}/engineer/bus%2Ddisplays`,
    `${WEB}/engineer/bus-displays/../admin`,
    `${WEB}/engineer/bus-displays/%2e%2e/admin`,
    `${WEB}/admin?next=/engineer/bus-displays`,
    `${WEB}/#/engineer/bus-displays`,
    `${WEB}/api/engineer/bus-displays`,
    `${WEB}/x/engineer/bus-displays`,
    // Lookalike or different hosts, ports and schemes.
    "https://campusfleet.vercel.app.evil.com/engineer/bus-displays",
    "https://evilcampusfleet.vercel.app/engineer/bus-displays",
    "https://sub.campusfleet.vercel.app/engineer/bus-displays",
    "https://campusfleet.vercel.app./engineer/bus-displays",
    "https://campusfleet.vercel.app:8443/engineer/bus-displays",
    "https://evil.com/engineer/bus-displays",
    "http://campusfleet.vercel.app/engineer/bus-displays",
    `blob:${PAGE}`,
    "file:///engineer/bus-displays",
    "cf-shell://local/engineer/bus-displays",
    "javascript:alert(1)//engineer/bus-displays",
    "about:blank",
    "",
    null,
    undefined,
    42,
  ]) {
    assert.ok(!serial.isSerialPageUrl(bad, WEB), `should refuse ${String(bad)}`);
  }
});

test("serial pages: http only for localhost, like CAMPUSFLEET_WEB_URL", () => {
  const LOCAL = "http://localhost:3000";
  assert.ok(serial.isSerialPageUrl(`${LOCAL}/engineer/bus-displays`, LOCAL));
  assert.ok(serial.isSerialPageUrl("http://127.0.0.1:3000/engineer/bus-displays", "http://127.0.0.1:3000"));
  assert.ok(!serial.isSerialPageUrl("http://localhost:3001/engineer/bus-displays", LOCAL));
  assert.ok(!serial.isSerialPageUrl("https://localhost:3000/engineer/bus-displays", LOCAL));
  // An origin the shell would never accept as CAMPUSFLEET_WEB_URL never gets serial.
  assert.ok(!serial.isSerialPageUrl("http://campusfleet.vercel.app/engineer/bus-displays", "http://campusfleet.vercel.app"));
  assert.ok(!serial.isSerialPageUrl("http://192.168.1.5:3000/engineer/bus-displays", "http://192.168.1.5:3000"));
  assert.ok(!serial.isSerialPageUrl(PAGE, `${WEB}/`));
  assert.ok(!serial.isSerialPageUrl(PAGE, ""));
  assert.ok(!serial.isSerialPageUrl(PAGE, undefined));
});

test("serial devices: ESP32 USB-serial vendor ids as numbers, decimal or 0x hex strings", () => {
  assert.deepEqual(serial.ESP_SERIAL_VENDOR_IDS, [0x10c4, 0x1a86, 0x0403, 0x303a]);
  const vendor = (vendorId) => serial.isAllowedSerialDevice({ portId: "p", portName: "x", vendorId });

  // Numbers.
  for (const id of [0x10c4, 0x1a86, 0x0403, 0x303a]) assert.ok(vendor(id), `number ${id}`);
  // Decimal strings: the format of Electron's SerialPort.vendorId.
  for (const id of ["4292", "6790", "1027", "12346"]) assert.ok(vendor(id), `decimal ${id}`);
  // Hex strings with 0x, any case.
  for (const id of ["0x10C4", "0x10c4", "0X10C4", "0x1A86", "0x1a86", "0x0403", "0x403", "0x303A", "0x303a", "0X303a"]) {
    assert.ok(vendor(id), `hex ${id}`);
  }
  // Stored records from the device permission check (numbers, or the Windows instance id).
  assert.ok(serial.isAllowedSerialDevice(MAC_RECORD));
  assert.ok(serial.isAllowedSerialDevice(WIN_RECORD));
  assert.ok(serial.isAllowedSerialDevice({ name: "FT232R", device_instance_id: "FTDIBUS\\VID_0403+PID_6001+A703X87GA\\0000" }));
  assert.ok(serial.isAllowedSerialDevice({ name: "USB JTAG", device_instance_id: "USB\\VID_303A&PID_1001&MI_00\\7&1" }));
  assert.ok(serial.isAllowedSerialDevice({ name: "CP2102", device_instance_id: "USB\\VID_10c4&PID_EA60\\0001" }));
  // Same pattern as Chromium's Windows enumerator: "VID_" is case-sensitive, the hex digits are not.
  assert.ok(!serial.isAllowedSerialDevice({ name: "USB JTAG", device_instance_id: "usb\\vid_303a&pid_1001&mi_00\\7&1" }));

  // Other chips: Arduino 0x2341 (9025), Prolific 0x067B (1659), and 0x0193 written in decimal ("403"),
  // which would look like FTDI if decimal strings were read as hex.
  for (const id of [0x2341, "9025", "0x2341", 0x067b, "1659", "403", 0x4292, 0, "0"]) assert.ok(!vendor(id), `other ${id}`);
  assert.ok(!serial.isAllowedSerialDevice({ name: "Uno", device_instance_id: "USB\\VID_2341&PID_0043\\8573" }));
  assert.ok(!serial.isAllowedSerialDevice({ name: "Uno", vendor_id: 9025, product_id: 67, serial_number: "1" }));
  // Malformed or ambiguous values are refused, never guessed.
  for (const id of ["10C4", "1a86", "0403", "4292 ", " 4292", "", "0x", "0x10C4G", "0x110C4", "-4292", "65536", 65536, -1, 4292.5, NaN, true, [4292], {}]) {
    assert.ok(!vendor(id), `malformed ${JSON.stringify(id)}`);
  }
  // No vendor id at all: Bluetooth ports, plain UARTs, junk. The first two are what Electron 35.7.5
  // listed on a Mac with no board attached.
  assert.ok(!serial.isAllowedSerialDevice({ portId: "9569747A054094D49D91A7A5E54C72B7", portName: "cu.Bluetooth-Incoming-Port" }));
  assert.ok(!serial.isAllowedSerialDevice({ portId: "5A113045A3295813CD5FB3A148559449", portName: "cu.debug-console" }));
  assert.ok(!serial.isAllowedSerialDevice({ portId: "p", portName: "ttyS0" }));
  assert.ok(!serial.isAllowedSerialDevice({ name: "HC-05", bluetooth_device_path: "00:11:22:33:44:55" }));
  assert.ok(!serial.isAllowedSerialDevice({ name: "x", vendor_id: 4292, bluetooth_device_path: "00:11:22:33:44:55" }));
  assert.ok(!serial.isAllowedSerialDevice({ name: "x", device_instance_id: "BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_VID&0001005D_PID&0223\\7&1" }));
  for (const junk of [null, undefined, "4292", 4292, []]) assert.ok(!serial.isAllowedSerialDevice(junk));
});

test("serial device key: the picker's SerialPort matches the stored record", () => {
  assert.ok(serial.serialDeviceKey(MAC_PORT));
  assert.equal(serial.serialDeviceKey(MAC_PORT), serial.serialDeviceKey(MAC_RECORD));
  assert.equal(serial.serialDeviceKey(WIN_PORT), serial.serialDeviceKey(WIN_RECORD));
  const linuxPort = { portId: "p", portName: "ttyUSB0", displayName: "CP2102", vendorId: "4292", productId: "60000", serialNumber: "0001" };
  const linuxRecord = { name: "CP2102", vendor_id: 4292, product_id: 60000, serial_number: "0001" };
  assert.equal(serial.serialDeviceKey(linuxPort), serial.serialDeviceKey(linuxRecord));

  assert.notEqual(serial.serialDeviceKey(MAC_PORT), serial.serialDeviceKey({ ...MAC_RECORD, serial_number: "0002" }));
  assert.notEqual(serial.serialDeviceKey(MAC_PORT), serial.serialDeviceKey({ ...MAC_RECORD, usb_driver: "AppleUSBCHCOM" }));
  assert.notEqual(serial.serialDeviceKey(MAC_PORT), serial.serialDeviceKey({ ...MAC_RECORD, product_id: 60001 }));
  // Ports Chromium cannot recognise after a replug have no key (Electron keeps their grant).
  assert.equal(serial.serialDeviceKey({ ...MAC_PORT, serialNumber: undefined }), null);
  assert.equal(serial.serialDeviceKey({ name: "x", token: "AAAA" }), null);
  assert.equal(serial.serialDeviceKey({ name: "HC-05", bluetooth_device_path: "00:11:22:33:44:55" }), null);
  assert.equal(serial.serialDeviceKey(null), null);
});

test("portLabel: readable, one line, bounded", () => {
  assert.equal(serial.portLabel({ ...WIN_PORT, displayName: "CP2102N USB to UART Bridge Controller" }), "CP2102N USB to UART Bridge Controller (COM3)");
  assert.equal(serial.portLabel({ portId: "p", portName: "ttyUSB0", vendorId: "6790" }), "WCH CH340/CH343/CH9102 (ttyUSB0)");
  assert.equal(serial.portLabel({ portId: "p", portName: "cu.usbmodem1101", vendorId: "12346" }), "Espressif USB (cu.usbmodem1101)");
  assert.equal(serial.portLabel({ portId: "p", portName: "ttyS0" }), "USB serial device (ttyS0)");
  assert.equal(serial.portLabel({ portId: "p", portName: "", displayName: "FT232R USB UART" }), "FT232R USB UART");
  assert.equal(serial.portLabel(null), "USB serial device");
  // Device-supplied names cannot add lines or reorder text.
  assert.equal(serial.portLabel({ portName: "COM4", displayName: "Board\u202Egnp.exe\nOK\u0000" }), "Board gnp.exe OK (COM4)");
  const long = serial.portLabel({ portName: "COM5", displayName: "A".repeat(200) });
  assert.ok(long.length <= 60 + " (COM5)".length, long);
  assert.ok(long.endsWith("… (COM5)"));
});

test("permission check: serial only for a platform main frame on the door display page", () => {
  // As logged from Electron 35.7.5 for navigator.serial.requestPort(): requestingOrigin is the
  // full webContents URL, details describe the top-level frame.
  const check = (pageUrl, extra = {}, origin = pageUrl) =>
    decidePermissionCheck("serial", origin, { requestingUrl: pageUrl, isMainFrame: true, securityOrigin: `${WEB}/`, ...extra }, WEB, pageUrl);
  assert.equal(check(PAGE), true);
  assert.equal(check(`${PAGE}/bus-7?x=1`), true);
  assert.equal(check(PAGE, {}, `${WEB}/`), true);

  assert.equal(check(`${WEB}/engineer`), false);
  assert.equal(check(`${WEB}/admin`), false);
  assert.equal(check(`${WEB}/engineer/bus-displays-old`), false);
  assert.equal(check(PAGE, { isMainFrame: false }), false);
  assert.equal(check(PAGE, { isMainFrame: undefined }), false);
  assert.equal(check("https://evil.com/engineer/bus-displays"), false);
  assert.equal(check("https://campusfleet.vercel.app.evil.com/engineer/bus-displays"), false);
  assert.equal(check(PAGE, {}, "https://evil.com"), false);
  assert.equal(decidePermissionCheck("serial", WEB, { requestingUrl: "https://evil.com/engineer/bus-displays", isMainFrame: true }, WEB, PAGE), false);

  // Without details.requestingUrl the webContents URL decides.
  assert.equal(decidePermissionCheck("serial", WEB, { isMainFrame: true }, WEB, PAGE), true);
  assert.equal(decidePermissionCheck("serial", WEB, { isMainFrame: true }, WEB, `${WEB}/chat`), false);
  assert.equal(decidePermissionCheck("serial", WEB, { isMainFrame: true }, WEB, ""), false);
  assert.equal(decidePermissionCheck("serial", WEB, { isMainFrame: true }, WEB), false);
  // details.requestingUrl wins over the webContents URL.
  assert.equal(decidePermissionCheck("serial", WEB, { requestingUrl: `${WEB}/chat`, isMainFrame: true }, WEB, PAGE), false);

  // WebUSB and WebHID stay denied, also on the door display page.
  for (const permission of ["usb", "hid"]) {
    assert.equal(decidePermissionCheck(permission, PAGE, { requestingUrl: PAGE, isMainFrame: true }, WEB, PAGE), false, permission);
  }
  // Other permissions on the page behave as before.
  assert.equal(decidePermissionCheck("notifications", PAGE, { requestingUrl: PAGE, isMainFrame: true }, WEB, PAGE), true);
  assert.equal(decidePermissionCheck("clipboard-read", PAGE, { requestingUrl: PAGE, isMainFrame: true }, WEB, PAGE), false);
});

test("permission request: serial follows the same page rule; usb and hid denied", () => {
  assert.equal(decidePermissionRequest("serial", { requestingUrl: PAGE, isMainFrame: true }, WEB), "allow");
  assert.equal(decidePermissionRequest("serial", { requestingUrl: `${WEB}/chat`, isMainFrame: true }, WEB), "deny");
  assert.equal(decidePermissionRequest("serial", { requestingUrl: PAGE, isMainFrame: false }, WEB), "deny");
  assert.equal(decidePermissionRequest("serial", { requestingUrl: "https://evil.com/engineer/bus-displays", isMainFrame: true }, WEB), "deny");
  assert.equal(decidePermissionRequest("serial", {}, WEB), "deny");
  assert.equal(decidePermissionRequest("usb", { requestingUrl: PAGE, isMainFrame: true }, WEB), "deny");
  assert.equal(decidePermissionRequest("hid", { requestingUrl: PAGE, isMainFrame: true }, WEB), "deny");
});

test("device permission: serial, platform origin, ESP32 chip, picked by the user", () => {
  const granted = new Set([serial.serialDeviceKey(MAC_PORT), serial.serialDeviceKey(WIN_PORT)]);
  const device = (extra) => decideDevicePermission({ deviceType: "serial", origin: WEB, device: MAC_RECORD, ...extra }, WEB, granted);

  assert.equal(device({}), true);
  assert.equal(device({ device: WIN_RECORD }), true);
  // Not picked in this run (another board of the same model), or nothing picked yet.
  assert.equal(device({ device: { ...MAC_RECORD, serial_number: "0002" } }), false);
  assert.equal(decideDevicePermission({ deviceType: "serial", origin: WEB, device: MAC_RECORD }, WEB, new Set()), false);
  assert.equal(decideDevicePermission({ deviceType: "serial", origin: WEB, device: MAC_RECORD }, WEB, undefined), false);
  // Origin must be exactly the platform.
  for (const origin of ["https://evil.com", "http://campusfleet.vercel.app", "https://campusfleet.vercel.app.evil.com", "", undefined]) {
    assert.equal(device({ origin }), false, String(origin));
  }
  // Other chips are refused even if a key for them were present.
  const uno = { name: "Uno", vendor_id: 9025, product_id: 67, serial_number: "8573" };
  assert.equal(decideDevicePermission({ deviceType: "serial", origin: WEB, device: uno }, WEB, new Set([serial.serialDeviceKey(uno)])), false);
  assert.equal(device({ device: { name: "HC-05", bluetooth_device_path: "00:11:22:33:44:55" } }), false);
  // WebUSB and WebHID devices are always refused, whatever the vendor.
  assert.equal(device({ deviceType: "usb", device: { deviceId: "1", vendorId: 0x10c4, productId: 0xea60, serialNumber: "0001" } }), false);
  assert.equal(device({ deviceType: "hid", device: { deviceId: "1", name: "x", vendorId: 0x303a, productId: 0x1001 } }), false);
  assert.equal(device({ deviceType: "usb" }), false);
  assert.equal(decideDevicePermission(null, WEB, granted), false);
});
