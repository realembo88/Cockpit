/* HIIT: Reihenfolge neu mischen – dieselben Übungen, Regeln wie beim Erstellen */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js").lade("training/hiit.js", "HIIT");
function gruppe(n) { return H.find(n).m; }
function nachbarn(l) { var c = 0; for (var i = 1; i < l.length; i++) if (gruppe(l[i]) === gruppe(l[i - 1])) c++; return c; }

test("HIIT: Reihenfolge mischen behält genau dieselben Übungen", function () {
  for (var k = 0; k < 30; k++) {
    var l = H.build({ mode: "eigen", focus: "gesamt", n: 8 }), r = H.reorder(l, "eigen");
    assert.deepEqual(Array.from(r).sort(), Array.from(l).sort());
    assert.equal(r.length, 8);
  }
});
test("HIIT: neue Reihenfolge unterscheidet sich und trennt gleiche Muskelgruppen wie beim Erstellen", function () {
  var anders = 0, schlechter = 0;
  for (var k = 0; k < 30; k++) {
    var l = H.build({ mode: "eigen", focus: "gesamt", n: 10 }), r = H.reorder(l, "eigen");
    if (r.join("|") !== l.join("|")) anders++;
    if (nachbarn(r) > nachbarn(l)) schlechter++;
  }
  assert.equal(anders, 30);
  assert.ok(schlechter <= 3, "zu oft gleiche Gruppen nebeneinander: " + schlechter);
});
test("HIIT: Bank-Übungen bleiben über den Durchgang verteilt", function () {
  for (var k = 0; k < 20; k++) {
    var l = H.build({ mode: "bank", focus: "gesamt", n: 10, bench: 3 }), r = H.reorder(l, "bank");
    var pos = r.map(function (n, i) { return H.find(n).gear ? i : -1; }).filter(function (i) { return i >= 0; });
    for (var j = 1; j < pos.length; j++) assert.ok(pos[j] - pos[j - 1] > 1, "Bank-Übungen direkt hintereinander: " + r.join(", "));
  }
});
test("HIIT: kurze Listen und eigene Übungen", function () {
  assert.deepEqual(Array.from(H.reorder(["Burpees"], "eigen")), ["Burpees"]);
  var r = H.reorder(["Meine Spezialübung", "Burpees", "Squats"], "eigen");
  assert.deepEqual(Array.from(r).sort(), ["Burpees", "Meine Spezialübung", "Squats"]);
});
