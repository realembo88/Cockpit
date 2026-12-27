"use strict";
var t=require("node:test"),a=require("node:assert"),h=require("./hilfe.js");
var A=h.lade("auto/logic.js","AUTO"),J=h.lade("jahreswechsel/logic.js","JW");
t("Auto: verkauftes Fahrzeug erinnert nicht mehr, Daten bleiben",function(){
  var x=A.blank();["volvo","megane"].forEach(function(f){x.termine["k"+f]={id:"k"+f,fz:f,art:"hu",datum:"2027-01-10",wdh:24,vorlauf:30,t:1};});
  x.megane.entries.push({id:1,odo:5,fill:1,date:"2026-12-01"});
  a.equal(A.termine(x,"2027-01-01").length,2);x.stamm.megane={weg:{am:"2026-12-20"},t:5};
  a.deepEqual(Array.from(A.termine(x,"2027-01-01"),function(e){return e.fz;}),["volvo"]);a.deepEqual(Array.from(A.vorhanden(x)),["corsa","volvo"]);
  var m=A.merge(x,{stamm:{megane:{t:3}}},1,9);a.equal(m.stamm.megane.weg.am,"2026-12-20");a.equal(m.megane.entries.length,1);
  a.deepEqual(Array.from(J.autos(x),function(q){return q.k;}),["corsa","volvo"]);
});
