#!/usr/bin/env node
/* version.js – setzt die Versionsnummer des Offline-Speichers (VERSION in sw.js) automatisch.

   Die Nummer besteht aus dem Datum und einer Prüfsumme über alle Dateien der Offline-Liste (CORE).
   Ändert sich eine dieser Dateien, ändert sich die Prüfsumme – der Browser legt dann den Offline-Speicher neu an.
   Ändert sich nichts, bleibt die Nummer, wie sie ist.

       node tools/version.js            → sw.js bei Bedarf anpassen
       node tools/version.js --pruefen  → nur melden, ob die Nummer aktuell ist

   Auf GitHub erledigt das die Aktion „Prüfen“ (.github/workflows/pruefen.yml) nach jedem Push von selbst. */
"use strict";
var fs = require("fs"), path = require("path"), crypto = require("crypto"), vm = require("vm");
var ROOT = path.resolve(__dirname, ".."), SW = path.join(ROOT, "sw.js");

function stand() {
  var sw = fs.readFileSync(SW, "utf8");
  var core = vm.runInNewContext(sw.match(/var CORE=(\[[\s\S]*?\]);/)[1]);
  var h = crypto.createHash("sha256");
  /* sw.js selbst zählt mit – aber ohne die Zeile mit der Versionsnummer */
  h.update(sw.replace(/var VERSION="[^"]*";/, ""));
  core.map(function (u) { var p = u.replace(/^\.\//, ""); return (p === "" || /\/$/.test(p)) ? p + "index.html" : p; })
    .filter(function (p, i, a) { return a.indexOf(p) === i; }).sort()
    .forEach(function (p) { h.update("\n" + p + "\n"); h.update(fs.readFileSync(path.join(ROOT, p))); });
  var alt = (sw.match(/var VERSION="([^"]*)";/) || [])[1] || "";
  return { sw: sw, alt: alt, summe: h.digest("hex").slice(0, 8) };
}
function heute() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }

var s = stand(), aktuell = new RegExp("-" + s.summe + "$").test(s.alt);
if (process.argv.indexOf("--pruefen") > -1) {
  console.log(aktuell ? "Versionsnummer aktuell: " + s.alt : "Versionsnummer veraltet: " + s.alt + " (Prüfsumme jetzt " + s.summe + ")");
  process.exit(aktuell ? 0 : 1);
}
if (aktuell) console.log("Unverändert: " + s.alt);
else {
  var neu = "cockpit-" + heute() + "-" + s.summe;
  fs.writeFileSync(SW, s.sw.replace(/var VERSION="[^"]*";/, 'var VERSION="' + neu + '";'));
  console.log("Neue Versionsnummer: " + neu + " (vorher " + s.alt + ")");
}
