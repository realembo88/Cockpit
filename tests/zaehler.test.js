"use strict";
var test = require("node:test"), assert = require("node:assert/strict"), H = require("./hilfe.js");
var Z = H.lade("zaehler/logic.js", "ZAEHLER");
function plain(x) { return JSON.parse(JSON.stringify(x)); }
function daten(liste) { var x = Z.blank(); x.themen.a = { id: "a", name: "A", t: 1 }; x.themen.b = { id: "b", name: "B", t: 1 };
  liste.forEach(function (e, i) { x.eintraege["e" + i] = { id: "e" + i, thema: e[0], ts: new Date(e[1]).getTime(), t: 1 }; }); return x; }

test("Jahresvergleich: Monate, Summen, bis zum selben Kalendertag", function () {
  var x = daten([["a", "2024-03-05T10:00"], ["a", "2024-12-21T10:00"], ["a", "2024-12-20T23:00"], ["b", "2024-12-01T10:00"],
                 ["a", "2026-01-02T08:00"], ["a", "2026-12-20T09:00"], ["a", "2023-07-01T12:00"]]);
  x.eintraege.e0.del = true;
  var r = Z.jahre(x, ["a"], new Date("2026-12-20T14:00").getTime());
  assert.deepEqual(Array.from(r.jahre), [2023, 2024, 2025, 2026], "Lücke 2025 mit 0");
  assert.deepEqual(plain(r.j[2024].m), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2], "gelöschter Eintrag und anderer Zähler zählen nicht");
  assert.equal(r.j[2024].summe, 2);
  assert.equal(r.j[2024].bisHeute, 1, "21.12. liegt nach dem heutigen Kalendertag");
  assert.equal(r.j[2026].bisHeute, 2);
  assert.equal(r.j[2025].summe, 0);
  assert.deepEqual(plain(r.heute), { m: 11, d: 20, jahr: 2026 });
});

test("Jahresvergleich: Serie = Summe ihrer Zähler, Einträge in der Zukunft zählen nicht", function () {
  var x = daten([["a", "2026-05-01T10:00"], ["b", "2026-05-02T10:00"], ["b", "2026-12-24T10:00"]]);
  var r = Z.jahre(x, ["a", "b"], new Date("2026-12-20T14:00").getTime());
  assert.equal(r.j[2026].m[4], 2);
  assert.equal(r.j[2026].summe, 2);
  assert.deepEqual(Array.from(Z.jahre(Z.blank(), ["a"]).jahre), []);
});
