/* Jahreswechsel: Zählerstände, Kilometer, Kontoauszüge, Daten und Belege zum 31.12. – Prüflogik ohne Oberfläche.
   Zählerstände landen direkt im Bereich „energie“ (Dezember), alles andere im Bereich „jahreswechsel“:
   {jahre:{JJJJ:{km:{auto:{v,t}},ok:{punkt:{v,t}},ab:{feld:JJJJ-MM-TT}}}} */
(function(){
"use strict";
var ZAEHLER=[{f:"g",s:"gas_s",n:"Gas",e:"m³"},{f:"w",s:"w_s",n:"Wasser",e:"m³"},{f:"sb",s:"stb_s",n:"Strom Bezug (1.8.0)",e:"kWh"},
  {f:"se",s:"ste_s",n:"Strom Einspeisung (2.8.0)",e:"kWh"},{f:"sdg",s:"stdg_s",n:"Zwischenzähler Dachgeschoss",e:"kWh"},{f:"sug",s:"stug_s",n:"Zwischenzähler Untergeschoss",e:"kWh"}];
var HAND=[{id:"rechnungen",t:"Offene Rechnungen geprüft",s:"Was steuerlich noch in dieses Jahr soll, muss in der Regel bis 31.12. überwiesen sein",href:"../dokumente/index.html#offen"},
  {id:"handwerker",t:"Handwerkerrechnungen abgelegt",s:"mit ausgewiesenem Lohnanteil, per Überweisung bezahlt",href:"../dokumente/index.html#eingang"},
  {id:"belege",t:"Papierbelege gescannt",s:"auch Kassenbons fürs Gewerbe und die Ferienwohnung",href:"../dokumente/index.html#eingang"},
  {id:"arbeitstage",t:"Arbeitstage vor Ort und im Homeoffice gezählt",s:"für die Werbungskosten",href:"../steuer/index.html"},
  {id:"tarife",t:"Neue Preise für Strom, Gas und Wasser eingetragen",s:"falls sie sich zum 1. Januar ändern",href:"../energie/index.html#preise"}];
function num(v){if(v==null||String(v).trim()==="")return null;var n=parseFloat(String(v).replace(",","."));return isNaN(n)?null:n;}
function norm(d){d=d&&typeof d==="object"?d:{};if(!d.jahre||typeof d.jahre!=="object")d.jahre={};return d;}
function jahr(d,y){d=norm(d);var j=d.jahre[y]||(d.jahre[y]={});["km","ok","ab"].forEach(function(k){if(!j[k])j[k]={};});return j;}
/* je Eintrag gewinnt der neuere */
function merge(a,b){a=norm(JSON.parse(JSON.stringify(a||{})));b=norm(b);Object.keys(b.jahre).forEach(function(y){var x=jahr(a,y),z=b.jahre[y]||{};
  ["km","ok"].forEach(function(k){Object.keys(z[k]||{}).forEach(function(i){if(!x[k][i]||(z[k][i].t||0)>(x[k][i].t||0))x[k][i]=z[k][i];});});
  Object.keys(z.ab||{}).forEach(function(i){if(!x.ab[i]||z.ab[i]>x.ab[i])x.ab[i]=z.ab[i];});});return a;}
/* Um welches Jahr geht es? Ab März ist wieder das laufende Jahr dran. */
function fuer(heute){var y=+heute.slice(0,4);return +heute.slice(5,7)<=2?y-1:y;}
function fenster(heute){var x=heute.slice(5);return x>="12-20"||x<="01-31";}
/* letzter Stand vor dem Dezember: {v,m} */
function vorher(en,y,z){var J=en&&en.data&&en.data[y];if(!J)return null;for(var i=10;i>=0;i--){var v=num(J.m&&J.m[i]&&J.m[i][z.f]);if(v!=null)return {v:v,m:i};}
  var s=num(J[z.s]);if(s!=null)return {v:s,m:-1};var p=en.data[y-1];s=num(p&&p.m&&p.m[11]&&p.m[11][z.f]);return s!=null?{v:s,m:-1}:null;}
function stand(en,y,z){var J=en&&en.data&&en.data[y];return num(J&&J.m&&J.m[11]&&J.m[11][z.f]);}
/* {ok,warn,txt}: kleiner als vorher wird abgelehnt, sehr großer Sprung nur gemeldet */
function pruefe(en,y,z,v){var p=vorher(en,y,z);if(v==null||isNaN(v)||v<0)return {ok:false,txt:"Bitte eine Zahl eingeben."};if(!p)return {ok:true};
  if(v<p.v)return {ok:false,txt:"Kleiner als der letzte Stand – bitte noch einmal ablesen."};
  var J=en.data[y],q=null;for(var i=p.m-1;i>=0;i--){q=num(J.m[i][z.f]);if(q!=null)break;}
  if(q!=null&&p.v>q){var je=(p.v-q)/(p.m-i),jetzt=(v-p.v)/(11-p.m);if(jetzt>je*3&&jetzt-je>50)return {ok:true,warn:true,txt:"Deutlich mehr als zuletzt – stimmt die Ablesung?"};}
  return {ok:true};}
function setzeStand(en,y,z,v){en.data=en.data||{};var J=en.data[y];if(!J)J=en.data[y]={gas_s:"",w_s:"",stb_s:"",ste_s:"",stdg_s:"",stug_s:"",m:[]};if(!Array.isArray(J.m))J.m=[];
  while(J.m.length<12)J.m.push({g:"",w:"",sb:"",se:"",sev:"",sdg:"",sug:"",pe:"",pas:"",pis:""});J.m[11][z.f]=v==null?"":String(v);return en;}
function autos(a){return Object.keys(a||{}).filter(function(k){return a[k]&&Array.isArray(a[k].entries)&&!((a.stamm||{})[k]||{}).weg;}).map(function(k){var l=a[k].entries.map(function(e){return +e.odo||0;}).concat([+a[k].startOdo||0]);
  return {k:k,n:k.charAt(0).toUpperCase()+k.slice(1),letzter:Math.max.apply(null,l)};});}
function de(s){return s?String(s).slice(0,10).split("-").reverse().join("."):"";}
function lokal(ts){var d=new Date(ts);return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);}
/* alle Punkte: {id,g,t,s,ok,auto,href}. Automatisch erkannte Punkte haken sich selbst ab, von Hand geht immer. */
function punkte(y,q){
  var j=jahr(q.jw,y),neu=(y+1)+"-01-01",silv=y+"-12-31",l=[];
  function add(g,id,t,s,auto,href){var h=!!(j.ok[id]&&j.ok[id].v);l.push({g:g,id:id,t:t,s:s,ok:auto===true||h,auto:auto===true,hand:h,href:href||""});}
  ZAEHLER.forEach(function(z){if(vorher(q.energie,y,z)||stand(q.energie,y,z)!=null)add("zaehler","z-"+z.f,z.n,"",stand(q.energie,y,z)!=null);});
  autos(q.auto).forEach(function(a){add("km","km-"+a.k,a.n,"",!!(j.km[a.k]&&j.km[a.k].v));});
  var f=q.finanzen||{},K=f.konten||{},letzte={},imp={};(f.tx||[]).forEach(function(x){if(!letzte[x.k]||x.d>letzte[x.k])letzte[x.k]=x.d;});
  (f.imports||[]).forEach(function(i){if(!imp[i.konto]||i.ts>imp[i.konto])imp[i.konto]=i.ts;});
  Object.keys(K).forEach(function(k){var b=letzte[k]||"",sd=K[k].saldo&&K[k].saldo.d||"";if(sd>b)b=sd;var i=imp[K[k].name];
    add("konten","k-"+k,K[k].name||k,b?"letzte Buchung "+de(b):"noch keine Buchung",b>=silv||!!(i&&lokal(i)>=neu),"../finanzen/index.html#import");});
  var m=q.energie&&q.energie.data&&q.energie.data[y]&&q.energie.data[y].m&&q.energie.data[y].m[11],t1=0;Object.keys(m&&m.src||{}).forEach(function(k){t1=Math.max(t1,m.src[k].t1||0);});
  add("daten","senec","PV- und Speicherdaten bis 31.12.",t1?"eingelesen bis "+de(lokal(t1)):"für Dezember noch nichts eingelesen",!!(m&&m.pi)||!!(q.live&&q.live.tage&&q.live.tage[y+"-12-01"]&&q.live.tage[silv]&&lokal(q.live.stand||0)>=neu)||!!t1&&t1>=new Date(y,11,31,20).getTime(),"../energie/index.html#daten");
  var ls=q.live&&q.live.ladungenStand;add("daten","ladungen","Ladevorgänge der Wallbox",ls?"zuletzt geholt "+de(lokal(ls))+" (läuft von selbst)":"",!!ls&&lokal(ls)>=neu,"../energie/index.html");
  var fs=q.fewo&&q.fewo.lastSync;add("daten","fewo","Buchungen der Ferienwohnung abgeglichen",fs?"zuletzt "+de(lokal(fs)):"",!!fs&&lokal(fs)>=neu,"../ferienwohnung/index.html");
  var ab=((q.abfall||{}).termine||[]).some(function(x){return x.d>=neu;});add("daten","abfall","Abfuhrplan "+(y+1),ab?"ist hinterlegt":"fehlt noch",ab,"../abfall/index.html");
  var si=q.sicherung&&+q.sicherung.stand;add("daten","sicherung","Datensicherung nach dem Jahreswechsel",si?"zuletzt "+de(lokal(si)):"noch nie gelaufen",!!si&&lokal(si)>=neu,"../einstellungen.html#jobs");
  HAND.forEach(function(h){add("hand",h.id,h.t,h.s,false,h.href);});
  return l;}
function hinweis(heute,q){if(!fenster(heute))return null;var y=fuer(heute),l=punkte(y,q),o=l.filter(function(x){return !x.ok;}),z=o.filter(function(x){return x.g==="zaehler"||x.g==="km";}).length;
  if(!o.length)return null;var tag=heute.slice(5);
  return {y:y,offen:o.length,alle:l.length,ablesen:z,jetzt:z>0&&(tag==="12-31"||tag<="01-05")};}
window.JW={ZAEHLER:ZAEHLER,norm:norm,jahr:jahr,merge:merge,fuer:fuer,fenster:fenster,vorher:vorher,stand:stand,pruefe:pruefe,setzeStand:setzeStand,autos:autos,punkte:punkte,hinweis:hinweis,de:de};
})();
