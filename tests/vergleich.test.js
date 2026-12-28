"use strict";
var test=require("node:test"),assert=require("node:assert/strict"),H=require("./hilfe.js");
var V=H.lade("ferienwohnung/vergleich.js","VERGL"),HS=H.lade("haus/logic.js","HAUS"),F=H.lade("finanzen/logic.js","FIN");
var nah=function(a,b){assert.ok(Math.abs(a-b)<.01,a+" statt "+b);};
var B=[{arr:"2026-01-30",dep:"2026-02-02",price:300,channel:"Booking.com"},{arr:"2026-03-01",dep:"2026-03-05",price:400,channel:"Direktbuchung"},{arr:"2026-03-10",dep:"2026-03-12",price:999,channel:"Booking.com",cancelled:true}];
test("Umsatz anteilig je Monat, Aufenthalt zählt bei Abreise",function(){var u=V.umsatz(B,2026);nah(u.ein[0],200);nah(u.ein[1],100);nah(u.ein[2],400);assert.equal(u.auf[1],1);assert.equal(u.auf[0],0);nah(u.portal[2],0);});
test("Provision aus Rechnungen: Leistungsmonat, keine Doppelten",function(){
  assert.equal(V.rechnungsMonat({betreff:"Provision_Maerz_2026",datum:"2026-04-03"}),"2026-03");assert.equal(V.rechnungsMonat({betreff:"Rechnung",datum:"2026-01-03"}),"2025-12");
  var bs=[1,2,3].map(function(m){return {arr:"2026-0"+m+"-01",dep:"2026-0"+m+"-03",price:200,channel:"Booking.com"};}),ix=[1,2,3].map(function(m){return {id:"a"+m,md5:"x"+m,absender:"Bookingcom_BV",betrag:26,datum:"2026-0"+(m+1)+"-03"};});
  nah(V.provision(bs,ix.concat(ix),2026).satz,.13);assert.equal(V.provision(bs,ix.slice(0,2),2026),null);});
test("Strom: Lücke verteilt, fehlendes Ende geschätzt",function(){var en={data:{2026:{stug_s:"1000",m:["1100","1200","","1400","","","","","","","",""].map(function(x){return {sug:x};})}}};
  var s=V.strom(en,2026,"UG",function(){return .3;});s.eur.forEach(function(x){nah(x,30);});assert.deepEqual(Array.from(s.geschaetzt).slice(0,3),[2,3,4]);});
var haus={einheiten:[{k:"UG",n:"UG",flaeche:50},{k:"EG",n:"EG",flaeche:50}],belegung:[{id:"a",unit:"UG",art:"fewo",von:"2026-01-01",bis:"",pfix:1},{id:"b",unit:"EG",art:"eigen",von:"2026-01-01",bis:"",personen:2}],jahre:{2026:{kosten:{heizung:{betrag:2400}}},2027:{kosten:{}}}};
var fin={rules:[],pmap:{},zmap:{software:{c:"Ferienwohnung: Kosten"},kurbeitrag:{c:"Ferienwohnung: Kosten"},anzeige:{c:"Ferienwohnung: Kosten"}},tx:[{d:"2025-12-24",b:-360,p:"Smoobu",z:"Software"},{d:"2026-02-01",b:-50,p:"X",z:"Kurbeitrag"},{d:"2026-02-03",b:-20,p:"Y",z:"Anzeige"}]};
test("Jahr: alle Kosten, Kurbeitrag außen vor, Abstand summiert",function(){
  var q={bookings:B,index:[],haus:haus,finanzen:fin,HAUS:HS,FIN:F,energie:{tariffs:{strom:[{from:"2026-01",ap:"30"}]},data:{2026:{stug_s:"0",m:[{sug:"100"}]}}}};
  var r=V.jahr({miete:"600",reinigung:30,ust:7,ab:"2026-01"},q,2026,"2026-03-15");assert.equal(r.m.length,3);var f=r.m[1];
  nah(f.nk,100);nah(f.strom,30);nah(f.software,30);nah(f.sonst,20);nah(r.kur,50);nah(f.reinigung,30);nah(f.prov,15);nah(f.ust,100*7/107);nah(f.kosten,225+100*7/107);
  nah(r.abstand,r.s.rest-1800);nah(r.m[2].abstand,r.abstand);
  var z=V.jahr({miete:600,ab:"2026-01"},q,2027,"2027-01-05");assert.equal(z.hausJahr,2026);nah(z.m[0].nk,100);assert.equal(V.jahr({miete:600,ab:"2026-01"},q,2025,"2026-03-15").m.length,0);
  assert.equal(V.ausblick(r,219),null,"erst mit ganzem Jahr");});
test("Kleinunternehmer: keine Steuer auf Einnahmen, aber auf die Provision",function(){var q={bookings:B,index:[],haus:haus,finanzen:fin,HAUS:HS,FIN:F,energie:null},r=V.jahr({miete:600,ust:0,ustProv:19,ab:"2026-01"},q,2026,"2026-03-15");nah(r.s.ust,0);nah(r.s.ustProv,r.s.prov*.19);nah(r.s.kosten,r.s.prov*1.19+r.s.nk+r.s.software+r.s.sonst);});
test("Schwelle: bei genau so vielen Nächten Gleichstand",function(){var r={m:Array(12),v:{miete:600},s:{n:100,ein:10000,prov:1000,ust:600,reinigung:900,strom:500,nk:1200,software:300}},a=V.ausblick(r,100);nah(a.je,70);assert.equal(a.schwelle,Math.ceil(8700/70));nah(a.abstand,7000-8700);});
