#!/usr/bin/env node
/* csp.js – Sicherheitsregel (Content-Security-Policy) für alle Seiten des Cockpits.

   Die Regel steht als <meta>-Zeile im Kopf jeder HTML-Datei und sagt dem Browser,
   mit welchen Servern die Seite sprechen darf. Alles andere blockt der Browser.
   Sollte je fremder Code in eine Seite geraten (z. B. über einen importierten Text),
   kann er Daten und Token nicht per Abruf an einen fremden Server schicken.

   Grenzen dieser leichten Fassung: Skripte, die direkt in der Seite stehen, laufen weiterhin
   ('unsafe-inline') – die Regel verhindert also nicht das Einschleusen, sondern das Abfließen.
   Das Öffnen eines Links oder einer fremden Adresse im Browser lässt sich so nicht sperren.

   NEUEN DIENST ANBINDEN: Adresse unten bei SERVER eintragen, dann
       node tools/csp.js            → schreibt die Zeile in alle Seiten
       node tools/csp.js --pruefen  → prüft nur (läuft auch in den Tests)
   Ohne Eintrag blockt der Browser den Abruf – in der Konsole steht dann „Content Security Policy“. */
"use strict";
var fs = require("fs"), path = require("path");
var ROOT = path.resolve(__dirname, "..");

/* Server, die die Seiten per Abruf (fetch) ansprechen dürfen */
var SERVER = [
  "https://api.github.com",              // Sync mit dem Daten-Repo
  "https://raw.githubusercontent.com",   // kurse.json / turtle.json aus den GitHub-Aktionen
  "https://api.frankfurter.dev",         // Wechselkurs
  "https://api.frankfurter.app",         // Wechselkurs (Ersatzadresse)
  "https://api.gold-api.com",            // Edelmetallpreise
  "https://finnhub.io",                  // Aktienkurs (nur mit eigenem Schlüssel)
  "https://api.allorigins.win",          // Umweg für Yahoo/Stooq, falls kurse.json veraltet ist
  "https://api.open-meteo.com",          // Wetter
  "https://archive-api.open-meteo.com",  // Wetter-Archiv
  "https://geocoding-api.open-meteo.com",// Ortssuche fürs Wetter
  "https://login.smoobu.com",            // Ferienwohnung: Buchungen
  "https://cdnjs.cloudflare.com"         // Chart.js und pdf.js (samt Hilfsdateien)
];
/* Server, von denen Skripte geladen werden dürfen */
var SKRIPTE = ["https://cdnjs.cloudflare.com"];

var REGEL = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' " + SKRIPTE.join(" "),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "frame-src 'self' blob:",
  "object-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' " + SERVER.join(" "),
  "base-uri 'self'",
  "form-action 'self'"
].join("; ");
var ZEILE = '<meta http-equiv="Content-Security-Policy" content="' + REGEL + '">';
var MUSTER = /<meta http-equiv="Content-Security-Policy"[^>]*>\n?/i;

function seiten(dir, out) {
  out = out || [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    if (e.name === ".git" || e.name === "node_modules") return;
    var p = path.join(dir, e.name);
    if (e.isDirectory()) seiten(p, out); else if (/\.html$/.test(e.name)) out.push(p);
  });
  return out.sort();
}
/* Adressen, die im Code per Abruf oder als Skript verwendet werden (reine Links zum Anklicken zählen nicht) */
function benutzteServer() {
  var hosts = {};
  (function lauf(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
      if (/^(\.git|\.github|node_modules|tools|tests|werkzeug)$/.test(e.name)) return;
      var p = path.join(dir, e.name);
      if (e.isDirectory()) return lauf(p);
      if (!/\.(html|js)$/.test(e.name)) return;
      var t = fs.readFileSync(p, "utf8").replace(/href="https?:\/\/[^"]*"/g, "");
      (t.match(/https:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}/g) || []).forEach(function (h) { (hosts[h] = hosts[h] || []).push(path.relative(ROOT, p)); });
    });
  })(ROOT);
  return hosts;
}
/* Adressen im Code, die nie abgerufen werden: über den Umweg-Server geholt, bloße Links oder Texte */
var NUR_TEXT = ["https://query1.finance.yahoo.com", "https://stooq.com", "https://github.com", "https://realembo88.github.io",
  "https://www.bbk.bund.de", "https://www.ernaehrungsvorsorge.de", "https://wa.me"];

function pruefen() {
  var fehler = [];
  seiten(ROOT).forEach(function (p) {
    var t = fs.readFileSync(p, "utf8"), m = t.match(MUSTER);
    if (!m) fehler.push(path.relative(ROOT, p) + ": Sicherheitsregel fehlt");
    else if (m[0].trim() !== ZEILE) fehler.push(path.relative(ROOT, p) + ": Sicherheitsregel weicht ab (node tools/csp.js ausführen)");
    else if (t.indexOf(m[0]) > t.search(/<script/i)) fehler.push(path.relative(ROOT, p) + ": Sicherheitsregel steht nicht vor dem ersten Skript");
  });
  var b = benutzteServer();
  Object.keys(b).forEach(function (h) {
    if (SERVER.indexOf(h) < 0 && NUR_TEXT.indexOf(h) < 0)
      fehler.push("Server " + h + " wird benutzt (" + b[h].filter(function (x, i, a) { return a.indexOf(x) === i; }).join(", ") + "), steht aber nicht in tools/csp.js");
  });
  return fehler;
}
function schreiben() {
  var n = 0;
  seiten(ROOT).forEach(function (p) {
    var t = fs.readFileSync(p, "utf8"), neu;
    if (MUSTER.test(t)) neu = t.replace(MUSTER, ZEILE + "\n");
    else neu = t.replace(/(<meta charset="utf-8">\n?)/i, function (m) { return m + (/\n$/.test(m) ? "" : "\n") + ZEILE + "\n"; });
    if (neu !== t) { fs.writeFileSync(p, neu); n++; }
  });
  return n;
}

module.exports = { REGEL: REGEL, ZEILE: ZEILE, SERVER: SERVER, pruefen: pruefen, schreiben: schreiben, seiten: seiten };

if (require.main === module) {
  if (process.argv.indexOf("--pruefen") < 0) console.log(schreiben() + " Seite(n) aktualisiert.");
  var f = pruefen();
  if (f.length) { console.error(f.join("\n")); process.exit(1); }
  console.log("Sicherheitsregel in allen " + seiten(ROOT).length + " Seiten einheitlich.");
}
