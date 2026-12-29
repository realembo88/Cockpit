/* ===== Kosten je Fahrzeug aus den Kontobuchungen =====
   Die Kategorie „Mobilität“ bleibt eine Kategorie; jede Buchung bekommt zusätzlich ein Fahrzeug und eine Kostenart.
   Reihenfolge: von Hand (t.fz) → Kennzeichen/Fahrgestellnummer im Verwendungszweck → Versicherungsnummer, die an anderer Stelle mit Kennzeichen steht →
   gemerkter Empfänger (finanzen.fzmap) → Tankeintrag mit gleichem Betrag → Modellname → sonst „Allgemein“.
   Genutzt von Finanzen und Auto. Ohne persönliche Daten: Kennzeichen und Empfänger stehen nur in den privaten Daten.
   auto.stamm[fz]: kennzeichen, kzAb? (ab wann das heutige Kennzeichen gilt), kzAlt? [{k,bis}] (frühere Kennzeichen), fin, such,
   werk? [{w,ab?}] (Stammwerkstatt: Wort im Empfänger). */
var FZK=(function(){
"use strict";
var F=typeof window!=="undefined"?window.FIN:null,A=typeof window!=="undefined"?window.AUTO:null;
var ARTEN=[["kauf","Kauf"],["sprit","Sprit"],["werkstatt","Werkstatt & Reifen"],["versicherung","Versicherung"],["steuer","Kfz-Steuer"],["parken","Parken"],["bahn","Bahn"],["sonst","Sonstiges"]];
var RE={vers:/kraftf(ah)?rt|kfz.{0,3}vers|kraftf.{0,12}versicherung/i,steuer:/kfz.{0,3}steuer|kraftfahrzeugsteuer/i,
  sprit:/tankst|\bts\b|\bavia\b|\baral\b|\bshell\b|\besso\b|\bomv\b|\bjet\b|\bhem\b|\bagip\b|\btamoil\b|\bpetrol\b|\btotal ?energies\b|\bionity\b|service-station|\bstar station\b/i,
  parken:/paybyphone|easypark|parkhaus|parkplatz|parkster|\bparken\b|\bpp \w/i,bahn:/deutsche bahn|\bdb vertrieb|\bbahn\b/i,
  werk:/autohaus|werkstatt|reifen|\bt(ü|ue)v\b|dekra|kfz-?(service|meister|technik)|autoglas|a\.?t\.?u\b/i};
function alnum(s){return String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");}
function wort(s){return String(s||"").toLowerCase().replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/ß/g,"ss").replace(/[^a-z0-9]+/g," ").trim();}
/* Empfänger ohne Kartenzusatz und Rechtsform */
function schluessel(p){return wort(String(p||"").replace(/^visa\s+/i,"").replace(/^paypal\s*\*/i,"")).replace(/\b(gmbh|co|kg|ag|e v|ohg|gbr)\b/g," ").replace(/\s+/g," ").trim();}
function hatKz(z,k){if(!k)return false;var i=-1;while((i=z.indexOf(k,i+1))>-1)if(!/\d/.test(z.charAt(i+k.length)))return true;return false;}
function kategorie(rules){var r=(rules||[]).filter(function(x){return x&&/mobilit/i.test(x.name);})[0]||(rules||[]).filter(function(x){return x&&/auto|kfz/i.test(x.name);})[0];return r?r.name:"";}
function name(id){return id==="allg"?"Allgemein":((A.FZ[id]||{}).kurz||id);}
function artName(a){var x=ARTEN.filter(function(q){return q[0]===a;})[0];return x?x[1]:a;}
function kaufTag(t){var m=/KAUFUMSATZ\s+(\d{2})\.(\d{2})/i.exec(t.z||"");if(!m)return t.d;var y=+t.d.slice(0,4),s=y+"-"+m[2]+"-"+m[1];return s>t.d?(y-1)+s.slice(4):s;}
function neu(fin,auto){
  fin=fin||{tx:[]};auto=A.norm(JSON.parse(JSON.stringify(auto||{})));
  var rules=fin.rules||F.DEFAULT_RULES,kat=kategorie(rules),map=fin.fzmap||{},ids=A.IDS,kz=[],werk=[],fins={},pol={},tank={},memo={};
  ids.forEach(function(id){var s=auto.stamm[id]||{};if(s.kennzeichen)kz.push({k:alnum(s.kennzeichen),fz:id,ab:s.kzAb||"",bis:""});
    (s.kzAlt||[]).forEach(function(q){kz.push({k:alnum(q.k),fz:id,ab:"",bis:q.bis||""});});if(s.fin)fins[id]=alnum(s.fin);(s.werk||[]).forEach(function(q){if(q&&q.w)werk.push({w:wort(q.w),ab:q.ab||"",fz:id});});
    if(!(A.FZ[id]||{}).elektrisch)(auto[id].entries||[]).forEach(function(e){if(e.price!=null&&+e.fill>0)(tank[Math.round(e.fill*e.price*100)]=tank[Math.round(e.fill*e.price*100)]||[]).push({fz:id,d:e.date});});});
  function kennz(t){var z=alnum(t.z),r=null;ids.some(function(id){if(fins[id]&&z.indexOf(fins[id])>-1){r=id;return true;}return false;});if(r)return r;
    kz.some(function(q){if((!q.ab||t.d>=q.ab)&&(!q.bis||t.d<=q.bis)&&hatKz(z,q.k)){r=q.fz;return true;}return false;});return r;}
  function police(t){var m=/\b(\d{3})\s?\/\s?(\d{5,7}-[A-Z])\b/.exec(t.z||"");return m?m[1]+"/"+m[2]:"";}
  (fin.tx||[]).forEach(function(t){var p=police(t),k=p&&kennz(t);if(k)pol[p]=k;});
  function artVon(t){var s=(t.p||"")+" "+(t.z||"");if(t.fa)return t.fa;if(RE.steuer.test(s))return "steuer";if(RE.vers.test(s)||pol[police(t)])return "versicherung";
    if(RE.bahn.test(s))return "bahn";if(RE.parken.test(s))return "parken";if(RE.werk.test(t.p||""))return "werkstatt";if(RE.sprit.test(t.p||""))return "sprit";return merk(t)?"werkstatt":"sonst";}
  function merk(t){var s=schluessel(t.p);if(s.length<4)return null;var x=map[s];if(x&&!x.del)return x;return werk.filter(function(q){return (" "+s+" ").indexOf(" "+q.w)>-1&&(!q.ab||t.d>=q.ab);})[0]||null;}
  /* "mob" = Kategorie Mobilität, "vers" = Kfz-Versicherung in einer anderen Ausgabenkategorie, "" = gehört nicht dazu */
  function relevant(t){var c=F.category(t,rules);if(c===kat)return "mob";if(F.isNeutral(c,rules))return "";var s=(t.p||"")+" "+(t.z||"");return RE.vers.test(s)||pol[police(t)]?"vers":t.fz?"mob2":"";}
  function von(t){if(memo[t.id])return memo[t.id];var a=artVon(t),o={fz:"allg",wie:"",art:a,offen:false},k,m;
    if(t.fz){o.fz=t.fz;o.wie="hand";}
    else if((k=kennz(t))){o.fz=k;o.wie="kennzeichen";}
    else if((k=pol[police(t)])){o.fz=k;o.wie="versicherung";}
    else if((m=merk(t))){o.fz=m.fz;o.wie="gemerkt";}
    else if(a==="sprit"&&(k=tanken(t))){o.fz=k;o.wie="tankeintrag";}
    else if((k=modell(t))){o.fz=k;o.wie="name";}
    else o.offen=a==="werkstatt"||a==="sonst"&&Math.abs(t.b)>=100&&!/adac|automobil-?club/i.test((t.p||"")+(t.z||""));
    return memo[t.id]=o;}
  function tanken(t){var c=Math.round(Math.abs(t.b)*100),kd=kaufTag(t),l=[];[c-1,c,c+1].forEach(function(q){l=l.concat(tank[q]||[]);});
    l=l.filter(function(e){return Math.abs(A.tage(e.d,kd))<=3;});return l.length?l[0].fz:null;}
  function modell(t){var s=" "+wort((t.p||"")+" "+(t.z||""))+" ",r=null;ids.some(function(id){if(A.suchWorte(auto,id).some(function(w){return s.indexOf(" "+w+" ")>-1;})){r=id;return true;}return false;});return r;}
  /* Auswertung eines Jahres. konten: {konto:1} oder null */
  function jahr(y,konten,txs){var o={},l=[];ids.concat("allg").forEach(function(id){o[id]={id:id,name:name(id),kat:0,vers:0,kauf:0,lauf:0,n:0,offen:0,mon:Array(12).fill(0),arten:{}};});
    (txs||fin.tx).forEach(function(t){if(t.d.slice(0,4)!==String(y)||konten&&!konten[t.k])return;var r=relevant(t);if(!r)return;var v=von(t),q=o[v.fz]||o.allg;
      q.n++;if(v.offen)q.offen++;if(r==="mob"){q.kat+=t.b;q.mon[+t.d.slice(5,7)-1]+=t.b;}else if(r==="vers")q.vers+=t.b;
      q.arten[v.art]=(q.arten[v.art]||0)+t.b;if(v.art==="kauf")q.kauf+=t.b;else q.lauf+=t.b;l.push({t:t,fz:q.id,art:v.art,wie:v.wie,offen:v.offen,rel:r});});
    Object.keys(o).forEach(function(k){var q=o[k];["kat","vers","kauf","lauf"].forEach(function(f){q[f]=Math.round(q[f]*100)/100;});});
    return {fz:o,liste:ids.concat("allg").map(function(id){return o[id];}).filter(function(q){return q.n;}),tx:l};}
  return {kat:kat,relevant:relevant,von:von,jahr:jahr};}
/* von Hand setzen; "" = wieder automatisch */
function setze(t,fz,art){if(fz!=null){if(fz)t.fz=fz;else delete t.fz;}if(art!=null){if(art)t.fa=art;else delete t.fa;}t.fzt=Date.now();return t;}
/* alle Buchungen dieses Empfängers künftig diesem Fahrzeug zuordnen */
function merke(fin,p,fz){var k=schluessel(p);if(k.length<4)return false;fin.fzmap=fin.fzmap||{};fin.fzmap[k]={fz:fz,t:Date.now()};return true;}
return {ARTEN:ARTEN,neu:neu,setze:setze,merke:merke,schluessel:schluessel,name:name,artName:artName,kategorie:kategorie};
})();
if(typeof window!=="undefined")window.FZK=FZK;
