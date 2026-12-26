"use strict";
var t=require("node:test"),a=require("node:assert"),h=require("./hilfe.js");
var JW=h.lade("jahreswechsel/logic.js","JW"),EN=h.lade("energie/auswertung.js","ENAW");
function P(x){return JSON.parse(JSON.stringify(x));}
function en(){var m=[];for(var i=0;i<12;i++)m.push({g:i<11?String(100+i*10):"",w:"",sb:""});return {data:{2026:{gas_s:"90",w_s:"5",m:m}}};}
var gas=JW.ZAEHLER[0],was=JW.ZAEHLER[1];
t("Jahreswechsel: Jahr, Fenster, Zählerprüfung",function(){
  a.equal(JW.fuer("2026-12-31"),2026);a.equal(JW.fuer("2027-01-05"),2026);a.equal(JW.fuer("2027-03-01"),2027);
  a.ok(JW.fenster("2026-12-26"));a.ok(JW.fenster("2027-01-31"));a.ok(!JW.fenster("2027-02-01"));
  a.deepEqual(P(JW.vorher(en(),2026,gas)),{v:200,m:10});a.deepEqual(P(JW.vorher(en(),2026,was)),{v:5,m:-1});
  a.equal(JW.pruefe(en(),2026,gas,199).ok,false);a.equal(JW.pruefe(en(),2026,gas,212).txt,undefined);a.equal(JW.pruefe(en(),2026,gas,900).warn,true);
  var e=JW.setzeStand(en(),2026,gas,212);a.equal(JW.stand(e,2026,gas),212);a.equal(e.data[2026].m[10].g,"200");
});
t("Jahreswechsel: Punkte haken sich selbst ab, Merge nimmt den neueren Haken",function(){
  var q={energie:en(),auto:{corsa:{startOdo:10,entries:[{odo:50}]},stamm:{}},finanzen:{konten:{A:{name:"Giro"},B:{name:"Spar"}},tx:[{k:"A",d:"2026-12-31"},{k:"B",d:"2026-12-01"}],imports:[{konto:"Spar",ts:new Date(2027,0,2,9).getTime()}]}};
  var by={};JW.punkte(2026,q).forEach(function(p){by[p.id]=p;});
  a.ok(by["k-A"].ok);a.ok(by["k-B"].ok);a.ok(!by["z-g"].ok);a.ok(!by["km-corsa"].ok);a.equal(by["z-sb"],undefined);
  var m=JW.merge({jahre:{2026:{ok:{x:{v:true,t:1}}}}},{jahre:{2026:{ok:{x:{v:false,t:2}},km:{c:{v:5,t:1}}}}});
  a.equal(m.jahre[2026].ok.x.v,false);a.equal(m.jahre[2026].km.c.v,5);
  a.equal(JW.hinweis("2026-12-31",q).jetzt,true);a.equal(JW.hinweis("2026-12-26",q).jetzt,false);a.equal(JW.hinweis("2026-06-01",q),null);
});
function live(n,letzter){var d={felder:["haus","hausNetz","einsp","sek"],tage:{},q:{}};for(var i=1;i<=n;i++){var x=i===n&&letzter?letzter:10000;d.tage["2026-12-"+("0"+i).slice(-2)]=[x,x/2,1000,86400];}return d;}
t("Energie: Hochrechnung, Auffälligkeit, Grundlast",function(){
  var o=EN.monat(live(10),"2026-12-11",{ap:0.3,ep:0.1,gp:20},{kwh:33,net:22});
  a.equal(o.tage,10);a.ok(Math.abs(o.hausKwh-155)<1e-9);a.ok(Math.abs(o.wbKwh-62)<1e-9);a.ok(Math.abs(o.gesamt-(217*0.3+20-3.1))<1e-9);
  a.equal(EN.monat(live(2),"2026-12-03",null,null).genug,false);
  a.equal(EN.auffaellig(live(5),"2026-12-06").lernt,true);a.equal(EN.auffaellig(live(9),"2026-12-10").hoch,false);a.equal(EN.auffaellig(live(9,18000),"2026-12-10").hoch,true);
  var d=live(2),r=[];for(var i=0;i<96;i++)r.push([50,50,0,900]);d.q={a:r,b:r};a.equal(EN.grundlast(d).watt,200);
});
t("Speicher: große Bereiche werden gepackt und unverändert gelesen",function(){
  var C=h.cockpit(),tx=[];for(var i=0;i<3000;i++)tx.push({id:"x"+i*7919%10007,d:"2026-01-"+(i%28+1),p:"Bäckerei Müller € "+i%40,b:-i/7,z:"漢\u0001\uD83D"});
  C.save("finanzen",{tx:tx});a.deepEqual(P(C.getLocal("finanzen",null)),P({tx:tx}));
  a.notEqual(C.getLocal("finanzen",null),C.getLocal("finanzen",null));
});
