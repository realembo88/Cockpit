/* 🩺 Arztrechnungen: Liste, Status, Frist, Zusammenführen, Hinweise */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js");
var B = H.lade("dokumente/beihilfe.js", "BHI");
function plain(x) { return JSON.parse(JSON.stringify(x)); }
var KONFIG = { empfaenger: { AB: "Anna Beispiel", CD: "Carl Beispiel" }, archiv: { Privat: ["Gesundheit", "AB_Arztrechnungen", "Sonstiges"] } };
function idx() {
  return [
    { id: "r1", datum: "2026-01-20", empfaenger: "AB", absender: "Praxis_Dr_Muster", betreff: "Behandlung", bereich: "Privat", kategorie: "AB_Arztrechnungen", art: "Rechnung", betrag: 120.5, archiv: "02_Archiv/Privat/AB_Arztrechnungen/a.pdf" },
    { id: "r2", datum: "2026-11-02", empfaenger: "AB", absender: "Apotheke", bereich: "Privat", kategorie: "AB_Arztrechnungen", art: "Quittung", zahlbetrag: 19.9, archiv: "x/b.pdf" },
    { id: "r3", datum: "2025-03-10", empfaenger: "AB", absender: "Zahnarzt", bereich: "Privat", kategorie: "AB_Arztrechnungen", art: "Rechnung", betrag: 300, archiv: "x/c.pdf" },
    { id: "a1", datum: "2026-02-01", empfaenger: "AB", absender: "Beihilfestelle", bereich: "Privat", kategorie: "AB_Arztrechnungen", art: "Beihilfeantrag", archiv: "x/d.pdf" },
    { id: "g1", datum: "2026-05-05", empfaenger: "CD", absender: "Arzt", bereich: "Privat", kategorie: "Gesundheit", art: "Rechnung", betrag: 50, archiv: "x/e.pdf" }
  ];
}
var JETZT = new Date("2026-12-16T12:00:00").getTime();

