"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),H=require("./hilfe.js"),cp=require("node:child_process"),path=require("node:path");
var G=H.lade("energie/gaswasser.js","GW"),plain=function(x){return JSON.parse(JSON.stringify(x));};
function q(f){return Array.from({length:96},function(_,i){return f(i);});}
function monat(y,m,v,o){o=o||{};for(var t=1;t<=new Date(y,m+1,0).getDate();t++)o[y+"-"+String(m+1).padStart(2,"0")+"-"+String(t).padStart(2,"0")]=[v,86400];return o;}

test("Leck: 3 Stunden ununterbrochen nachts, Toilettenspülung zählt nicht",function(){
  var d=function(f){return {zaehler:{wasser:{e:"l",tage:{},q:{"2027-01-10":q(f)}}}};};
  assert.deepEqual(plain(G.leck(d(function(i){return [i>=2&&i<16?1:0,900];}),"2027-01-10")),{von:"00:30",bis:"04:00",stunden:3.5,liter:14});
  assert.equal(G.leck(d(function(i){return [i%5?3:0,900];}),"2027-01-10"),null);
  assert.equal(G.leck(d(function(i){return i<24?[1,0]:[0,900];}),"2027-01-10"),null,"verteilter Zuwachs aus einem Ausfall ist kein Leck");
  assert.equal(G.leck({},"2027-01-10"),null);
});
test("Ausfall: Strom eingefroren, Board weg, Pi weg",function(){
  var n=1.8e12,s=36e5,d={stand:n,live:{starr:n-2*s},zaehler:{gas:{tage:{},ok:n-3*s},wasser:{tage:{},ok:n-60e3}}};
  assert.deepEqual(plain(G.ausfall(d,n)).map(function(x){return x.art+x.std;}),["strom2","gas3"]);
  assert.deepEqual(plain(G.ausfall(d,n+3*s)),[]);
  assert.deepEqual(plain(G.ausfall({stand:n,live:{starr:n-6e5}},n)),[]);
});
test("Zählerstand zum Monatsende",function(){
  var t=monat(2027,1,2,monat(2027,0,10)),d={zaehler:{gas:{tage:t},wasser:{tage:t}}};
  var en={data:{2026:{m:Array.from({length:12},function(_,i){return i===11?{g:"25900,5",w:"980"}:{};})},2027:{gas_s:"",m:[]}}};
  assert.equal(G.standVorschlag(d,"gas",G.leser(en,"gas"),"2027-02-03").stand,26210.5);
  assert.deepEqual(plain(G.standVorschlag(d,"gas",G.leser(en,"gas"),"2027-03-01")),{y:2027,m:1,basis:25900.5,verbrauch:366,stand:26266.5});
  assert.equal(G.standVorschlag(d,"wasser",G.leser(en,"wasser"),"2027-02-03").stand,980.31);
  en.data[2027].m=[{g:"26200"}];assert.equal(G.standVorschlag(d,"gas",G.leser(en,"gas"),"2027-02-03"),null,"schon eingetragen");
  assert.equal(G.standVorschlag(d,"gas",G.leser(en,"gas"),"2027-03-01").stand,26256);
  delete t["2027-02-10"];assert.equal(G.standVorschlag(d,"gas",G.leser(en,"gas"),"2027-03-01"),null,"fehlender Tag");
});
test("Kosten je Stunde",function(){
  var d={felder:["pv","bezug"],q:{"2027-01-10":q(function(i){return i<4?[0,250]:null;})},zaehler:{gas:{tage:{},q:{"2027-01-10":q(function(i){return i<4?[.1,900]:null;})}}}};
  var k=plain(G.stundenKosten(d,"2027-01-10",{strom:.3,gas:1.2,wasser:5.65}));
  assert.ok(Math.abs(k.strom[0]-.3)<1e-9&&Math.abs(k.gas[0]-.48)<1e-9);assert.equal(k.wasser[0],null);assert.equal(k.strom[1],null);
});
test("Pi-Dienst (Python)",function(){
  var r=cp.spawnSync("python3",[path.join(__dirname,"energie_pi_test.py")],{encoding:"utf8"});assert.equal(r.status,0,r.stderr);
});

test("Wallbox-Wache: Warnung, Neustart-Hinweis, fehlende Ladung nachtragen",function(){
  var j=1e12,d=function(w){return {stand:j,wallbox:w};},s=function(o){return d({stoer:Object.assign({seit:j-3600e3,art:"evcc",fehl:0,neustarts:0},o)});};
  assert.equal(G.wallbox({stand:j},j),null);assert.equal(G.wallbox(s({seit:j-300e3}),j),null);
  assert.match(G.wallbox(s({laedt:true,fehl:5000}),j).sub,/nach dem Laden · bisher 5 kWh/);assert.equal(G.wallbox(s({neustarts:3}),j).rot,true);
  assert.match(G.wallbox(s({art:"netz"}),j).txt,/nicht erreichbar/);
  assert.equal(G.wallbox(d({letzte:{seit:j-9e6,bis:j-1e6,fehl:0,neustarts:1}}),j),null);
  assert.match(G.wallbox(d({letzte:{seit:j-9e6,bis:j-1e6,fehl:26592,neustarts:1}}),j).txt,/26,6 kWh/);assert.equal(G.wallbox(d({letzte:{bis:j-80*3600e3,fehl:26592}}),j),null);});
