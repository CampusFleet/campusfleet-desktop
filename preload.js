const { contextBridge } = require("electron");
const pkg = require("./package.json");

contextBridge.exposeInMainWorld("campusfleetDesktop", {
  isDesktop: true,
  version: pkg.version,
  platform: process.platform,
});
