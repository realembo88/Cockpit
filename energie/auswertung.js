/* Energie-Auswertung aus den Messwerten des Raspberry Pi (energielive.json): Monatskosten, Hochrechnung,
   Grundlast und Hinweis bei ungewöhnlich hohem Verbrauch. Reine Rechenlogik, ohne Oberfläche. */
(function(){
"use strict";
var VOLL=23*3600,MIN_TAGE=3,MIN_VERGLEICH=7;
function idx(d){var o={};(d.felder||[]).forEach(function(f,i){o[f]=i;});return o;}
function wert(d,t,f){var r=d.tage[t],i=idx(d)[f];return r&&i!=null?(+r[i]||0):0;}
function ok(d){return !!(d&&d.felder&&d.tage);}
/* vollständig gemessene, abgeschlossene Tage */
function volle(d,heute){return Object.keys(d.tage).sort().filter(function(t){return t<heute&&wert(d,t,"sek")>=VOLL;});}
function median(a){if(!a.length)return null;var s=a.slice().sort(function(x,y){return x-y;}),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;}
function tageImMonat(ym){var p=ym.split("-");return new Date(+p[0],+p[1],0).getDate();}
/* tarif {ap,ep in €/kWh, gp in €/Monat}; wb {kwh,net} = Ladungen des Monats laut evcc. Haus: Tagesmittel der vollen Tage × Monatstage. */
function monat(d,heute,tarif,wb){
  if(!ok(d))return null;var ym=heute.slice(0,7),n=tageImMonat(ym),tag=+heute.slice(8),v=volle(d,heute).filter(function(t){return t.slice(0,7)===ym;});
  function mittel(f){return v.reduce(function(a,t){return a+wert(d,t,f);},0)/1000/(v.length||1);}
  var o={ym:ym,tage:v.length,imMonat:n,genug:v.length>=MIN_TAGE,hausTag:mittel("haus"),netzTag:mittel("hausNetz"),einspTag:mittel("einsp"),wbBisher:wb&&wb.kwh||0,wbNetz:wb&&wb.net!=null?wb.net:(wb&&wb.kwh||0)};
  if(!o.genug)return o;
  var f=n/tag;o.hausKwh=o.netzTag*n;o.wbKwh=o.wbNetz*f;o.netzKwh=o.hausKwh+o.wbKwh;
  if(tarif&&tarif.ap){o.eHaus=o.hausKwh*tarif.ap;o.eWb=o.wbKwh*tarif.ap;o.eGrund=tarif.gp||0;o.eEinsp=o.einspTag*n*(tarif.ep||0);o.gesamt=o.eHaus+o.eWb+o.eGrund-o.eEinsp;}
  return o;}
/* Grundlast: mittlere Hausleistung 1–5 Uhr, Median der vorhandenen Nächte (Watt) */
function grundlast(d){if(!ok(d)||!d.q)return null;var i=idx(d).haus,l=[];
  Object.keys(d.q).forEach(function(t){var r=(d.q[t]||[]).slice(4,20).filter(Boolean);if(r.length>=12)l.push(r.reduce(function(a,e){return a+(+e[i]||0)*4;},0)/r.length);});
  return l.length>=2?{watt:median(l),naechte:l.length}:null;}
/* letzter voller Tag gegen den Median der bis zu 28 Tage davor – nur Haus, ohne Wallbox */
function auffaellig(d,heute){if(!ok(d))return null;var v=volle(d,heute);if(v.length<MIN_VERGLEICH+1)return {lernt:true,tage:v.length,noetig:MIN_VERGLEICH+1};
  var t=v[v.length-1],m=median(v.slice(-29,-1).map(function(x){return wert(d,x,"haus")/1000;})),k=wert(d,t,"haus")/1000;
  return {tag:t,kwh:k,ueblich:m,hoch:k>m*1.5&&k-m>=4,proz:m>0?Math.round((k/m-1)*100):null};}
/* Monatswerte wie aus dem Solar-Export (kWh): pe Erzeugung, pas Entnahme und pis Beladung des Speichers, hv Verbrauch mit Wallbox, xe Einspeisung, xb Bezug.
   Nur, wenn jeder Tag des Monats mindestens zur Hälfte gemessen ist; fehlende Stunden eines Tages werden hochgerechnet. */
function tagKwh(d,t,f){var s=wert(d,t,"sek");if(!d.tage[t]||s<43200)return null;return wert(d,t,f)/1000*(s<86000?86400/s:1);}
function piMonat(d,y,m){if(!ok(d))return null;var ym=y+"-"+("0"+(m+1)).slice(-2),n=tageImMonat(ym),o={pe:0,pas:0,pis:0,hv:0,xe:0,xb:0,ergaenzt:0};
  for(var i=1;i<=n;i++){var t=ym+"-"+("0"+i).slice(-2);if(tagKwh(d,t,"pv")==null)return null;if(wert(d,t,"sek")<86000)o.ergaenzt++;
    o.pe+=tagKwh(d,t,"pv");o.pas+=tagKwh(d,t,"akkuEntl");o.pis+=tagKwh(d,t,"akkuLaden");o.hv+=tagKwh(d,t,"haus")+tagKwh(d,t,"wb");o.xe+=tagKwh(d,t,"einsp");o.xb+=tagKwh(d,t,"bezug");}
  return o;}
window.ENAW={tagKwh:tagKwh,piMonat:piMonat,monat:monat,grundlast:grundlast,auffaellig:auffaellig,volle:volle};
})();
