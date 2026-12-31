/* Vermögen – Rechenkern (ohne Oberfläche). Nachfolger des Vermögensteils der früheren „Leitplanken“, ohne Regelwerk und Ampeln.
   Datenbereich "vermoegen": {pos:{id:{id, art:"konto"|"etf"|"krypto"|"aktie", name, sym (Kürzel in kurse.json),
     stueck, einstand (Kaufwert gesamt €), wert (nur Konten, €), kurs (von Hand, € je Stück), kursT, reserve (Konto zählt als Notgroschen), t, del}}}
   konto (Schlüssel eines Kontos aus Finanzen): Kontostand wird automatisch aus dem letzten Kontoauszug übernommen.
   Kurse: kurse.json der GitHub-Aufgabe (.github/kurse.py): {ts, SYM:{price,cur,t,abruf}, fx:{USD,GBP}} – nur öffentliche Marktdaten.
   immo: Haus/Wohnung mit geschätztem Wert (wert, standT). kredit: siehe kredit.js; zählt als Schuld, wenn schulden {id: Restschuld} übergeben wird.
   Edelmetalle kommen ohne Eingabe aus dem Bereich "edelmetall" (Gramm × jüngster bekannter Kurs).
   Sync: je Position gewinnt die jüngere Änderung (t); Löschen = del:true. */
