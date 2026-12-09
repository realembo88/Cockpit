/* abfall/logic.js – Abfuhrtermine und „Was gehört wohin?“ (ABFALL)
   Alle Inhalte (Gebiet, Termine, Trennliste, Adressen) stehen nur im privaten Datenbereich „abfall“:
   {t, quelle:{titel,url,stand}, gebiet, arten:{key:{n,ic,f}}, termine:[{d:"JJJJ-MM-TT",a:key,hin?}],
    abc:[[was,wohin]], tonnen:{key:{rein:[],nicht:[],tipp?}}, infos:[{ic,titel,zeilen:[]}], hinweise:[]}
   Die App ändert die Daten nicht; beim Abgleich gewinnt der neuere Stand (t). */
(function (root) {
"use strict";
var WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
var MON = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
function blank() { return { t: 0, arten: {}, termine: [], abc: [], tonnen: {}, infos: [], hinweise: [] }; }
function norm(d) {
  d = d && typeof d === "object" ? d : blank();
  if (!d.arten || typeof d.arten !== "object") d.arten = {};
  ["termine", "abc", "infos", "hinweise"].forEach(function (k) { if (!Array.isArray(d[k])) d[k] = []; });
  if (!d.tonnen || typeof d.tonnen !== "object") d.tonnen = {};
  return d;
}
function merge(l, r) { l = norm(l); r = norm(r); var o = (l.t || 0) >= (r.t || 0) ? l : r; o = JSON.parse(JSON.stringify(o)); o._summary = summary(o); return o; }
function heuteIso(t) { t = t || new Date(); return t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-" + ("0" + t.getDate()).slice(-2); }
function dat(iso) { var p = iso.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
function tageBis(iso, heute) { return Math.round((dat(iso) - dat(heute)) / 864e5); }
function de(iso) { var p = iso.split("-"); return p[2] + "." + p[1] + "."; }
function wt(iso) { return WT[dat(iso).getDay()]; }
function art(d, k) { return d.arten[k] || { n: k, ic: "🗑️", f: "#94a3b8" }; }
/* Termine nach Datum zusammengefasst: [{d, arten:[{a,hin}]}] */
function tage(d) {
  d = norm(d); var m = {};
  d.termine.forEach(function (x) { if (!x || !x.d || !x.a) return; (m[x.d] = m[x.d] || []).push({ a: x.a, hin: x.hin || "" }); });
  var reih = Object.keys(d.arten);
  return Object.keys(m).sort().map(function (k) {
    return { d: k, arten: m[k].sort(function (a, b) { return reih.indexOf(a.a) - reih.indexOf(b.a); }) };
  });
}
function naechste(d, heute, n, filter) {
  heute = heute || heuteIso();
  return tage(d).map(function (t) { return filter ? { d: t.d, arten: t.arten.filter(function (x) { return filter[x.a] !== false; }) } : t; })
    .filter(function (t) { return t.d >= heute && t.arten.length; }).slice(0, n || 5);
}
function wann(iso, heute) {
  var n = tageBis(iso, heute || heuteIso());
  return n === 0 ? "Heute" : n === 1 ? "Morgen" : n < 7 ? wt(iso) + " " + de(iso) : wt(iso) + " " + de(iso);
}
function namen(d, t) { return t.arten.map(function (x) { return art(d, x.a).n; }).join(" + "); }
/* Monat als Wochenzeilen (Mo–So); je Tag {d, im, arten} */
function monat(d, jahr, mon) {
  var m = {}; tage(d).forEach(function (t) { m[t.d] = t.arten; });
  var erst = new Date(jahr, mon, 1), start = new Date(jahr, mon, 1 - ((erst.getDay() + 6) % 7)), wochen = [];
  for (var w = 0; w < 6; w++) {
    var z = [];
    for (var i = 0; i < 7; i++) { var t = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i), iso = heuteIso(t); z.push({ d: iso, tag: t.getDate(), im: t.getMonth() === mon, arten: m[iso] || [] }); }
    if (w > 3 && !z.some(function (x) { return x.im; })) break;
    wochen.push(z);
  }
  return wochen;
}
function bereich(d) { var t = tage(d); return t.length ? { von: t[0].d, bis: t[t.length - 1].d } : null; }
/* Suche: Kleinschreibung, Satzzeichen egal; Umlaute auf den Grundlaut (ä = ae = a), damit
   „Kühlschrank“, „kuehlschrank“ und „Kühlschränke“ zueinander passen; alle Wörter müssen vorkommen */
function grund(s) {
  return String(s || "").toLowerCase().replace(/ß/g, "ss").replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function zielArt(d, z) {
  var g = grund(z), k = Object.keys(d.arten), i;
  var MAP = [["rest", /restmuell/], ["bio", /bio|kompost/], ["papier", /altpapier|papiertonne/], ["gelb", /gelber sack/], ["glas", /altglas|glascontainer|dosencontainer/],
    ["problem", /problem/], ["gruen", /gruengut/], ["sperr", /sperrmuell/], ["wsh", /wertstoffhof/]];
  for (i = 0; i < MAP.length; i++) if (MAP[i][1].test(g)) return MAP[i][0];
  for (i = 0; i < k.length; i++) if (g.indexOf(grund(d.arten[k[i]].n || k[i])) > -1) return k[i];
  return "sonst";
}
function suche(d, q) {
  d = norm(d); var w = grund(q).split(" ").filter(Boolean); if (!w.length) return [];
  var out = [], gesehen = {};
  function treffer(text) { var g = " " + grund(text) + " "; return w.every(function (x) { return g.indexOf(x) > -1; }); }
  function rang(text) { var g = grund(text); return g.indexOf(w[0]) === 0 ? 0 : g.indexOf(" " + w[0]) > -1 ? 1 : 2; }
  d.abc.forEach(function (e) { if (Array.isArray(e) && treffer(e[0])) { gesehen[grund(e[0])] = 1; out.push({ was: e[0], wohin: e[1], a: zielArt(d, e[1]), r: rang(e[0]) }); } });
  Object.keys(d.tonnen).forEach(function (k) {
    var t = d.tonnen[k] || {};
    (t.rein || []).forEach(function (x) { if (treffer(x) && !gesehen[grund(x)]) out.push({ was: x, wohin: art(d, k).n, a: k, r: rang(x) + 0.5 }); });
    (t.nicht || []).forEach(function (x) { if (treffer(x)) out.push({ was: x, wohin: "nicht in " + art(d, k).n, a: k, nicht: true, r: rang(x) + 0.6 }); });
  });
  return out.sort(function (a, b) { return a.r - b.r || a.was.localeCompare(b.was, "de"); }).slice(0, 40);
}
/* Kachel: nächste Abholung, danach die übernächste */
function summary(d, heute) {
  d = norm(d); heute = heute || heuteIso(); var n = naechste(d, heute, 2);
  if (!n.length) return { k: "—", s: d.termine.length ? "Keine Termine mehr – neuen Abfuhrplan eintragen" : "Noch kein Abfuhrplan" };
  return { k: wann(n[0].d, heute) + ": " + namen(d, n[0]), s: n[1] ? "danach " + wann(n[1].d, heute) + ": " + namen(d, n[1]) : "letzter Termin im Plan" };
}
var api = { WT: WT, MON: MON, blank: blank, norm: norm, merge: merge, heuteIso: heuteIso, tageBis: tageBis, de: de, wt: wt, art: art, tage: tage, naechste: naechste,
  wann: wann, namen: namen, monat: monat, bereich: bereich, grund: grund, zielArt: zielArt, suche: suche, summary: summary };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ABFALL = api;
})(this);
