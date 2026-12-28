/* Version 3.8: gemeinsame Vertragsliste, automatische Zählerübernahme, ruhigere Post-Warnung */
"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),vm=require("vm");
var H=require("./hilfe.js");
function lade(l){var c={console:console,Date:Date,Math:Math,JSON:JSON,Intl:Intl};c.window=c;vm.createContext(c);l.forEach(function(f){vm.runInContext(H.lies(f),c);});return c;}
var J=function(x){return JSON.parse(JSON.stringify(x));};
test("Vertragsliste: jede Zahlung zählt einmal, Gekündigtes nicht in die Kosten",function(){
  var V=lade(["vertraege/logic.js"]).VERTR;
  var d={vertraege:{a:{id:"a",name:"Stromvertrag",gruppe:"Strom & Gas",betrag:50,rh:1,fixKey:"k1",status:"aktiv"},b:{id:"b",name:"Altvertrag",betrag:20,rh:1,status:"gekuendigt"},c:{id:"c",name:"Gemeinde Muster Wasser",betrag:300,rh:12,status:"aktiv"}}};
  var x=function(k,o){return Object.assign({key:k,name:k,kat:"",grp:"",jahr:120,betrag:10,rhName:"monatlich",aktiv:true,bestaetigt:true,src:"auto",status:"",ber:"privat"},o);};
  var P=V.posten(d,{list:[x("k1",{jahr:600}),x("k2",{status:"kuendigen"}),x("k3",{status:"gekuendigt"}),x("k4",{bestaetigt:false}),x("k5",{aktiv:false})]},{"v:c":{s:"behalten"},k3:{s:"gekuendigt",jahr:99}},"2026-12-28");
  assert.equal(P.liste.length,6);assert.equal(P.monat,50+25+10);assert.equal(P.kuendigen,120);assert.equal(P.gespart,99+240);assert.equal(P.offen,1);
  assert.deepEqual(J(P.neu.map(function(q){return q.key;})),["k4"]);
  assert.equal(V.passend(P.liste,{name:"GEMEINDE MUSTER",jahr:300}).id,"c");assert.equal(V.passend(P.liste,{name:"GEMEINDE MUSTER",jahr:400}),null);});
test("Zählerstände: Energie füllt nach, eigene Ablesungen und gelöschte Tage bleiben",function(){
  var S=lade(["haus/logic.js"]).HAUS,m=function(a){return Array.from({length:12},function(_,i){return a[i]||{};});};
  var en={data:{2025:{w_s:"",m:m([{sug:"5"}])},2026:{w_s:"100",stug_s:"1000",stdg_s:"200",m:m([{sug:"1100",sdg:"250",w:"110"},{sug:"1200"}])}},_hw:{2026:{v:[40,50]}}};
  var d={einheiten:[{k:"UG"},{k:"EG"},{k:"DG"}],jahre:{2025:{zaehler:{UG:[{d:"2025-12-31",v:999}]}},2026:{zAus:{"DG|2026-01-31":1},zaehler:{UG:[{d:"2026-02-28",v:1190}],EG:[]}}}},vor=JSON.stringify(d.jahre[2025]);
  assert.ok(S.syncEnergie(d,en,2026)>0);var z=J(d.jahre[2026].zaehler);
  assert.deepEqual(z.UG.map(function(q){return q.v;}),[1000,1100,1190]);assert.deepEqual(z.DG.map(function(q){return q.v;}),[200]);assert.deepEqual(z.EG.map(function(q){return q.v;}),[0,40,90]);
  assert.equal(d.jahre[2026].wasserHZ.a,100);assert.equal(JSON.stringify(d.jahre[2025]),vor);
  assert.equal(S.syncEnergie(d,en,2026),0,"zweiter Lauf ändert nichts");
  en.data[2026].m[0].sug="1105";assert.equal(S.syncEnergie(d,en,2026),1);assert.equal(d.jahre[2026].zaehler.UG[1].v,1105);});
test("Post: Aussetzer erst nach einer Stunde melden, falsches Passwort sofort",function(){
  var P=lade(["post/logic.js"]).POST,j=1e12,k=function(f,min){return {stand:j,konten:{a:{name:"A",fehler:f,stand:j-min*60e3}}};};
  assert.equal(P.hinweise(k("A: Server nicht erreichbar",20),j).length,0);assert.equal(P.hinweise(k("A: Server nicht erreichbar",70),j).length,1);assert.equal(P.hinweise(k("A: Anmeldung abgelehnt",5),j).length,1);});
