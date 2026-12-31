/* Kredite (finanzen/kredit.js), erfundene Daten */
"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),H=require("./hilfe.js"),K=H.lade("finanzen/kredit.js","KRED"),VM=H.lade("finanzen/vermoegen.js","VERM"),plain=function(x){return JSON.parse(JSON.stringify(x));};
var CSV="\uFEFFName des Instituts;Produkt;Kundennummer;Produktinhaber;IBAN;Saldo;Saldo in EUR;Aktueller Stand;Kreditbetrag;Vertragsabschluss;Kreditende;Kreditstand per;Zinssatz nom.;Zinssatz eff.\nBank;Giro;1;Name;DE1;5,00;5,00;28.12.2026 17:46;;;;;;\nBank;Darlehen;1;Name;DE2;-100000,00;-100000,00;28.12.2026 17:46;120000;01.02.2020;30.06.2040;28.12.2026;1,2;1,21\n";
var tx=[["2025-01-30",1],["2026-11-30",400],["2026-12-30",400]].map(function(x,i){return {id:"t"+i,d:x[0],b:-500,k:"KR",p:"Bank",z:"IN EUR: Tilgung 400,00 Zinsen 100,00"};});
test("Finanzübersicht: nur Kredite, ohne Kundennummer, IBAN und Namen",function(){
  var l=plain(K.parse(CSV));assert.equal(l.length,1);assert.deepEqual(l[0],{bank:"Bank",produkt:"Darlehen",betrag:120000,stand:100000,standT:"2026-12-28",start:"2020-02-01",ende:"2040-06-30",zins:1.2,eff:1.21});
  assert.equal(K.parse("Buchungstag;Betrag\n1;2"),null);
  var d=VM.blank(),s=function(id,f){VM.setze(d,id,f,1);};assert.deepEqual(plain(K.uebernehmen(d,l,tx,s)),{neu:1,upd:0,alt:0});
  var p=K.liste(d)[0];assert.equal(p.konto,"KR");assert.equal(p.schaetz,undefined);VM.setze(d,p.id,{bindung:"2030-01-01",name:"Haus"},2);
  assert.deepEqual(plain(K.uebernehmen(d,[Object.assign({},l[0],{stand:99000,standT:"2027-03-01"})],tx,s)),{neu:0,upd:1,alt:0});p=K.liste(d)[0];assert.equal(p.name,"Haus");assert.equal(p.bindung,"2030-01-01");assert.equal(p.stand,99000);
  assert.equal(K.uebernehmen(d,l,tx,s).alt,1,"älterer Stand überschreibt nichts");});
test("Restschuld folgt den Buchungen, danach dem Plan",function(){
  var p={stand:100000,standT:"2026-12-28",zins:1.2,rh:1,tart:"rate",konto:"KR",betrag:120000,ende:"2040-06-30",bindung:"2030-01-15"};
  var r=K.rechne(p,tx,"2026-12-31");assert.equal(r.rest,99600);assert.equal(r.geschaetzt,0);assert.equal(r.rate,500);assert.equal(r.naechste,"2027-01-30");assert.ok(r.amEnde>0&&r.ende>p.ende);
  assert.equal(r.plan[0].zins,99.6);assert.equal(r.plan[r.plan.length-1].rest,0);assert.equal(r.beiBindung,r.plan.filter(function(x){return x.d<="2030-01-15";}).pop().rest);
  r=K.rechne(p,tx,"2027-03-15");assert.equal(r.geschaetzt,2);assert.equal(r.kurve.filter(function(x){return x.jahr===2026;})[0].rest,99600);});
test("gleiche Tilgung je Quartal über Suchwörter",function(){
  var g=[{id:"a",d:"2026-10-02",b:-500,k:"G",z:"Teil zahlung Darlehen"},{id:"b",d:"2026-10-02",b:-50,k:"G",z:"DARLEHENSABSCHLUSS IBAN"}];
  var r=K.rechne({stand:2000,standT:"2026-10-02",zins:4,rh:3,tart:"tilgung",such:"Teilzahlung Darlehen",suchZ:"Darlehensabschluss"},g,"2026-12-31");
  assert.equal(r.rate,500);assert.equal(r.zinsJahr,50);assert.equal(r.plan.length,4);assert.equal(r.ende,"2027-10-02");assert.equal(r.restZins,50);});
test("Zinsbindung: ab 24 Monaten, ab 6 Monaten dringend",function(){
  var d=function(b){return {pos:{a:{id:"a",art:"kredit",name:"X",bindung:b}}};};
  assert.equal(K.hinweise(d("2029-02-01"),"2026-12-31").length,0);assert.equal(K.hinweise(d("2028-06-30"),"2026-12-31")[0].rot,false);assert.equal(K.hinweise(d("2027-05-30"),"2026-12-31")[0].rot,true);assert.equal(K.hinweise(null,"2026-12-31").length,0);});
test("Reinvermögen: Haus dazu, Schulden ab, Anteile ohne Haus",function(){
  var d=VM.blank();VM.setze(d,"k",{art:"konto",name:"Konto",wert:1000},1);VM.setze(d,"h",{art:"immo",name:"Haus",wert:300000,standT:"2026-12-31"},1);VM.setze(d,"s",{art:"kredit",name:"Kredit",stand:5},1);
  var r=VM.auswerten(d,null,null,null,{s:100000});assert.equal(r.summe,301000);assert.equal(r.geld,1000);assert.equal(r.rein,201000);assert.equal(r.gruppen[0].anteil,100);assert.equal(r.gruppen.length,2);});
