"use strict";
var test = require("node:test"), assert = require("node:assert/strict"), H = require("./hilfe.js");
var VM = H.lade("finanzen/vermoegen.js", "VERM");
function plain(x) { return JSON.parse(JSON.stringify(x)); }
var T = 1797000000000;

function daten() {
  var d = VM.blank();
  VM.setze(d, "k1", { art: "konto", name: "Tagesgeld", wert: "10.000,5".replace(".", ""), reserve: true }, T);
  VM.setze(d, "e1", { art: "etf", name: "MSCI World", sym: "EUNL.DE", stueck: 10, einstand: 1000 }, T);
  VM.setze(d, "b1", { art: "krypto", name: "Bitcoin", sym: "BTC-EUR", stueck: 0.01, einstand: 500 }, T);
  VM.setze(d, "a1", { art: "aktie", name: "Pence-Aktie", sym: "RMR", stueck: 1000, einstand: 50 }, T);
  VM.setze(d, "a2", { art: "aktie", name: "Ohne Kurs", sym: "XYZ", stueck: 5, kurs: 2, einstand: 8 }, T);
  return d;
}
var kurse = { ts: T, fx: { USD: 1.1, GBP: 0.85 }, "EUNL.DE": { price: 110, cur: "EUR", t: T / 1000 }, "BTC-EUR": { price: 60000, cur: "EUR" }, RMR: { price: 4.25, cur: "GBp" } };

test("Werte: Konto, ETF, Krypto, Pence-Aktie, Kurs von Hand, Edelmetalle", function () {
  var em = { positions: { gold: [{ gramm: 31.1034768, einkauf: 1500 }] }, history: {} };
  var r = VM.auswerten(daten(), kurse, VM.edelmetalle(em, [{ usd: { gold: 2200 }, fx: 0.9, ts: T }]));
  var w = {}; r.gruppen.forEach(function (g) { g.pos.forEach(function (x) { w[x.name] = Math.round(x.wert * 100) / 100; }); });
  assert.deepEqual(w, { "Tagesgeld": 10000.5, "MSCI World": 1100, "Bitcoin": 600, "Pence-Aktie": 50, "Ohne Kurs": 10, "Gold": 1980 });
  assert.equal(Math.round(r.summe * 100) / 100, 13740.5);
  assert.equal(r.reserve, 10000.5);
  assert.equal(r.einstand, 1000 + 500 + 50 + 8 + 1500);
  assert.equal(Math.round(r.gv), 1100 + 600 + 50 + 10 + 1980 - 3058);
  assert.deepEqual(plain(r.gruppen.map(function (g) { return g.art; })), ["konto", "etf", "krypto", "aktie", "edel"]);
});

test("Fehlender Kurs, Löschen, Sync nach Zeitstempel", function () {
  var d = daten();
  var r = VM.auswerten(d, null, null);
  assert.deepEqual(plain(r.fehlt).sort(), ["Bitcoin", "MSCI World", "Pence-Aktie"]);
  var andere = JSON.parse(JSON.stringify(d));
  VM.setze(andere, "e1", { stueck: 12 }, T + 5);
  VM.loeschen(d, "a2", T + 3);
  var m = VM.merge(d, andere);
  assert.equal(m.pos.e1.stueck, 12);
  assert.equal(m.pos.a2.del, true);
  assert.equal(VM.positionen(m).length, 4);
  VM.setze(m, "k1", { art: "konto", reserve: false }, T + 9);
  assert.equal("reserve" in m.pos.k1, false, "Haken entfernt");
  VM.setze(m, "e1", { art: "konto", name: "MSCI World", wert: 5 }, T + 9);
  assert.equal("sym" in m.pos.e1, false, "Konto ohne Kürzel und Stück");
});

test("Konto mit Kontostand aus Finanzen verknüpft", function () {
  var d = VM.blank();
  VM.setze(d, "k1", { art: "konto", name: "Rücklagen", konto: "ING-7996", wert: 100, reserve: true }, T);
  var konten = { "ING-7996": { name: "Extra-Konto Markus", saldo: { d: "2026-12-15", v: 4350 } } };
  var r = VM.auswerten(d, null, null, konten), x = r.gruppen[0].pos[0];
  assert.equal(x.wert, 4350);
  assert.equal(x.auto, "Extra-Konto Markus");
  assert.equal(r.reserve, 4350);
  var r2 = VM.auswerten(d, null, null, {}), y = r2.gruppen[0].pos[0];
  assert.equal(y.wert, 100, "ohne Kontostand: letzter Wert");
  assert.equal(y.autoFehlt, true);
  VM.setze(d, "k1", { art: "aktie", name: "X", sym: "X", stueck: 1 }, T + 1);
  assert.equal("konto" in d.pos.k1, false);
});
