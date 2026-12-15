/* ✉ Post: Aufträge, Regeln und Zusammenführen mit dem Stand vom PC */
"use strict";
var test = require("node:test"), assert = require("node:assert/strict");
var H = require("./hilfe.js");
var P = H.lade("post/logic.js", "POST");
function plain(x) { return JSON.parse(JSON.stringify(x)); }

function beispiel() {
  return P.norm({ stand: 1000, konten: { privat: { name: "Privat", ungelesen: 3, gelistet: 3 }, fewo: { name: "Ferienwohnung", ungelesen: 1, gelistet: 1 } },
    mails: [
      { id: "privat:7:11", k: "privat", d: "2026-12-15T09:00", von: "Shop", a: "news@shop.de", b: "Angebot", nl: 1, ek: 1 },
      { id: "privat:7:10", k: "privat", d: "2026-12-14T09:00", von: "Shop", a: "news@shop.de", b: "Älteres Angebot", nl: 1, ek: 1 },
      { id: "privat:7:9", k: "privat", d: "2026-12-13T09:00", von: "Blog", a: "info@blog.de", b: "Neuer Artikel", nl: 1, ab: "https://blog.de/ab?x=1" },
      { id: "fewo:3:5", k: "fewo", d: "2026-12-15T10:00", von: "Gast", a: "gast@web.de", b: "Anreise" }
    ] });
}

test("Post: Auftrag nur für gelistete Mails, ohne Doppelte", function () {
  var d = beispiel();
  var id = P.auftrag(d, "papierkorb", ["privat:7:11", "privat:7:11", "privat:7:999", "x:1:1"], 5000);
  assert.ok(id);
  assert.deepEqual(plain(d.auftraege[id].mails), ["privat:7:11"]);
  assert.equal(P.auftrag(d, "papierkorb", ["privat:7:999"], 5000), null);   // nichts Bekanntes → kein Auftrag
  assert.equal(P.auftrag(d, "senden", ["privat:7:11"], 5000), null);        // gibt es nicht
});
test("Post: wartende Mails verschwinden aus der Liste, bis der PC sie erledigt hat", function () {
  var d = beispiel();
  var id = P.auftrag(d, "spam", ["privat:7:9", "fewo:3:5"], 5000);
  assert.equal(P.zustand(d, id), "wartet");
  assert.equal(P.liste(d).length, 2);
  d.erledigt[id] = { t: 6000, ok: 1, fehl: 0, info: [], fertig: ["privat"] };
  assert.equal(P.zustand(d, id), "laeuft");
  assert.deepEqual(Object.keys(P.wartend(d)), ["fewo:3:5"]);
  d.erledigt[id].fertig.push("fewo");
  assert.equal(P.zustand(d, id), "fertig");
});
test("Post: stornieren nur, solange der PC noch nicht angefangen hat", function () {
  var d = beispiel();
  var id = P.auftrag(d, "loeschen", ["privat:7:11"], 5000);
  assert.ok(P.stornieren(d, id, 6000));
  assert.equal(P.zustand(d, id), "storno");
  var id2 = P.auftrag(d, "loeschen", ["privat:7:10"], 5000);
  d.erledigt[id2] = { t: 6000, fertig: ["privat"] };
  assert.equal(P.stornieren(d, id2, 7000), false);
});
test("Post: Newsletter nach Absender, größte Gruppe zuerst", function () {
  var g = P.absender(beispiel());
  assert.equal(g.length, 2);
  assert.equal(g[0].a, "news@shop.de");
  assert.equal(g[0].ids.length, 2);
  assert.equal(g[0].ek, 2);
  assert.equal(g[0].letzter.id, "privat:7:11");
  assert.equal(g[1].ab, "https://blog.de/ab?x=1");
});
test("Post: Regeln nur für vollständige, einfache Adressen", function () {
  var d = beispiel();
  assert.ok(P.regel(d, " News@Shop.de ", "papierkorb", 5000));
  assert.ok(d.regeln["news@shop.de"]);
  assert.equal(P.regel(d, "shop.de", "papierkorb", 5000), false);
  assert.equal(P.regel(d, "a'b@shop.de", "papierkorb", 5000), false);
  assert.equal(P.regel(d, "news@shop.de", "loeschen", 5000), false);     // als Regel nicht erlaubt
  assert.ok(P.regelAus(d, "news@shop.de", true, 6000));
  assert.deepEqual(plain(P.regelnAktiv(d)), []);
});
test("Post: Links zum Öffnen von Hand nur https und mailto", function () {
  assert.ok(P.linkOk("https://shop.de/ab?id=1"));
  assert.ok(P.linkOk("mailto:ab@shop.de?subject=unsubscribe"));
  assert.equal(P.linkOk("http://shop.de/ab"), false);
  assert.equal(P.linkOk("javascript:alert(1)"), false);
  assert.equal(P.linkOk('https://x.de/"onmouseover='), false);
});
test("Post: Zusammenführen – Liste vom neueren PC-Stand, Aufträge und Regeln aus beiden", function () {
  var lokal = beispiel(), remote = beispiel();
  var id = P.auftrag(lokal, "papierkorb", ["privat:7:11"], 5000);           // auf dem Handy, noch nicht hochgeladen
  remote.stand = 9000; remote.mails = remote.mails.slice(1);                 // PC hat inzwischen neu gelistet
  P.regel(remote, "info@blog.de", "spam", 8000);                             // anderes Gerät
  var m = P.merge(lokal, remote);
  assert.equal(m.stand, 9000);
  assert.equal(m.mails.length, 3);
  assert.ok(m.auftraege[id]);
  assert.equal(m.regeln["info@blog.de"].aktion, "spam");
  assert.equal(m._summary.k, "4 ungelesen");
});
test("Post: Zusammenfassung und Hinweise", function () {
  var d = beispiel();
  assert.deepEqual(plain(P.summary(d)), { k: "4 ungelesen", s: "3 Newsletter/Werbung" });
  d.konten.fewo.fehler = "Ferienwohnung: Anmeldung abgelehnt";
  assert.match(P.summary(d).s, /1 Postfach nicht erreichbar/);
  var h = P.hinweise(d, 1000 + 30 * 3600e3);
  assert.equal(h.length, 2);
  assert.match(h[0].txt, /seit 30 Std\. kein Abgleich/);
  assert.deepEqual(plain(P.summary(P.blank())), { k: "—", s: "PC-Skript noch nicht eingerichtet" });
});
