/* Daten des Bereichs Finanzen: leerer Stand, Prüfung, Zusammenführen zweier Geräte, Kachel-Text.
   Gemeinsam genutzt von Finanzen und Verträge (dort werden regelmäßige Zahlungen bestätigt und bewertet). Braucht cockpit.js, logic.js, analyse.js. */
window.FINDAT=(function(){
"use strict";
var C=window.Cockpit,F=window.FIN,FANA=window.FANA,thisYear=new Date().getFullYear();
function blank(){return {konten:{},rules:null,pmap:{},tmap:{},tx:[],deleted:[],imports:[]};}
function norm(d){d=d&&typeof d==="object"?d:blank();if(!d.konten)d.konten={};if(!Array.isArray(d.tx))d.tx=[];if(!Array.isArray(d.deleted))d.deleted=[];if(!Array.isArray(d.imports))d.imports=[];if(!Array.isArray(d.rules))d.rules=null;if(!d.pmap||typeof d.pmap!=="object")d.pmap={};if(!d.tmap||typeof d.tmap!=="object")d.tmap={};if(!d.zmap||typeof d.zmap!=="object"||Array.isArray(d.zmap))d.zmap={};if(!d.pruef||typeof d.pruef!=="object"||Array.isArray(d.pruef))d.pruef={};if(!d.abo||typeof d.abo!=="object"||Array.isArray(d.abo))d.abo={};if(!d.reisen||typeof d.reisen!=="object"||Array.isArray(d.reisen))d.reisen={};return d;}
/* Die Regel-Liste wird beim Abgleich als Ganzes vom neueren Stand übernommen. Hat ein Gerät mit älterer Liste gespeichert,
   fehlt dort eine neue Kategorie, obwohl Zuordnungen (Zweck/Empfänger/Buchungsart/von Hand) auf sie zeigen.
   Solche Kategorien werden ohne Stichwörter am Ende ergänzt. Gibt true zurück, wenn etwas ergänzt wurde. */
function regelnErgaenzen(d){if(!d||!Array.isArray(d.rules))return false;var da={},neu=[];d.rules.forEach(function(r){if(r&&r.name)da[r.name]=1;});da[F.UNKAT]=1;
  var add=function(c){if(typeof c==="string"&&c&&!da[c]){da[c]=1;neu.push(c);}};
  Object.keys(d.zmap||{}).forEach(function(k){var x=d.zmap[k];if(x&&!x.del)add(x.c);});
  [d.pmap,d.tmap].forEach(function(m){Object.keys(m||{}).forEach(function(k){add(m[k]);});});
  (d.tx||[]).forEach(function(t){add(t.cat);});
  neu.forEach(function(c){d.rules.push({name:c,words:[]});});return neu.length>0;}
function clone(x){return JSON.parse(JSON.stringify(x));}

function byT(a,b){a=a||{};b=b||{};var o={};Object.keys(Object.assign({},a,b)).forEach(function(k){var x=a[k],y=b[k];o[k]=!x?y:!y?x:((x.t||0)>=(y.t||0)?x:y);});return o;}
/* Zwei Stände vereinen: Buchungen beider Geräte, gelöschte bleiben gelöscht */
function merge(l,r,lU,rU){
  l=norm(clone(l));r=norm(clone(r));var newer=lU>=rU?l:r,del={},by={},order=[];
  l.deleted.concat(r.deleted).forEach(function(id){del[id]=1;});
  r.tx.concat(l.tx).forEach(function(t){if(del[t.id])return;if(!by[t.id]){order.push(t.id);by[t.id]=t;return;}
    var a=by[t.id],o=Object.assign({},a);
    if((t.ct||0)>=(a.ct||0)){if(t.cat)o.cat=t.cat;else delete o.cat;if(t.ct)o.ct=t.ct;if(t.cg)o.cg=1;else delete o.cg;if(t.cr)o.cr=t.cr;else delete o.cr;}
    if((t.nt||0)>=(a.nt||0)){if(t.note)o.note=t.note;else delete o.note;if(t.nt)o.nt=t.nt;}
    /* Fahrzeug und Kostenart (auto/kosten.js) */
    if((t.fzt||0)>=(a.fzt||0)){["fz","fa","fzt"].forEach(function(k){if(t[k])o[k]=t[k];else delete o[k];});}
    by[t.id]=o;});
  var imp={};r.imports.concat(l.imports).forEach(function(i){imp[i.ts+"|"+i.file]=i;});
  var out={konten:Object.assign({},lU>=rU?r.konten:l.konten,newer.konten),rules:newer.rules,pmap:Object.assign({},lU>=rU?r.pmap:l.pmap,newer.pmap),tmap:Object.assign({},lU>=rU?r.tmap:l.tmap,newer.tmap),zmap:byT(l.zmap,r.zmap),
    eur:newer.eur||(lU>=rU?r.eur:l.eur),tx:order.map(function(id){return by[id];}),deleted:Object.keys(del),fix:byT(l.fix,r.fix),fixMan:byT(l.fixMan,r.fixMan),pruef:byT(l.pruef,r.pruef),abo:byT(l.abo,r.abo),reisen:byT(l.reisen,r.reisen),fzmap:byT(l.fzmap,r.fzmap),kontoEingang:((l.kontoEingang||{}).ts||0)>=((r.kontoEingang||{}).ts||0)?l.kontoEingang:r.kontoEingang,imports:Object.keys(imp).map(function(k){return imp[k];}).sort(function(a,b){return a.ts-b.ts;}).slice(-50)};
  regelnErgaenzen(out);out._summary=summaryFor(out);return out;
}
/* Für Übersicht, Monate und Startseite: erkannte Umbuchungs-Paare zählen weder als Ausgabe noch als Einnahme */
function ohneUmb(d){var I=FANA.intern(d);return d.tx.filter(function(t){return !(I[t.id]&&!FANA.vonHand(t));});}
function summaryFor(d){
  if(!d.tx.length)return {k:"—",s:"Noch keine Buchungen"};
  F.setPartnerMap(d.pmap,d.tmap,d.zmap);var R=d.rules||F.DEFAULT_RULES,y=thisYear,has=d.tx.some(function(t){return t.d.slice(0,4)===String(y);});
  if(!has)y=+d.tx.reduce(function(m,t){return t.d>m?t.d:m;},"0000").slice(0,4);
  var r=F.report(ohneUmb(d),R,{year:y}),s=F.sum(r.ein)+F.sum(r.aus),mi=new Date().getMonth();
  var unk=d.tx.filter(function(t){return F.category(t,R)===F.UNKAT;}).length;
  return {k:(s>=0?"+":"−")+C.eurRaw(Math.abs(s),0),s:"Saldo "+y+(y===thisYear?" · Ausgaben "+F.MON[mi]+" "+C.eurRaw(Math.abs(r.aus[mi]),0):"")+(unk?" · "+unk+" offen":"")};
}
return {blank:blank,norm:norm,merge:merge,regelnErgaenzen:regelnErgaenzen,ohneUmb:ohneUmb,summary:summaryFor};
})();
