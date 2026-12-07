/* Kalendertag in Ortszeit: kurz nach Mitternacht darf nicht mehr der Vortag gelten */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js"), C = H.cockpit();

test("Tag eines Zeitpunkts in deutscher Zeit", function () {
  assert.equal(C.isoTag(Date.parse("2026-12-07T23:30:00Z")), "2026-12-08");   // 00:30 Uhr Winterzeit
  assert.equal(C.isoTag(Date.parse("2026-06-30T22:30:00Z")), "2026-07-01");   // 00:30 Uhr Sommerzeit
  assert.equal(C.isoTag(Date.parse("2026-12-31T23:15:00Z")), "2027-01-01");   // Jahreswechsel
  assert.equal(C.isoTag(Date.parse("2026-12-08T13:00:00Z")), "2026-12-08");   // tagsüber
  assert.equal(C.isoTag(new Date(2026, 0, 5, 0, 0, 1)), "2026-01-05");        // einstellige Monate/Tage mit Null
});
test("heute = Tag des jetzigen Zeitpunkts", function () {
  var vor = C.isoTag(Date.now()), h = C.today(), nach = C.isoTag(Date.now());
  assert.ok(h === vor || h === nach);
  assert.match(h, /^\d{4}-\d{2}-\d{2}$/);
});
test("ungültiger Zeitpunkt ergibt leeren Text", function () {
  assert.equal(C.isoTag("kein Datum"), "");
});
test("nirgends wird 'heute' über die Weltzeit gebildet", function () {
  var muster = /new Date\(\)\.toISOString\(\)\.slice\(0,\s*(10|7)\)|new Date\(Date\.now\(\)[^)]*\)\.toISOString\(\)\.slice\(0,\s*10\)/;
  H.dateien([".html", ".js"]).filter(function (f) { return !/^(tests|tools)\//.test(f); }).forEach(function (f) {
    assert.ok(!muster.test(H.lies(f)), f + ": Datum über toISOString() – Cockpit.today() bzw. Cockpit.isoTag() verwenden");
  });
});
