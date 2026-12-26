"use strict";
var t=require("node:test"),a=require("node:assert"),h=require("./hilfe.js");
var F=h.lade("ferienwohnung/preise.js","FEWOP");
function tage(von,n,p,extra){var o={};for(var i=0;i<n;i++)o[F.plus(von,i)]=[p,2,1,p];return Object.assign(o,extra||{});}
function an(A,d){return A.naechte.filter(function(x){return x.d===d;})[0];}
t("Preise: Feiertage und lange Wochenenden",function(){
  a.equal(F.ostern(2027),"2027-03-28");a.equal(F.ostern(2026),"2026-04-05");
  a.equal(F.langesWE("2027-03-25"),"Ostern");a.equal(F.langesWE("2027-03-28"),"Ostern");a.equal(F.langesWE("2027-03-29"),null);
  a.equal(F.langesWE("2027-05-05"),"Christi Himmelfahrt");a.equal(F.langesWE("2027-02-05"),null);
});
t("Preise: Nachlass gestaffelt, nie unter Mindestpreis, kein Nachlass auf Nachlass",function(){
  var r={min:55},A=F.auswerten({tage:tage("2027-02-01",60,80),regeln:r,heute:"2027-02-01",buchungen:[]});
  a.equal(an(A,"2027-02-02").ziel,64);a.equal(an(A,"2027-02-10").ziel,68);a.equal(an(A,"2027-02-22").ziel,72);
  a.equal(an(A,"2027-02-05").ziel,68);a.equal(an(A,"2027-02-13").ziel,72);a.equal(an(A,"2027-02-19").art,"");
  A=F.auswerten({tage:{"2027-02-02":[64,2,1,80],"2027-02-03":[60,2,1,60],"2027-02-04":[50,2,1,50]},regeln:r,heute:"2027-02-01"});
  a.equal(an(A,"2027-02-02").art,"");a.equal(an(A,"2027-02-03").ziel,55);a.equal(an(A,"2027-02-04").ziel,55);a.equal(an(A,"2027-02-04").art,"rauf");
  A=F.auswerten({tage:{"2027-02-02":[64,2,1,80]},regeln:{min:55,grundNeu:9},grundStand:5,heute:"2027-02-01"});a.equal(an(A,"2027-02-02").ziel,55);
});
t("Preise: Aufschläge nur weit im Voraus, Höchstpreis, Termine gehen vor",function(){
  var q={tage:tage("2027-02-01",120,100),heute:"2027-02-01",buchungen:[],regeln:{min:55,termine:[{name:"Fest",von:"2027-04-10",bis:"2027-04-11",pz:20}]}},A=F.auswerten(q);
  a.equal(an(A,"2027-03-26").ziel,115);a.equal(an(A,"2027-03-30").ziel,110);a.equal(an(A,"2027-03-30").grund,"Osterferien");a.equal(an(A,"2027-04-10").ziel,120);a.equal(an(A,"2027-04-20").art,"");
  q.regeln.max=105;a.equal(an(F.auswerten(q),"2027-04-10").ziel,105);q.regeln.max=90;a.equal(an(F.auswerten(q),"2027-04-10").art,"");
});
t("Preise: gefragte Wochenenden aus den Buchungen, belegte Nächte und Lücken",function(){
  var bu=[];for(var d="2025-02-01";d<"2027-01-31";d=F.plus(d,1))if(F.wochenende(d)&&d.slice(5,7)==="06")bu.push({arr:d,dep:F.plus(d,1)});
  bu.push({arr:"2027-02-10",dep:"2027-02-12"},{arr:"2027-02-13",dep:"2027-02-15"});
  var A=F.auswerten({tage:tage("2027-02-01",200,100),heute:"2027-02-01",buchungen:bu,regeln:{}});
  a.equal(an(A,"2027-06-11").ziel,115);a.equal(an(A,"2027-07-09").art,"");a.ok(an(A,"2027-02-10").zu);
  a.deepEqual(JSON.parse(JSON.stringify(A.luecken.map(function(l){return [l.von,l.n,l.min];}))),[["2027-02-12",1,2]]);
  a.equal(F.auswerten({tage:{"2027-02-03":[null,null,1,null]},heute:"2027-02-01"}).bloecke[0].art,"ohne");
});
t("Preise: Schulferien mit angrenzendem Wochenende, gesperrte Zeiträume",function(){
  a.equal(F.ferien("2027-03-18"),null);a.equal(F.ferien("2027-03-19"),"Osterferien");a.equal(F.ferien("2027-04-03"),"Osterferien");a.equal(F.ferien("2027-04-04"),null);
  a.equal(F.ferien("2027-09-12"),"Sommerferien");a.equal(F.ferien("2027-09-13"),null);
  var tg=tage("2027-02-01",20,80);["02","09","12","15","16"].forEach(function(d){tg["2027-02-"+d][2]=0;});["10","11"].forEach(function(d){tg["2027-02-"+d][2]=0;});
  var s=F.auswerten({tage:tg,heute:"2027-02-01",buchungen:[{arr:"2027-02-10",dep:"2027-02-12"}]}).sperren;
  a.deepEqual(JSON.parse(JSON.stringify(s.map(function(x){return [x.von,x.n,x.puffer];}))),[["2027-02-02",1,false],["2027-02-09",1,true],["2027-02-12",1,true],["2027-02-15",2,false]]);
});
