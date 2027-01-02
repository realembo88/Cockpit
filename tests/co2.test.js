/* Version 3.13: Aufteilung der CO₂-Kosten zwischen Mieter und Vermieter */
"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),vm=require("vm");
var H=require("./hilfe.js"),c={console:console,Date:Date,Math:Math,JSON:JSON};c.window=c;vm.createContext(c);vm.runInContext(H.lies("haus/logic.js"),c);var S=c.HAUS;
function daten(co2){return {einheiten:[{k:"A",flaeche:100},{k:"B",flaeche:100}],belegung:[{id:"m",unit:"A",art:"miete",name:"Muster",von:"2020-01-01",bis:"",personen:2,vz:100},{id:"e",unit:"B",art:"eigen",name:"Eigen",von:"2020-01-01",bis:"",personen:2}],
  jahre:{2026:{kosten:{heizung:{betrag:2000,co2:co2},muell:{betrag:200}},zaehler:{}}}};}
test("Stufen: Grenzen zählen zur höheren Stufe",function(){
  [[0,0],[11.9,0],[12,10],[16.9,10],[17,20],[21.9,20],[22,30],[26.9,30],[27,40],[32,50],[37,60],[42,70],[47,80],[51.9,80],[52,95],[90,95]].forEach(function(x){assert.equal(S.co2Stufe(x[0]).v,x[1],"bei "+x[0]);});});
test("Anteil des Vermieters wird beim Mieter abgezogen, die Kostenverteilung bleibt",function(){
  var ohne=S.calc(daten(),2026),mit=S.calc(daten({kg:4500,eur:300}),2026),a=ohne.mieter[0],b=mit.mieter[0];
  assert.equal(mit.co2.kgm2,22.5);assert.equal(mit.co2.vermieter,30);
  assert.equal(b.co2.eur,150);assert.equal(b.co2.abzug,45);assert.equal(b.co2.mieter,105);
  assert.equal(a.gesamt,1100);assert.equal(b.gesamt,1055);assert.equal(b.saldo,-145);
  assert.equal(b.summe,a.summe);assert.equal(mit.nach.miete.heizung,ohne.nach.miete.heizung);assert.equal(mit.gesamt,ohne.gesamt);
  assert.equal(ohne.co2Fehlt,true);assert.equal(mit.co2Fehlt,false);});
test("Unvollständige Angaben rechnen nichts, ältere Jahre ohne Hinweis",function(){
  var r=S.calc(daten({kg:4500}),2026);assert.equal(r.co2,null);assert.equal(r.mieter[0].gesamt,1100);
  var d=daten();d.jahre[2025]=d.jahre[2026];assert.equal(S.calc(d,2025).co2Fehlt,false);});
test("Abgleich: ein neueres Jahr ohne CO₂-Angaben verwirft sie nicht, Löschen bleibt gelöscht",function(){
  var j=function(co2){return {kosten:{heizung:{betrag:1,co2:co2}}};};
  assert.equal(S.co2Merge(j(),j({kg:5,t:2})).kosten.heizung.co2.kg,5);
  assert.equal(S.co2Merge(j({t:3}),j({kg:5,t:2})).kosten.heizung.co2.kg,undefined);
  assert.equal(S.co2Merge({},j({kg:5,t:2})).kosten.heizung.co2.kg,5);});
