/* Zahleneingabe: deutsche Schreibweise – Komma = Dezimalzeichen, Punkt = Tausenderpunkt */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js"), C = H.cockpit();

test("Tausenderpunkt wird als Tausender gelesen", function () {
  assert.equal(C.parseNum("1.500"), 1500);
  assert.equal(C.parseNum("12.345"), 12345);
  assert.equal(C.parseNum("123.456"), 123456);
  assert.equal(C.parseNum("1.234.567"), 1234567);
  assert.equal(C.parseNum("-2.000"), -2000);
});
test("Komma ist das Dezimalzeichen", function () {
  assert.equal(C.parseNum("12,5"), 12.5);
  assert.equal(C.parseNum("0,125"), 0.125);
  assert.equal(C.parseNum("1.500,50"), 1500.5);
  assert.equal(C.parseNum("1.234.567,89"), 1234567.89);
  assert.equal(C.parseNum("1,659"), 1.659);          // Spritpreis je Liter
});
test("Punkt ohne Dreiergruppe bleibt Dezimalpunkt", function () {
  assert.equal(C.parseNum("12.5"), 12.5);
  assert.equal(C.parseNum("1500.75"), 1500.75);
  assert.equal(C.parseNum("0.125"), 0.125);          // führende Null: nie Tausender
  assert.equal(C.parseNum("1234.567"), 1234.567);    // vier Ziffern vor dem Punkt: kein Tausendermuster
});
test("Leerzeichen und Eurozeichen stören nicht", function () {
  assert.equal(C.parseNum(" 1.500 € "), 1500);
  assert.equal(C.parseNum("1 500,25"), 1500.25);
  assert.equal(C.parseNum("12,5 €"), 12.5);
});
test("Zahlen bleiben Zahlen, Unlesbares wird NaN", function () {
  assert.equal(C.parseNum(1.234), 1.234);            // echte Zahl wird nie umgedeutet
  assert.equal(C.parseNum(0), 0);
  assert.ok(isNaN(C.parseNum("")));
  assert.ok(isNaN(C.parseNum("abc")));
  assert.ok(isNaN(C.parseNum(null)));
});
test("Vorbelegte Felder: Zahl → Text mit Komma → wieder dieselbe Zahl", function () {
  [1.234, 0.5, 1500, 1234.5, 2.5, 12.345, 0.001].forEach(function (n) {
    assert.equal(C.parseNum(String(n).replace(".", ",")), n);
  });
});
test("Kein Aufruf wandelt eine Zahl erst in Text (aus 1.234 würde sonst 1234)", function () {
  H.dateien([".html", ".js"]).filter(function (f) { return !/^(tests|tools)\//.test(f); }).forEach(function (f) {
    assert.ok(H.lies(f).indexOf("parseNum(String(") < 0, f + ": parseNum(String(…)) – die Zahl direkt übergeben");
  });
});
