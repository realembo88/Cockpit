/* Offene Rechnungen: dieselbe Rechnung zweimal im Archiv, eine davon bezahlt */
"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),H=require("./hilfe.js"),D=H.lade("dokumente/logic.js","DOKS");
var e=function(id,o){return Object.assign({id:id,datum:"2026-09-28",faellig:"2026-11-06",betrag:100,zahlbetrag:100,art:"Beitragsrechnung",absender:"Muster Versicherung",betreff:"Haftpflicht "+id,bereich:"Privat",refs:[{art:"versicherungsschein",wert:"12345678"}]},o);};
var fin={konten:{K:{bereich:"privat"}},tx:[{id:"t1",d:"2026-11-06",b:-100,p:"Muster Versicherung",z:"12345678",k:"K"},{id:"t2",d:"2026-12-20",b:-5,p:"Laden",z:"",k:"K"},{id:"t0",d:"2026-01-02",b:-5,p:"Laden",z:"",k:"K"}]};
var ids=function(idx,zu){return Array.from(D.offenePosten(idx,fin,zu,"2026-12-31").map(function(o){return o.e.id;}));};
test("Zweitschrift einer bezahlten Rechnung ist nicht offen",function(){
  var zu={paare:{"t1|a":{ok:true,t:1},"t1|b":{ok:false,t:1}}};
  assert.deepEqual(ids([e("a"),e("b")],zu),[]);
  assert.deepEqual(ids([e("a"),e("b",{refs:[{art:"versicherungsschein",wert:"99999999"}]})],zu),["b"],"andere Nummer bleibt offen");
  assert.deepEqual(ids([e("a"),e("b",{faellig:"2026-12-06",datum:"2026-10-28"})],zu),["b"],"nächste Rate bleibt offen");});
