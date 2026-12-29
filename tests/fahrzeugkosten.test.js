/* Kosten je Fahrzeug (auto/kosten.js), erfundene Daten */
"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),vm=require("vm"),H=require("./hilfe.js");
var c={console:console,Date:Date,Math:Math,JSON:JSON,Intl:Intl};c.window=c;vm.createContext(c);["finanzen/logic.js","auto/logic.js","auto/kosten.js"].forEach(function(f){vm.runInContext(H.lies(f),c);});
var R=[{name:"Mobilität / Auto",words:["tankstelle*","autohaus*","kfz*","reifen*"]},{name:"Versicherungen",words:["*versicherung*"]},{name:"Umbuchung",words:["umb*"],neutral:true}];
function t(id,d,b,p,z,x){return Object.assign({id:id,d:d,b:b,p:p,z:z||"",t:"",k:"K"},x||{});}
var auto={stamm:{corsa:{kennzeichen:"XX-AB 12",kzAb:"2026-05-01"},megane:{kennzeichen:"XX CD 3",kzAlt:[{k:"XX-AB 12",bis:"2026-04-30"}]},volvo:{kennzeichen:"XX-AB 1",werk:[{w:"Muster"}]}},
  volvo:{startOdo:1,entries:[{id:1,date:"2026-06-01",odo:100,fill:40,price:2}]},corsa:{startOdo:1,entries:[{id:2,date:"2026-06-01",odo:100,fill:30,price:0.5}]}};
var tx=[t("a","2026-01-10",-100,"Bundeskasse","Kfz-Steuer fuer XX AB 12 fuer"),t("b","2026-05-10",-300,"HUK Versicherung","KRAFTFAHRT-VERSICHERUNG 606/123456-P, XX-AB 12, ERSTBEITRAG"),
  t("c","2026-12-01",50,"HUK Versicherung","VERS.-NR. 606/123456-P BEITRAGSGUTHABEN"),t("d","2026-06-03",-80,"VISA TANKSTELLE A","KAUFUMSATZ 01.06 80.00"),t("e","2026-06-20",-80,"VISA TANKSTELLE A","KAUFUMSATZ 18.06 80.00"),
  t("f","2026-03-01",-500,"VISA AUTOHAUS MUSTER GMBH"),t("g","2026-03-02",-400,"Autohaus Fremd"),t("h","2026-03-03",-9000,"Autohaus Kauf","",{fz:"corsa",fa:"kauf"}),t("i","2026-02-01",-60,"Haus Versicherung","Gebäude")];
test("Kennzeichen mit Zeitraum, Versicherungsnummer, Tankeintrag, Werkstatt",function(){
  var K=c.FZK.neu({tx:tx,rules:R},auto),v=function(i){return K.von(tx.filter(function(q){return q.id===i;})[0]);};
  assert.equal(v("a").fz,"megane");assert.equal(v("b").fz,"corsa");assert.equal(v("c").fz,"corsa");assert.equal(v("d").fz,"volvo");assert.equal(v("e").fz,"allg");assert.equal(v("e").offen,false);
  assert.equal(v("f").fz,"volvo");assert.equal(v("g").offen,true);assert.equal(v("h").art,"kauf");
  var J=K.jahr(2026,null,tx);assert.equal(J.fz.corsa.kauf,-9000);assert.equal(J.fz.corsa.lauf,-250);assert.equal(J.fz.corsa.vers,-250);
  assert.equal(J.liste.reduce(function(s,q){return s+q.kat;},0),-10160,"Summe je Fahrzeug = Kategorie");assert.equal(J.tx.some(function(x){return x.t.id==="i";}),false);});
test("Merken und Zurücksetzen",function(){
  var f={tx:tx.map(function(x){return Object.assign({},x);}),rules:R};c.FZK.merke(f,"Autohaus Fremd","megane");assert.equal(c.FZK.neu(f,auto).von(f.tx[6]).fz,"megane");
  c.FZK.setze(f.tx[6],"allg");assert.equal(c.FZK.neu(f,auto).von(f.tx[6]).fz,"allg");c.FZK.setze(f.tx[6],"","");assert.equal(f.tx[6].fz,undefined);});
