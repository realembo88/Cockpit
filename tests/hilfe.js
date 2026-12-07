/* Hilfen für die Tests: lädt die Browser-Skripte des Cockpits in Node – ohne Browser, ohne Zusatzpakete. */
"use strict";
process.env.TZ = "Europe/Berlin";            // die Tests rechnen mit deutscher Ortszeit
var fs = require("fs"), path = require("path"), vm = require("vm");
var ROOT = path.resolve(__dirname, "..");

function speicher() { var m = {}; return {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
  setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; }

/* Eine Logik-Datei laden (z. B. "vertraege/logic.js") und ihr Objekt zurückgeben (z. B. "VERTR") */
function lade(datei, name) {
  var ctx = { console: console, Date: Date, Math: Math, JSON: JSON, Intl: Intl, setTimeout: setTimeout, clearTimeout: clearTimeout };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, datei), "utf8"), ctx, { filename: datei });
  if (!ctx[name]) throw new Error(datei + " stellt " + name + " nicht bereit");
  return ctx[name];
}

/* assets/cockpit.js mit einem Minimal-Browser laden; liefert window.Cockpit */
function cockpit() {
  var klasse = { toggle: function () {}, add: function () {}, remove: function () {} };
  var ctx = { console: console, Date: Date, Math: Math, JSON: JSON, Intl: Intl, Promise: Promise,
    TextEncoder: TextEncoder, TextDecoder: TextDecoder, btoa: btoa, atob: atob,
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: function () { return 0; },
    localStorage: speicher(), sessionStorage: speicher(), navigator: { onLine: true, userAgent: "node" },
    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
    document: { currentScript: null, readyState: "complete", hidden: false, visibilityState: "visible", body: null,
      documentElement: { classList: klasse, style: { setProperty: function () {} } },
      addEventListener: function () {}, removeEventListener: function () {}, getElementById: function () { return null; } } };
  ctx.window = ctx; ctx.addEventListener = function () {}; ctx.dispatchEvent = function () {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "assets/cockpit.js"), "utf8"), ctx, { filename: "assets/cockpit.js" });
  return ctx.Cockpit;
}

/* alle Dateien mit einer der Endungen, ohne Git-Ordner */
function dateien(endungen, dir, out) {
  dir = dir || ROOT; out = out || [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    if (e.name === ".git" || e.name === "node_modules") return;
    var p = path.join(dir, e.name);
    if (e.isDirectory()) dateien(endungen, p, out);
    else if (endungen.indexOf(path.extname(e.name)) > -1) out.push(path.relative(ROOT, p).split(path.sep).join("/"));
  });
  return out.sort();
}
function lies(datei) { return fs.readFileSync(path.join(ROOT, datei), "utf8"); }

module.exports = { ROOT: ROOT, lade: lade, cockpit: cockpit, dateien: dateien, lies: lies };
