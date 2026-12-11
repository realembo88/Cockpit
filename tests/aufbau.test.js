/* Aufbau der App: Syntax aller Skripte, Offline-Liste des Service Workers, Sicherheitsregel */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var fs = require("fs"), path = require("path"), vm = require("vm");
var H = require("./hilfe.js");

test("alle JavaScript-Dateien sind fehlerfrei lesbar", function () {
  H.dateien([".js"]).forEach(function (f) {
    assert.doesNotThrow(function () { new vm.Script(H.lies(f), { filename: f }); }, f);
  });
});
test("alle Skripte in den HTML-Seiten sind fehlerfrei lesbar", function () {
  H.dateien([".html"]).forEach(function (f) {
    var re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi, m, i = 0;
    while ((m = re.exec(H.lies(f)))) { i++;
      if (/type="(application\/json|application\/ld\+json|text\/template)"/.test(m[1])) continue;
      (function (code, nr) { assert.doesNotThrow(function () { new vm.Script(code, { filename: f + "#" + nr }); }, f + " Skript " + nr); })(m[2], i);
    }
  });
});

/* Liste CORE aus sw.js lesen */
function core() { return vm.runInNewContext(H.lies("sw.js").match(/var CORE=(\[[\s\S]*?\]);/)[1]); }
/* Eigenständige Apps mit eigenem Offline-Speicher bzw. Dateien, die nicht zur Web-App gehören */
var OHNE = /^(advent|weihnachtsfeier|trainer|tests|tools|\.github|dokumente\/werkzeug|node_modules)\/|^(sw\.js|package\.json)$/;

test("Offline-Liste: jede eingetragene Datei gibt es", function () {
  core().forEach(function (u) {
    var p = u.replace(/^\.\//, ""); if (p === "" || /\/$/.test(p)) p += "index.html";
    assert.ok(fs.existsSync(path.join(H.ROOT, p)), "sw.js nennt " + u + ", die Datei fehlt");
  });
});
test("Offline-Liste: keine Seite und kein Skript fehlt", function () {
  var c = core();
  H.dateien([".html", ".js", ".css", ".json", ".webmanifest"]).filter(function (f) { return !OHNE.test(f); }).forEach(function (f) {
    assert.ok(c.indexOf(f) > -1, f + " steht nicht in der Liste CORE in sw.js – offline würde die Datei fehlen");
  });
});
test("jede Seite bindet nur Skripte ein, die es gibt", function () {
  H.dateien([".html"]).forEach(function (f) {
    var re = /<script[^>]*\bsrc="([^"]+)"/gi, m;
    while ((m = re.exec(H.lies(f)))) { if (/^https?:/.test(m[1])) continue;
      var p = path.join(H.ROOT, path.dirname(f), m[1].split("?")[0]);
      assert.ok(fs.existsSync(p), f + " bindet " + m[1] + " ein, die Datei fehlt");
    }
  });
});
test("Sicherheitsregel steht einheitlich in allen Seiten und kennt alle benutzten Server", function () {
  assert.deepEqual(require("../tools/csp.js").pruefen(), []);
});
