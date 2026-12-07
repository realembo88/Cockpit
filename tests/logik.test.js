/* Rechenlogik: Fristen, Monatsrechnung und Summen – Erwartungen von Hand nachgerechnet */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js");
var V = H.lade("vertraege/logic.js", "VERTR"), F = H.lade("finanzen/logic.js", "FIN"),
    S = H.lade("steuer/logic.js", "STEUER"), HB = H.lade("haushaltsbuch/logic.js", "HB"), A = H.lade("auto/logic.js", "AUTO");

test("Verträge: Monate addieren, Monatsletzter bleibt Monatsletzter", function () {
  assert.equal(V.plusM("2026-12-31", 12), "2027-12-31");
  assert.equal(V.plusM("2026-11-30", 1), "2026-12-31");     // Monatsletzter → Monatsletzter
  assert.equal(V.plusM("2026-01-31", 1), "2026-02-28");
  assert.equal(V.plusM("2024-01-31", 1), "2024-02-29");     // Schaltjahr
  assert.equal(V.plusM("2026-03-15", -3), "2025-12-15");
  assert.equal(V.plusM("2026-01-15", 1), "2026-02-15");
});
test("Verträge: Tage addieren und zählen, auch über die Zeitumstellung", function () {
  assert.equal(V.plusT("2026-03-28", 2), "2026-03-30");     // Sommerzeit beginnt am 29.03.2026
  assert.equal(V.plusT("2026-10-24", 2), "2026-10-26");     // Winterzeit beginnt am 25.10.2026
  assert.equal(V.plusT("2026-12-31", 1), "2027-01-01");
  assert.equal(V.tage("2026-03-01", "2026-04-01"), 31);
  assert.equal(V.tage("2026-12-07", "2026-12-07"), 0);
  assert.equal(V.tage("2026-12-07", "2026-11-30"), -7);
});
test("Verträge: Datumseingabe", function () {
  assert.equal(V.parse("7.12.2026"), "2026-12-07");
  assert.equal(V.parse("07.12.26"), "2026-12-07");
  assert.equal(V.parse("2026-12-07"), "2026-12-07");
  assert.equal(V.parse("31.02.2026"), "");                  // gibt es nicht
  assert.equal(V.parse("irgendwas"), "");
  assert.equal(V.de("2026-12-07"), "07.12.2026");
});
test("Verträge: Kündigungstermin", function () {
  /* Kfz-Versicherung bis 31.12., verlängert sich um 12 Monate, Frist 1 Monat → kündigen bis 30.11. */
  var kfz = { bis: "2026-12-31", verl: 12, frist: 1, einh: "M" };
  var a = V.termin(kfz, "2026-10-01");
  assert.equal(a.art, "fest"); assert.equal(a.ende, "2026-12-31"); assert.equal(a.bis, "2026-11-30"); assert.equal(a.tage, 60);
  /* Frist verpasst → nächstes Jahr */
  var b = V.termin(kfz, "2026-12-07");
  assert.equal(b.ende, "2027-12-31"); assert.equal(b.bis, "2027-11-30");
  /* Am letzten Tag der Frist gilt sie noch */
  assert.equal(V.termin(kfz, "2026-11-30").bis, "2026-11-30");
  /* Mindestlaufzeit vorbei, keine Verlängerung → jederzeit kündbar */
  assert.equal(V.termin({ bis: "2025-06-30", verl: 0, frist: 1, einh: "M" }, "2026-12-07").art, "jederzeit");
  assert.equal(V.termin({ status: "gekuendigt", endeAm: "2027-01-31" }, "2026-12-07").art, "gekuendigt");
  assert.equal(V.termin({ vorlage: "nk" }, "2026-12-07").art, "nicht");
  assert.equal(V.termin({}, "2026-12-07").art, "unbekannt");
});
test("Verträge: Betrag je Monat und Jahressumme", function () {
  assert.equal(V.monatlich({ betrag: 120, rh: 12 }), 10);
  assert.equal(V.monatlich({ betrag: 45, rh: 3 }), 15);
  assert.equal(V.monatlich({ betrag: 12.99, rh: 1 }), 12.99);
  assert.equal(V.monatlich({ rh: 12 }), 0);
  var j = V.jahresSumme([{ d: "2026-01-05", b: -50 }, { d: "2026-07-05", b: -50 }, { d: "2026-03-01", b: 20 }, { d: "2025-12-31", b: -99 }], 2026);
  assert.equal(j.aus, 100); assert.equal(j.ein, 20); assert.equal(j.n, 3);
});
test("Finanzen: Monate und Tage", function () {
  assert.equal(F.addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(F.addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(F.addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(F.dDiff("2026-03-28", "2026-03-30"), 2);     // über die Zeitumstellung
  assert.equal(F.dDiff("2026-12-07", "2027-12-07"), 365);
  assert.equal(F.sum([1.5, 2.5, -1]), 3);
  assert.equal(F.sum([]), 0);
});
test("Steuer: Runden und gespeicherte Werte", function () {
  assert.equal(S.r2(1.005 + 0.001), 1.01);
  assert.equal(S.r2(1234.5678), 1234.57);
  assert.equal(S.num("1.500,50"), 1500.5);
  assert.equal(S.num("12,5"), 12.5);
  assert.equal(S.num(""), null);
  assert.equal(S.num(null), null);
  assert.equal(S.num(7), 7);
});
test("Haushaltsbuch: Monate", function () {
  assert.equal(HB.ymPlus("2026-12", 1), "2027-01");
  assert.equal(HB.ymPlus("2026-01", -1), "2025-12");
  assert.equal(HB.ymPlus("2026-06", 18), "2027-12");
  assert.equal(HB.tageIm("2026-02"), 28);
  assert.equal(HB.tageIm("2024-02"), 29);
  assert.equal(HB.tageIm("2026-12"), 31);
});
test("Auto: Monate addieren", function () {
  assert.equal(A.plusM("2026-01-31", 1), "2026-02-28");
  assert.equal(A.plusM("2026-06-15", 24), "2028-06-15");
  assert.equal(A.plusM("2026-06-15", 24, true), "2028-06-30");   // HU gilt bis Monatsende
});
