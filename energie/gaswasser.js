/* Gas und Wasser aus den Messwerten des Raspberry Pi (energielive.json → data.zaehler): Tageswerte, Kosten, Leck- und Ausfall-Hinweise,
   Vorschlag für den Zählerstand zum Monatsende. Reine Rechenlogik, ohne Oberfläche.
   zaehler = {gas|wasser: {e: "m3"|"l", ok: ms der letzten Ablesung, m10: Menge der letzten 10 Min.,
     q: {Tag: [96 × [Menge, gemessene Sekunden] | null]}, tage: {Tag: [Menge, Sekunden]}}} */
(function(){
"use strict";
var STD=36e5,NACHT_BIS=24,LECK_VIERTEL=12,ART={gas:"Gas",wasser:"Wasser"};
function z(d,art){var x=d&&d.zaehler&&d.zaehler[art];return x&&x.tage?x:null;}
function da(d){return Object.keys(ART).filter(function(a){return z(d,a);});}
function tag(d,art,t){var x=z(d,art),r=x&&x.tage[t];return r?{menge:+r[0]||0,sek:+r[1]||0}:null;}
/* 96 Viertelstunden, null = nicht gemessen */
function reihe(d,art,t){var x=z(d,art),r=(x&&x.q&&x.q[t])||[],o=[];for(var i=0;i<96;i++)o.push(r[i]?+r[i][0]||0:null);return o;}
/* preise: {strom €/kWh, gas €/m³, wasser €/m³}; Menge Gas in m³, Wasser in Litern, Strom in Wh */
function kosten(art,menge,p){var x=p&&p[art];return x==null||menge==null?null:art==="gas"?menge*x:menge/1000*x;}
/* 24 Stundenwerte in € je Art */
function stundenKosten(d,t,p){var I={},o={strom:[],gas:[],wasser:[]},qs=(d.q&&d.q[t])||[];(d.felder||[]).forEach(function(f,i){I[f]=i;});
  function summe(l,h,f){var s=null;for(var i=h*4;i<h*4+4;i++)if(l[i]!=null)s=(s||0)+f(l[i]);return s;}
  var g=reihe(d,"gas",t),w=reihe(d,"wasser",t);
  for(var h=0;h<24;h++){o.strom.push(kosten("strom",summe(qs,h,function(e){return +e[I.bezug]||0;}),p));
    o.gas.push(kosten("gas",summe(g,h,Number),p));o.wasser.push(kosten("wasser",summe(w,h,Number),p));}
  return o;}
/* Wasser läuft: in der letzten Nacht (0–6 Uhr) mindestens 3 Stunden lang in jeder gemessenen Viertelstunde */
function leck(d,heute){var x=z(d,"wasser"),r=x&&x.q&&x.q[heute];if(!r)return null;var best=null,von=null,l=0;
  for(var i=0;i<=NACHT_BIS;i++){var e=i<NACHT_BIS?r[i]:null;
    if(e&&+e[0]>0&&+e[1]>=600){if(von===null){von=i;l=0;}l+=+e[0];}
    else{if(von!==null&&i-von>=LECK_VIERTEL&&(!best||i-von>best.n))best={von:von,n:i-von,liter:l};von=null;}}
  return best?{von:uhr(best.von),bis:uhr(best.von+best.n),stunden:best.n/4,liter:best.liter}:null;}
function uhr(i){return String(Math.floor(i/4)).padStart(2,"0")+":"+String(i%4*15).padStart(2,"0");}
/* Was liefert nichts mehr? Nur, wenn der Pi selbst aktuell sendet (sonst meldet das schon der Wächter für den Pi). */
function ausfall(d,jetzt){var o=[];if(!d||!d.stand||jetzt-d.stand>2*STD)return o;
  var s=d.live&&d.live.starr;if(s&&d.stand-s>=0.75*STD)o.push({art:"strom",seit:s,std:(d.stand-s)/STD});
  da(d).forEach(function(a){var ok=z(d,a).ok;if(ok&&d.stand-ok>=STD)o.push({art:a,seit:ok,std:(d.stand-ok)/STD});});return o;}
/* Wallbox-Wache vom Pi (evcc_wache.py): {txt, sub, rot} oder null. Beendete Störung nur, wenn eine Ladung fehlt, und höchstens 3 Tage lang */
function wallbox(d,jetzt){var w=d&&d.wallbox;if(!w||!d.stand||jetzt-d.stand>2*STD)return null;
  var kwh=function(x){return (x.fehl/1000).toLocaleString("de-DE",{maximumFractionDigits:1})+" kWh";},s=w.stoer,l=w.letzte;
  if(s){if(d.stand-s.seit<10*60e3)return null;var auto=s.art==="evcc";
    return {txt:auto?"Wallbox: evcc erfasst keine Ladung":"Wallbox nicht erreichbar",sub:(!auto?"Strom und WLAN der Wallbox prüfen":s.laedt?"Neustart von evcc folgt nach dem Laden":s.neustarts>=3?"Automatischer Neustart half nicht, bitte evcc prüfen":"evcc wird automatisch neu gestartet")+(s.fehl>=100?" · bisher "+kwh(s)+" nicht erfasst":""),rot:auto&&s.neustarts>=3};}
  if(l&&l.fehl>=100&&jetzt-l.bis<72*STD)return {txt:"Ladung nachtragen: "+kwh(l),sub:"evcc hat sie nicht erfasst, läuft jetzt aber wieder",rot:false,nach:true};
  return null;}
function iso(y,m,t){return y+"-"+String(m+1).padStart(2,"0")+"-"+String(t).padStart(2,"0");}
var STAND={gas:"Gas",wasser:"Wasser",sb:"Strom Bezug",se:"Strom Einspeisung"};
/* Arten, für die ein Zählerstand berechnet werden kann: Gas/Wasser über die Boards, Strom über die evcc-Messung */
function staende(d){return da(d).concat(d&&d.felder&&d.tage?["sb","se"]:[]);}
function einheit(a){return a==="gas"||a==="wasser"?"m³":"kWh";}
/* Verbrauch eines Tages in der Einheit des Zählers, null = nicht (genug) gemessen */
function tagStand(d,art,t){if(art==="sb"||art==="se")return window.ENAW?window.ENAW.tagKwh(d,t,art==="sb"?"bezug":"einsp"):null;
  var x=z(d,art),r=x&&x.tage[t];return r?(+r[0]||0)/(art==="wasser"?1000:1):null;}
/* Stand zum Ende des letzten abgeschlossenen Monats = jüngster abgelesener Stand davor + gemessener Verbrauch seitdem.
   lies(y,m): eingetragener Stand zum Ende des Monats m (m=-1 = Jahresanfang) oder null. Nur, wenn kein Tag fehlt. */
function standVorschlag(d,art,lies,heute){if(staende(d).indexOf(art)<0)return null;
  var y=+heute.slice(0,4),m=+heute.slice(5,7)-2;if(m<0){m=11;y--;}
  if(lies(y,m)!=null)return null;var summe=0,a=y,b=m;
  for(var k=0;k<12;k++){var n=new Date(a,b+1,0).getDate();
    for(var t=1;t<=n;t++){var r=tagStand(d,art,iso(a,b,t));if(r==null)return null;summe+=r;}
    b--;var alt=b<0?(lies(a,-1)!=null?lies(a,-1):lies(a-1,11)):lies(a,b);
    if(alt!=null)return {y:y,m:m,basis:alt,verbrauch:summe,stand:Math.round((alt+summe)*1000)/1000};
    if(b<0){b=11;a--;}}
  return null;}
/* Lesehilfe für energie.json (Felder wie im Bereich Energie) */
function leser(en,art){var f={gas:["gas_s","g"],wasser:["w_s","w"],sb:["stb_s","sb"],se:["ste_s","se"]}[art];return function(y,m){var j=en&&en.data&&en.data[y];if(!j)return null;
  var v=m<0?j[f[0]]:((j.m||[])[m]||{})[f[1]],n=v==null||v===""?NaN:parseFloat(String(v).replace(",","."));return isFinite(n)?n:null;};}
window.GW={ART:ART,z:z,da:da,tag:tag,reihe:reihe,kosten:kosten,stundenKosten:stundenKosten,leck:leck,ausfall:ausfall,wallbox:wallbox,STAND:STAND,staende:staende,einheit:einheit,standVorschlag:standVorschlag,leser:leser};
})();