test("Arztrechnungen: Kategorie wird vorgeschlagen, Anträge gehören nicht in die Liste", function () {
  var d = B.blank();
  assert.equal(B.kategorie(d, KONFIG), "AB_Arztrechnungen");
  var l = B.rechnungen(d, idx(), KONFIG);
  assert.deepEqual(l.map(function (e) { return e.id; }), ["r2", "r1", "r3"]);
  assert.equal(B.person(l, KONFIG), "Anna Beispiel");
  B.einst(d, { kat: "Gesundheit" }, 1);
  assert.deepEqual(B.rechnungen(d, idx(), KONFIG).map(function (e) { return e.id; }), ["g1"]);
});
test("Arztrechnungen: Frist = gleicher Kalendertag ein Jahr später, Monatsende beachtet", function () {
  var d = B.blank();
  assert.equal(B.fristEnde({ datum: "2026-01-20" }, d), "2027-01-20");
  assert.equal(B.fristEnde({ datum: "2024-02-29" }, d), "2025-02-28");
  B.einst(d, { monate: 6 }, 1);
  assert.equal(B.fristEnde({ datum: "2026-08-31" }, d), "2027-02-28");
  assert.equal(B.fristEnde({ datum: "" }, d), "");
  assert.equal(B.tageBis("2026-12-20", JETZT), 4);
});
test("Arztrechnungen: Status setzen, offene Summe, Altbestand", function () {
  var d = B.blank(), l = B.rechnungen(d, idx(), KONFIG);
  assert.equal(B.summe(B.offene(d, l)), 440.4);
  assert.deepEqual(B.altbestand(d, l, JETZT).map(function (e) { return e.id; }), ["r3"]);
  B.setzen(d, ["r3"], "eingereicht", { am: "", alt: true }, JETZT);
  assert.equal(B.zustand(d, l[2]), "eingereicht");
  assert.deepEqual(plain(B.altbestand(d, l, JETZT)), []);
  B.setzen(d, ["r1"], "erstattet", {}, JETZT);
  assert.equal(d.status.r1.am, "2026-12-16");
  assert.equal(B.setzen(d, ["r1"], "unbekannt", {}, JETZT), 0);
  assert.deepEqual(B.offene(d, l).map(function (e) { return e.id; }), ["r2"]);
});
test("Arztrechnungen: Hinweis vor Fristende, rot kurz davor", function () {
  var d = B.blank();
  assert.deepEqual(B.hinweise(d, idx(), KONFIG, JETZT).length, 1);       // r3 (März 2025) ist abgelaufen
  var h = B.hinweise(d, idx(), KONFIG, JETZT)[0];
  assert.ok(h.rot);
  assert.match(h.txt, /überschritten/);
  B.setzen(d, ["r3"], "eingereicht", {}, JETZT);
  var h2 = B.hinweise(d, idx(), KONFIG, JETZT)[0];                       // r1 endet 20.01.2027 → 35 Tage, Vorwarnung 60
  assert.equal(h2.rot, false);
  assert.match(h2.txt, /20\.01\.2027/);
  assert.match(h2.sub, /offen insgesamt 2 \(140,40 €\)/);
  B.einst(d, { vorlauf: 30 }, 2);
  assert.deepEqual(plain(B.hinweise(d, idx(), KONFIG, JETZT)), []);
});
test("Arztrechnungen: Zusammenführen je Eintrag, Einstellungen als Ganzes", function () {
  var a = B.blank(), b = B.blank();
  B.setzen(a, ["r1"], "eingereicht", {}, 100);
  B.setzen(b, ["r1"], "erstattet", {}, 200);
  B.setzen(b, ["r2"], "nein", {}, 50);
  B.einst(a, { monate: 6 }, 300);
  var m = B.merge(a, b);
  assert.equal(m.status.r1.s, "erstattet");
  assert.equal(m.status.r2.s, "nein");
  assert.equal(m.einst.monate, 6);
  var pid = B.paket(m, B.rechnungen(m, idx(), KONFIG).slice(0, 2), "03_Einreichungen/2026/x.pdf", JETZT);
  assert.deepEqual(plain(m.pakete[pid]).docs, ["r2", "r1"]);
  assert.equal(m.pakete[pid].summe, 140.4);
});
test("Arztrechnungen: Text für die PDF-Standardschrift, Dateiname", function () {
  assert.equal(B.ansi("Praxis_Dr_Müller – 12 €"), "Praxis Dr Müller - 12 €");
  assert.equal(B.ansi("Zahnärztin 🦷"), "Zahnärztin ??");
  assert.equal(B.dateiName("AB_Arztrechnungen", JETZT), "20261216_AB_Arztrechnungen_Einreichung.pdf");
  assert.deepEqual(plain(B.zielOrdner(JETZT)), ["03_Einreichungen", "2026"]);
});
test("Arztrechnungen: Korrektur gilt sofort und wird als Auftrag fürs Verzeichnis gebaut", function () {
  var d = B.blank(), ix = idx(), r1 = ix[0];
  assert.equal(B.korrigieren(d, r1, { absender: "Praxis Dr Muster", betreff: "Behandlung", datum: "2026-01-21", betrag: "1.234,50" }, 10), "");
  assert.deepEqual(plain(d.korr.r1.f), { datum: "2026-01-21", betrag: 1234.5 });           // Absender gleich (nur _ statt Leerzeichen)
  var l = B.rechnungen(d, ix, KONFIG), e = l.filter(function (x) { return x.id === "r1"; })[0];
  assert.equal(B.betrag(e), 1234.5);
  assert.ok(e._korr && e._offen);
  assert.equal(B.fristEnde(e, d), "2027-01-21");
  var a = B.korrAuftrag(d, "k1");
  assert.deepEqual(plain(a.korrekturen), [{ id: "r1", archiv: r1.archiv, t: 10, felder: { datum: "2026-01-21", betrag: 1234.5 } }]);
  assert.deepEqual(plain(B.korrErgebnis(d, [{ id: "r1", t: 9, ok: true }])), { ok: 0, fehl: 0 });  // ältere Fassung zählt nicht
  assert.deepEqual(plain(B.korrErgebnis(d, [{ id: "r1", t: 10, ok: true }])), { ok: 1, fehl: 0 });
  assert.deepEqual(plain(B.korrOffen(d)), []);
});
test("Arztrechnungen: Korrektur prüft Eingaben, Zurücksetzen und unveränderte Werte", function () {
  var d = B.blank(), r2 = idx()[1];
  assert.match(B.korrigieren(d, r2, { datum: "2026-02-30" }, 1), /gültiges Datum/);
  assert.match(B.korrigieren(d, r2, { betrag: "-5" }, 1), /gültigen Betrag/);
  assert.match(B.korrigieren(d, r2, { betrag: "abc" }, 1), /gültigen Betrag/);
  assert.match(B.korrigieren(d, r2, { absender: "  " }, 1), /nicht leer/);
  assert.equal(B.zahl("19,9"), 19.9);
  assert.equal(B.zahl("1.000"), 1000);
  assert.equal(B.zahl(""), null);
  assert.equal(B.korrigieren(d, r2, { betrag: "19,90" }, 2), "");                             // gleich wie ausgelesen
  assert.equal(d.korr.r2, undefined);
  B.korrigieren(d, r2, { betrag: "25" }, 3);
  B.korrigieren(d, r2, { betrag: "19,90" }, 4);                                               // wieder wie im Verzeichnis
  assert.deepEqual(plain(B.korrOffen(d)), []);
  B.zuruecksetzen(d, r2, 5);
  assert.deepEqual(plain(B.korrAuftrag(d, "k").korrekturen), [{ id: "r2", archiv: r2.archiv, t: 5, zuruecksetzen: true }]);
  B.korrErgebnis(d, [{ id: "r2", t: 5, ok: false, meldung: "nicht (mehr) im Verzeichnis" }]);
  var e = B.anwenden(d, r2);
  assert.ok(e._offen && e._fx && !e._korr);
});
