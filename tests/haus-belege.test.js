"use strict";
var test = require("node:test"), assert = require("node:assert/strict"), H = require("./hilfe.js");
var HS = H.lade("haus/logic.js", "HAUS");
function plain(x) { return JSON.parse(JSON.stringify(x)); }
var idx = [
  { id: "d1", absender: "Stadt", betreff: "Grundbesitzabgaben 2025", datum: "2025-02-01", betrag: 600, archiv: "02_Archiv/a.pdf" },
  { id: "d2", absender: "Versicherer", betreff: "Beitragsrechnung", datum: "2025-01-10", betrag: 900, archiv: "02_Archiv/b.pdf" },
  { id: "d3", absender: "Kaminkehrer", betreff: "Rechnung", datum: "2025-06-01", betrag: 80 } /* nicht (mehr) im Archiv */
];
function daten() {
  var d = { jahre: { 2025: { kosten: {} } } };
  HS.belegVerknuepfen(d, 2025, "grundsteuer", idx[0], 400);
  HS.belegVerknuepfen(d, 2025, "muell", idx[0], 200);          /* Sammelbescheid */
  HS.belegVerknuepfen(d, 2025, "gebaeudevers", idx[1], 750);   /* nur umlagefähiger Teil */
  HS.belegVerknuepfen(d, 2025, "schornstein", idx[2], 80);
  return d;
}

test("Belegverzeichnis: Reihenfolge, Rechnungs- und angesetzter Betrag, Nummern", function () {
  var v = plain(HS.belegVerzeichnis(daten(), 2025, idx));
  assert.deepEqual(v.map(function (r) { return [r.k, r.b, r.gesamt, r.nr || null]; }),
    [["grundsteuer", 400, 600, 1], ["muell", 200, 600, 1], ["schornstein", 80, 80, null], ["gebaeudevers", 750, 900, 2]]);
  var k = plain(HS.belegKopien(v));
  assert.deepEqual(k.map(function (r) { return [r.nr, r.id, r.arten]; }), [[1, "d1", ["Grundsteuer", "Müllabfuhr"]], [2, "d2", ["Wohngebäudeversicherung"]]],
    "Sammelbescheid einmal, Beleg ohne Archivdatei ohne Kopie");
});

test("Kopie je Beleg abwählen und wieder beilegen", function () {
  var d = daten();
  assert.equal(HS.belegKopie(d, 2025, "gebaeudevers", "d2", false), true);
  var v = HS.belegVerzeichnis(d, 2025, idx);
  assert.equal(v.filter(function (r) { return r.id === "d2"; })[0].kopie, false);
  assert.deepEqual(plain(HS.belegKopien(v)).map(function (r) { return r.id; }), ["d1"]);
  HS.belegKopie(d, 2025, "muell", "d1", false);
  assert.deepEqual(plain(HS.belegKopien(HS.belegVerzeichnis(d, 2025, idx))).map(function (r) { return [r.id, r.arten]; }), [["d1", ["Grundsteuer"]]],
    "bei einer Kostenart abgewählt, bei der anderen noch beigelegt");
  HS.belegKopie(d, 2025, "gebaeudevers", "d2", true);
  assert.equal(HS.belegKopien(HS.belegVerzeichnis(d, 2025, idx)).length, 2);
  assert.equal(HS.belegKopie(d, 2025, "gebaeudevers", "gibtsnicht", true), false);
  var leer = { jahre: { 2025: { kosten: { grundsteuer: { betrag: 0 } } } } };
  assert.equal(HS.belegVerzeichnis(leer, 2025, idx).length, 0);
});
