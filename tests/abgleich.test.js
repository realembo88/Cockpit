"use strict";
/* Automatisch befüllte Felder: PV-Monat und Stromzähler vom Pi, Strom und Rechnungen in der Steuer, Strompreis im Haus */
var test=require("node:test"),assert=require("node:assert/strict"),H=require("./hilfe.js"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
var S=H.lade("steuer/logic.js","STEUER"),HS=H.lade("haus/logic.js","HAUS"),F=H.lade("finanzen/logic.js","FIN");
var ctx={Date:Date,Math:Math,JSON:JSON};ctx.window=ctx;vm.createContext(ctx);["energie/auswertung.js","energie/gaswasser.js"].forEach(function(f){vm.runInContext(fs.readFileSync(path.join(H.ROOT,f),"utf8"),ctx);});
var FE=["pv","haus","wb","bezug","einsp","akkuLaden","akkuEntl","sek"];
function live(y,m){var t={};for(var i=1;i<=new Date(y,m+1,0).getDate();i++)t[y+"-"+("0"+(m+1)).slice(-2)+"-"+("0"+i).slice(-2)]=[5000,10000,2000,8000,1000,3000,2500,86400];return {felder:FE,tage:t};}
var nah=function(a,b){assert.ok(Math.abs(a-b)<.01,a+" statt "+b);};
test("PV-Monat vom Pi: vollständig, Teiltag hochgerechnet, fehlender Tag sperrt",function(){
  var d=live(2027,0),o=ctx.ENAW.piMonat(d,2027,0);nah(o.pe,155);nah(o.hv,372);nah(o.xb,248);nah(o.pis,93);nah(o.pas,77.5);
  d.tage["2027-01-05"]=[2500,5000,1000,4000,500,1500,1250,43200];o=ctx.ENAW.piMonat(d,2027,0);nah(o.pe,155);assert.equal(o.ergaenzt,1);
  d.tage["2027-01-05"][7]=20000;assert.equal(ctx.ENAW.piMonat(d,2027,0),null);delete d.tage["2027-01-05"];assert.equal(ctx.ENAW.piMonat(d,2027,0),null);});
test("Stromzähler zum Monatsende",function(){
  var d=live(2027,0),en={data:{2026:{m:Array.from({length:12},function(_,i){return i===11?{sb:"14800",se:"25800"}:{};})},2027:{m:[]}}};
  assert.deepEqual(Array.from(ctx.GW.staende(d)),["sb","se"]);
  assert.equal(ctx.GW.standVorschlag(d,"sb",ctx.GW.leser(en,"sb"),"2027-02-02").stand,15048);assert.equal(ctx.GW.standVorschlag(d,"se",ctx.GW.leser(en,"se"),"2027-02-02").stand,25831);
  assert.equal(ctx.GW.standVorschlag(d,"gas",ctx.GW.leser(en,"gas"),"2027-02-02"),null);});
var haus={einheiten:[{k:"UG",n:"UG",flaeche:50},{k:"DG",n:"DG",flaeche:50}],belegung:[{id:"a",unit:"DG",art:"fewo",von:"2025-01-01",bis:"2025-07-31",pfix:1},{id:"b",unit:"UG",art:"fewo",von:"2025-08-01",bis:"",pfix:1}],jahre:{2025:{kosten:{}},2026:{kosten:{}}}};
var en={tariffs:{strom:[{from:"2024-01",ap:"30"},{from:"2026-07",ap:"40"}]},data:{2025:{stdg_s:"100",stug_s:"0",m:Array.from({length:12},function(_,i){return {sdg:String(100+(i+1)*10),sug:String((i+1)*100)};})},2026:{stug_s:"",m:Array.from({length:12},function(_,i){return i===5?{sug:"1800"}:i===6?{sug:"1900"}:{};})}}};
test("Strom Ferienwohnung: Etagenwechsel, Tarifwechsel, fehlende Stände",function(){
  var K={haus:haus,HS:HS,en:en,bookings:[]},P={posten:[{id:"s",a:"VF",q:"energie",c:{f:"stromfewo"}}],jahre:{}};
  var a=S.compute(P,2025,K).s;nah(a.v,(70+500)*.3);
  var b=S.compute(P,2026,Object.assign({},K,{_hc:null})).s;nah(b.v,600*.3+100*.4);assert.match(b.info,/700 kWh bis Ende Jul/);
  nah(HS.tarifPreis(en,2026),.35);assert.equal(HS.tarifPreis({},2026),null);});
test("Buchung nur, wenn alle Wörter vorkommen; Posten nur in ihren Jahren",function(){
  var K={F:F,fin:{rules:[],konten:{},tx:[{id:"1",d:"2026-08-05",b:-155,p:"Finanzkasse",z:"USt 2025 (Anna)",t:"",k:"x"},{id:"2",d:"2026-08-05",b:-76,p:"Finanzkasse",z:"USt 2025 (GbR)",t:"",k:"x"}]}};
  var P={posten:[{id:"u",a:"VF",q:"finanzen",c:{dir:-1,alle:"finanz ust anna"}},{id:"alt",a:"UST",q:"fest",c:{v:1},bis:2025},{id:"neu",a:"UST",q:"formel",c:{t:[{id:"u",f:.19}]},ab:2026}],jahre:{}};
  var r=S.compute(P,2026,K);nah(r.u.v,155);assert.equal(r.alt,undefined);nah(r.neu.v,29.45);r=S.compute(P,2025,K);nah(r.alt.v,1);assert.equal(r.neu,undefined);});
test("Rechnungen: Vorschlag, bestätigt, abgelehnt, im Haus verknüpft",function(){
  var ix=[{id:"a",datum:"2026-05-01",betrag:200,absender:"Maler_Muster",betreff:"Rechnung",kategorie:"Wohnen"},{id:"b",datum:"2026-06-01",betrag:300,absender:"Ikea",betreff:"Schrank",kategorie:"Einkaeufe"},
    {id:"c",datum:"2026-06-02",betrag:80,absender:"Autohaus",betreff:"Reparatur",kategorie:"Wohnen",belegart:"Handwerker"},{id:"d",datum:"2025-06-02",betrag:80,absender:"Maler",betreff:"alt",kategorie:"Wohnen"}];
  var K={idx:ix},p={id:"e",q:"rechnungen",c:{art:"erhalt"}},q={id:"i",q:"rechnungen",c:{art:"einr"}},n=function(l){return Array.from(l).map(function(x){return x.e.id+(x.stark?"+":"");}).join();};
  assert.equal(n(S.rgVorschlaege(p,2026,K,{})),"a+,b");assert.equal(n(S.rgVorschlaege(q,2026,K,{})),"b+,a");assert.equal(n(S.rgVorschlaege(q,2026,K,{a:{p:"-",n:["i"]}})),"b+");assert.equal(n(S.rgVorschlaege(p,2026,K,{a:{p:"-",n:["i"]}})),"a+,b");
  var D={posten:[p,q].map(function(x){return Object.assign({a:"VF"},x);}),jahre:{2026:{rg:{a:{p:"e",b:61.2,a:30.6},b:{p:"-"}}}}},r=S.compute(D,2026,K);nah(r.e.v,61.2);assert.equal(r.i.v,null);assert.equal(r.e.list[0].b,-61.2);});