(function(root){
"use strict";
var ARTEN=[{id:"konto",name:"Konten & Bargeld",icon:"🏦"},{id:"etf",name:"ETFs",icon:"📈"},{id:"krypto",name:"Krypto",icon:"₿"},
  {id:"aktie",name:"Einzelaktien",icon:"📊"},{id:"edel",name:"Edelmetalle",icon:"🪙"},{id:"immo",name:"Immobilien",icon:"🏠"}];
var METALLNAME={gold:"Gold",silver:"Silber",platinum:"Platin",palladium:"Palladium"},UNZE=31.1034768;

function blank(){return {pos:{}};}
function norm(d){d=d&&typeof d==="object"?d:blank();if(!d.pos||typeof d.pos!=="object"||Array.isArray(d.pos))d.pos={};return d;}
function merge(l,r){l=norm(JSON.parse(JSON.stringify(l||null)));r=norm(JSON.parse(JSON.stringify(r||null)));var o={pos:{}};
  Object.keys(Object.assign({},l.pos,r.pos)).forEach(function(k){var a=l.pos[k],b=r.pos[k];o.pos[k]=!a?b:!b?a:((a.t||0)>=(b.t||0)?a:b);});return o;}
function n(v){v=typeof v==="number"?v:parseFloat(String(v==null?"":v).replace(/\s/g,"").replace(",","."));return isFinite(v)?v:0;}
function positionen(d){d=norm(d);return Object.keys(d.pos).map(function(k){return d.pos[k];}).filter(function(p){return p&&!p.del&&p.name;});}
function neueId(){return "v"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function setze(d,id,f,jetzt){d=norm(d);jetzt=jetzt||Date.now();var alt=id&&d.pos[id]&&!d.pos[id].del?d.pos[id]:{id:id||neueId()},p=Object.assign({},alt,f,{t:jetzt});
  if(p.art==="kredit"||p.art==="immo"){["sym","stueck","kurs","kursT","reserve","einstand"].forEach(function(k){delete p[k];});}
  else if(p.art==="konto"){if(!p.konto)delete p.konto;delete p.sym;delete p.stueck;delete p.kurs;delete p.kursT;}else{delete p.wert;delete p.reserve;delete p.konto;}
  Object.keys(p).forEach(function(k){if(p[k]===""||p[k]==null||p[k]===false)delete p[k];});d.pos[p.id]=p;return p;}
function loeschen(d,id,jetzt){d=norm(d);if(d.pos[id])d.pos[id]={id:id,del:true,t:jetzt||Date.now()};}

/* Kurs in Euro: GBp = Pence; Fremdwährung über die Euro-Kurse in fx (1 EUR = x Fremdwährung) */
function kursEur(q,fx){if(!q||!(+q.price>0))return null;var p=+q.price,c=q.cur||"EUR";
  if(c==="GBp"||c==="GBX"){p=p/100;c="GBP";}if(c==="EUR")return p;var r=fx&&+fx[c];return r>0?p/r:null;}

/* Edelmetalle: Gramm je Metall × jüngster Kurs aus den übergebenen Quellen [{usd:{gold…},fx,ts,quelle}] (+ Tages-Schnappschuss im Verlauf) */
function edelmetalle(em,quellen){if(!em||!em.positions)return null;var l=(quellen||[]).filter(function(q){return q&&q.usd&&q.fx;}).slice(),
    hs=Object.keys(em.history||{}).sort();
  for(var i=hs.length-1;i>=0;i--){var h=em.history[hs[i]];if(h&&h.usd&&h.fx){l.push({usd:h.usd,fx:h.fx,ts:Date.parse(hs[i]+"T12:00:00"),quelle:"Verlauf"});break;}}
  l.sort(function(x,y){return (+y.ts||0)-(+x.ts||0);});var pr=l[0]||null,met=[];
  Object.keys(em.positions).forEach(function(m){var g=0,kauf=0;(em.positions[m]||[]).forEach(function(p){g+=+p.gramm||0;kauf+=+p.einkauf||0;});
    if(!(g>0))return;var kurs=pr&&pr.usd&&pr.usd[m]?pr.usd[m]*pr.fx:null;
    met.push({id:"edel_"+m,art:"edel",name:METALLNAME[m]||m,gramm:g,einstand:kauf,kurs:kurs,wert:kurs!=null?g/UNZE*kurs:null,ts:pr?+pr.ts||null:null});});
  return met.length?{liste:met,ts:pr?+pr.ts||null:null}:null;}

/* Alles zusammenrechnen. kurse: kurse.json (oder null); edel: Ergebnis von edelmetalle() (oder null) */
function auswerten(d,kurse,edel,konten,schulden){var fx=kurse&&kurse.fx,gr={},fehlt=[];ARTEN.forEach(function(a){gr[a.id]={art:a.id,name:a.name,icon:a.icon,pos:[],wert:0,einstand:0,mitEinstand:0};});
  positionen(d).forEach(function(p){if(p.art==="kredit")return;var x={id:p.id,art:gr[p.art]?p.art:"konto",name:p.name,sym:p.sym||"",stueck:n(p.stueck),einstand:p.einstand!=null?n(p.einstand):null,reserve:!!p.reserve,roh:p};
    if(x.art==="konto"){var ko=p.konto&&konten?konten[p.konto]:null;
      if(ko&&ko.saldo&&ko.saldo.v!=null){x.wert=n(ko.saldo.v);x.ts=Date.parse(ko.saldo.d+"T12:00:00")||null;x.auto=ko.name||p.konto;}
      else{x.wert=n(p.wert);x.ts=p.t||null;if(p.konto)x.autoFehlt=true;}}
    else if(x.art==="immo"){x.wert=n(p.wert);x.ts=p.standT?Date.parse(p.standT+"T12:00:00"):p.t||null;}
    else{var q=p.sym&&kurse?kurse[p.sym]:null,e=kursEur(q,fx);
      if(e!=null){x.kurs=e;x.ts=(q.t?q.t*1000:q.abruf)||kurse.ts||null;x.quelle=q.src||"Kurse";x.cur=q.cur||"EUR";x.kursOrig=+q.price;
        if(+q.prev>0)x.tag=(q.price/q.prev-1)*100;if(Array.isArray(q.hist))x.hist=q.hist;}
      else if(n(p.kurs)>0){x.kurs=n(p.kurs);x.ts=p.kursT||null;x.hand=true;}
      x.wert=x.kurs!=null?x.stueck*x.kurs:null;}
    gr[x.art].pos.push(x);});
  if(edel)edel.liste.forEach(function(m){gr.edel.pos.push(Object.assign({},m,{edel:true}));});
  var summe=0,einstand=0,marktWert=0;
  ARTEN.forEach(function(a){var g=gr[a.id];g.pos.sort(function(x,y){return (y.wert||0)-(x.wert||0);});
    g.pos.forEach(function(x){if(x.wert==null){fehlt.push(x.name);return;}g.wert+=x.wert;
      if(x.art!=="konto"&&x.art!=="immo"&&x.einstand!=null&&x.einstand>0){g.einstand+=x.einstand;g.mitEinstand+=x.wert;}});
    summe+=g.wert;einstand+=g.einstand;marktWert+=g.mitEinstand;});
  /* Anteile ohne Immobilien – sonst verschwindet das Geldvermögen neben dem Haus */
  var immo=gr.immo.wert,geld=summe-immo,sch=Object.keys(schulden||{}).reduce(function(s,k){return s+(+schulden[k]||0);},0);
  var gruppen=ARTEN.map(function(a){var g=gr[a.id];g.anteil=a.id==="immo"?0:geld>0?g.wert/geld*100:0;return g;}).filter(function(g){return g.pos.length;});
  var reserve=gruppen.reduce(function(s,g){return s+g.pos.filter(function(x){return x.reserve;}).reduce(function(t,x){return t+x.wert;},0);},0);
  return {gruppen:gruppen,summe:summe,geld:geld,immo:immo,hatImmo:!!gr.immo.pos.length,schulden:sch,rein:summe-sch,einstand:einstand,gv:einstand>0?marktWert-einstand:null,gvProz:einstand>0?(marktWert/einstand-1)*100:null,
    reserve:reserve,fehlt:fehlt};}

/* Durchschnittliche private Ausgaben der letzten 12 vollen Monate aus Finanzen (ohne Geschäftskonten und neutrale Kategorien) */
function ausgaben(f,F,heute){if(!f||!Array.isArray(f.tx)||!f.tx.length||!F)return null;
  try{var R=f.rules||F.DEFAULT_RULES;F.setPartnerMap(f.pmap,f.tmap,f.zmap);var d=heute?new Date(heute+"T12:00:00"):new Date(),bis=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"),
      vd=new Date(d.getFullYear(),d.getMonth()-12,1),von=vd.getFullYear()+"-"+String(vd.getMonth()+1).padStart(2,"0"),s=0,ms={};
    f.tx.forEach(function(t){var ym=t.d.slice(0,7);if(ym<von||ym>=bis||t.b>=0)return;var ko=f.konten&&f.konten[t.k];if(ko&&ko.bereich==="geschaeft")return;
      var c=F.category(t,R);if(F.isNeutral(c,R))return;s+=-t.b;ms[ym]=1;});
    var nm=Object.keys(ms).length;return nm>=3?{wert:s/nm,monate:nm}:null;}catch(e){return null;}}

var API={ARTEN:ARTEN,blank:blank,norm:norm,merge:merge,positionen:positionen,setze:setze,loeschen:loeschen,kursEur:kursEur,edelmetalle:edelmetalle,auswerten:auswerten,ausgaben:ausgaben,zahl:n};
if(typeof module!=="undefined"&&module.exports)module.exports=API;else root.VERM=API;
})(typeof window!=="undefined"?window:this);
