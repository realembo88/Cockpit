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
window.ENAW={monat:monat,grundlast:grundlast,auffaellig:auffaellig,volle:volle};
})();
