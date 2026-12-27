"use strict";
var t=require("node:test"),a=require("node:assert"),h=require("./hilfe.js");var V=h.lade("vertraege/logic.js","VERTR");
function fr(titel,x){return Object.assign({id:"f1",titel:titel,datum:"2026-10-31",wdh:1,vorlauf:7,erledigt:"2026-11-30",t:1},x||{});}
function vt(f){var o=V.blank();o.fristen[f.id]=f;return o;}
function en(y,m,feld,w){var d={};d[y]={m:[]};for(var i=0;i<12;i++)d[y].m.push({});d[y].m[m-1][feld]=w;return {data:d};}
t("Aufgaben: Ziel je Frist",function(){
  a.equal(V.fristZiel(fr("Gaszähler ablesen")),"energie/index.html#gas");a.equal(V.fristZiel(fr("Stromzähler ablesen")),"energie/index.html#strom");
  a.equal(V.fristZiel(fr("Heizung: Anlagendruck prüfen")),"haus/index.html#ablesung");a.equal(V.fristZiel(fr("Kurtaxe melden")),"vertraege/index.html#f-f1");
});
t("Aufgaben: eingetragener Zählerstand hakt die Frist ab",function(){
  var x=vt(fr("Gaszähler ablesen"));a.equal(V.messSync(x,en(2026,12,"g",""),null,"2026-12-31"),0);a.equal(V.messSync(x,en(2026,12,"w","5"),null,"2026-12-31"),0);
  a.equal(V.messSync(x,en(2026,12,"g","26000"),null,"2026-12-20"),0,"noch nicht fällig");
  a.equal(V.messSync(x,en(2026,12,"g","26000"),null,"2026-12-31"),1);a.equal(V.naechste(x.fristen.f1),"2027-01-31");
  var k=vt(fr("Kurtaxe melden"));a.equal(V.messSync(k,en(2026,12,"g","1"),null,"2026-12-31"),0);
});
t("Aufgaben: Druckablesung hakt die Heizungsfrist ab",function(){
  var f=fr("Heizung: Anlagendruck prüfen",{datum:"2026-11-01",erledigt:"2026-12-01",vorlauf:3,monate:[10,11,12,1,2,3,4]}),x=vt(f);
  function hs(d,p){return {technik:{ablesungen:[{datum:d,druck:p}]}};}
  a.equal(V.messSync(x,null,hs("2026-12-20",1.5),"2027-01-02"),0);a.equal(V.messSync(x,null,hs("2027-01-02",null),"2027-01-02"),0);
  a.equal(V.messSync(x,null,hs("2027-01-02",1.5),"2027-01-02"),1);a.equal(V.naechste(f),"2027-02-01");
});
