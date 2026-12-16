/* ===== 🩺 Arztrechnungen zum Einreichen (Beihilfe / private Krankenversicherung) =====
   Liste aus dem Dokumentenverzeichnis: alle Belege der gewählten Archiv-Kategorie (Vorschlag: die erste
   Privat-Kategorie mit „arzt“ im Namen). Dazu Status je Rechnung, Frist-Hinweise und die Gesamtdatei
   (Deckblatt mit Aufstellung + alle Rechnungen in einer PDF, nur am PC mit verbundenem Ablage-Ordner).
   Bewusst ohne persönliche Daten (öffentlicher Code): Kategorie, Person und Beträge kommen aus den Daten.

   Datenbereich beihilfe:
     einst   {kat, monate (Antragsfrist ab Rechnungsdatum), vorlauf (Tage Vorwarnung), altOk, t}
     status  {dokId:{s: offen|eingereicht|erstattet|nein, am?: JJJJ-MM-TT, p?: paketId, t}}
     pakete  {pid:{t, am, docs:[dokId], n, summe, datei}}   – erzeugte Gesamtdateien
     korr    {dokId:{f:{absender?,betreff?,datum?,betrag?}, zurueck?, archiv, t, ue?, fx?}}
             Korrekturen: gelten sofort in Liste, Frist und Gesamtdatei; am PC schreibt das Ablage-Skript sie
             ins Verzeichnis (Befehl „korrigieren“, ue = t der übernommenen Fassung, fx = Fehlermeldung) */
var BHI=(function(){
"use strict";
var PDFLIB="https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js";
var DAY=864e5;
var STATUS={
  offen:{ic:"○",n:"offen"},
  eingereicht:{ic:"📤",n:"eingereicht"},
  erstattet:{ic:"✓",n:"erstattet"},
  nein:{ic:"⊘",n:"nicht einreichen"}
};
/* Anträge, Bescheide, Mitteilungen o. Ä., die versehentlich in der Kategorie liegen, gehören nicht in die Liste */
var KEINE_RECHNUNG=/antrag|bescheid|mitteilung|versicherungsschein|bescheinigung/i;
var ORDNER="03_Einreichungen";

function obj(x){return x&&typeof x==="object"&&!Array.isArray(x)?x:{};}
function blank(){return {einst:{kat:"",monate:12,vorlauf:60,altOk:false,t:0},status:{},pakete:{},korr:{}};}
function norm(d){d=obj(d);var b=blank(),e=obj(d.einst);
  b.einst={kat:String(e.kat||""),monate:Math.max(1,Math.min(60,+e.monate||12)),vorlauf:Math.max(0,Math.min(365,e.vorlauf==null?60:+e.vorlauf||0)),altOk:!!e.altOk,t:+e.t||0};
  b.status=obj(d.status);b.pakete=obj(d.pakete);b.korr=obj(d.korr);return b;}
function byT(a,b){var o=Object.assign({},a);Object.keys(b).forEach(function(k){if(!o[k]||(+(b[k]||{}).t||0)>=(+(o[k]||{}).t||0))o[k]=b[k];});return o;}
function merge(l,r){l=norm(l);r=norm(r);
  return {einst:r.einst.t>l.einst.t?r.einst:l.einst,status:byT(l.status,r.status),pakete:byT(l.pakete,r.pakete),korr:byT(l.korr,r.korr)};}

/* ---------- Liste ---------- */
function kategorien(konfig){return ((obj(konfig).archiv||{}).Privat)||[];}
function kategorie(d,konfig){if(d.einst.kat)return d.einst.kat;return kategorien(konfig).filter(function(k){return /arzt/i.test(k);})[0]||"";}
function betrag(e){var v=e.betrag!=null?e.betrag:e.zahlbetrag;return v==null||isNaN(+v)?null:Math.abs(+v);}
/* Korrektur über den Eintrag legen (Kopie); _korr: eigene Korrektur aktiv, _offen: noch nicht im Verzeichnis */
function anwenden(d,e){var k=d.korr[e.id];if(!k)return e;var o=Object.assign({},e);
  if(!k.zurueck){Object.keys(obj(k.f)).forEach(function(f){if(KORR_FELDER.indexOf(f)>-1)o[f]=k.f[f];});o._korr=true;}
  if(!(+k.ue>=+k.t))o._offen=true;if(k.fx)o._fx=k.fx;return o;}
function rechnungen(d,idx,konfig){var k=kategorie(d,konfig);if(!k)return [];
  return (idx||[]).filter(function(e){return e&&e.id&&e.kategorie===k&&e.bereich!=="Geschaeftlich"&&!KEINE_RECHNUNG.test(e.art||"");})
    .map(function(e){return anwenden(d,e);})
    .sort(function(a,b){return String(b.datum||"").localeCompare(String(a.datum||""))||String(a.datei||"").localeCompare(String(b.datei||""));});}
function zustand(d,e){var s=d.status[e.id];return s&&STATUS[s.s]?s.s:"offen";}
function jahr(e){return e.datum?String(e.datum).slice(0,4):"";}
/* Person der Rechnungen (häufigstes Empfänger-Kürzel) → Name aus der Ablage-Konfiguration */
function person(liste,konfig){var n={},best="",m=0;liste.forEach(function(e){var k=String(e.empfaenger||"");if(!k)return;n[k]=(n[k]||0)+1;if(n[k]>m){m=n[k];best=k;}});
  var namen=obj(obj(konfig).empfaenger);return best?(namen[best]||best):"";}

/* ---------- Frist ---------- */
function iso(dt){return dt.getFullYear()+"-"+("0"+(dt.getMonth()+1)).slice(-2)+"-"+("0"+dt.getDate()).slice(-2);}
function heuteIso(jetzt){return iso(new Date(jetzt||Date.now()));}
/* Ende der Antragsfrist: gleicher Kalendertag N Monate später (gibt es den Tag nicht, der Monatsletzte) */
function fristEnde(e,d){var s=String(e.datum||"").slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return "";
  var y=+s.slice(0,4),m=+s.slice(5,7)-1+(d.einst.monate||12),t=+s.slice(8,10),y2=y+Math.floor(m/12),m2=((m%12)+12)%12;
  var letzter=new Date(y2,m2+1,0).getDate();return iso(new Date(y2,m2,Math.min(t,letzter)));}
function tageBis(isoZiel,jetzt){if(!isoZiel)return null;var a=new Date(heuteIso(jetzt)+"T12:00:00"),b=new Date(isoZiel+"T12:00:00");return Math.round((b-a)/DAY);}
/* offene Rechnungen mit Fristende, die dringendste zuerst */
function fristen(d,liste,jetzt){return liste.filter(function(e){return zustand(d,e)==="offen";}).map(function(e){var f=fristEnde(e,d);return {e:e,ende:f,rest:tageBis(f,jetzt)};})
  .sort(function(a,b){return (a.rest==null?1e9:a.rest)-(b.rest==null?1e9:b.rest);});}
function stufe(rest,d){if(rest==null)return "";if(rest<0)return "vorbei";if(rest<=14)return "rot";if(rest<=d.einst.vorlauf)return "gelb";return "";}

/* ---------- Zahlen ---------- */
function summe(liste){return Math.round(liste.reduce(function(s,e){return s+(betrag(e)||0);},0)*100)/100;}
function jahre(liste){var o={};liste.forEach(function(e){var j=jahr(e)||"ohne Datum";o[j]=o[j]||[];o[j].push(e);});return o;}
function offene(d,liste){return liste.filter(function(e){return zustand(d,e)==="offen";});}
/* Rechnungen aus Vorjahren, die noch nie einen Status bekommen haben (für die einmalige Frage „schon eingereicht?“) */
function altbestand(d,liste,jetzt){var j=new Date(jetzt||Date.now()).getFullYear();
  return liste.filter(function(e){return !d.status[e.id]&&jahr(e)&&+jahr(e)<j;});}

/* ---------- Ändern ---------- */
function setzen(d,ids,s,opt,jetzt){if(!STATUS[s])return 0;opt=opt||{};var t=jetzt||Date.now(),n=0;
  (ids||[]).forEach(function(id){if(!id)return;var x={s:s,t:t};if(s!=="offen"){x.am=opt.am||heuteIso(t);if(opt.p)x.p=opt.p;if(opt.alt)x.alt=1;}d.status[id]=x;n++;});return n;}
function einst(d,neu,jetzt){d.einst=Object.assign({},d.einst,neu,{t:jetzt||Date.now()});return d.einst;}
function paket(d,liste,datei,jetzt){var t=jetzt||Date.now(),id="p"+t.toString(36);
  d.pakete[id]={t:t,am:heuteIso(t),docs:liste.map(function(e){return e.id;}),n:liste.length,summe:summe(liste),datei:datei||""};return id;}

/* ---------- Korrekturen ---------- */
var KORR_FELDER=["absender","betreff","datum","betrag"];
function zahl(v){if(v==null||String(v).trim()==="")return null;var t=String(v).trim().replace(/\s|€/g,"");
  if(/,\d{1,2}$/.test(t))t=t.replace(/\./g,"").replace(",",".");else if(/^\d{1,3}(\.\d{3})+$/.test(t))t=t.replace(/\./g,"");
  var n=+t;return isFinite(n)?Math.round(n*100)/100:NaN;}
function gleich(a,b){return String(a==null?"":a).replace(/_/g," ").trim()===String(b==null?"":b).replace(/_/g," ").trim();}
/* neu: {absender, betreff, datum, betrag (Text oder Zahl)}; orig: Eintrag aus dem Verzeichnis. Liefert Fehlertext oder "" */
function korrigieren(d,orig,neu,jetzt){var f={},v;neu=obj(neu);
  ["absender","betreff"].forEach(function(k){if(k in neu){v=String(neu[k]||"").replace(/\s+/g," ").trim().slice(0,120);if(!gleich(v,orig[k]))f[k]=v;}});
  if(("absender" in f&&!f.absender))return "Rechnungssteller darf nicht leer sein";
  if("datum" in neu){v=String(neu.datum||"").trim();var dt=new Date(v+"T12:00:00");if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(dt)||iso(dt)!==v)return "Bitte ein gültiges Datum eingeben";if(v!==String(orig.datum||""))f.datum=v;}
  if("betrag" in neu){v=zahl(neu.betrag);if(v!==null&&(isNaN(v)||v<0||v>=1e6))return "Bitte einen gültigen Betrag eingeben (z. B. 45,50)";
    var alt=orig.betrag!=null?orig.betrag:orig.zahlbetrag;if(!(v===null&&alt==null)&&v!==(alt==null?null:Math.round(Math.abs(+alt)*100)/100))f.betrag=v;}
  var t=jetzt||Date.now();
  /* nichts mehr abweichend vom Verzeichnis: eine noch nicht übertragene Korrektur ist damit hinfällig (kein Zurücksetzen auslösen) */
  if(!Object.keys(f).length){if(d.korr[orig.id])d.korr[orig.id]={f:{},archiv:orig.archiv,t:t,ue:t};return "";}
  d.korr[orig.id]={f:f,archiv:orig.archiv,t:t};return "";}
function zuruecksetzen(d,orig,jetzt){d.korr[orig.id]={zurueck:true,archiv:orig.archiv,t:jetzt||Date.now()};}
function korrOffen(d){return Object.keys(d.korr).filter(function(id){var k=d.korr[id];return k&&!(+k.ue>=+k.t);});}
/* Inhalt für _cockpit/korrektur.json */
function korrAuftrag(d,id){return {id:id,erstellt:new Date().toISOString(),korrekturen:korrOffen(d).map(function(did){var k=d.korr[did];
  return k.zurueck?{id:did,archiv:k.archiv,t:k.t,zuruecksetzen:true}:{id:did,archiv:k.archiv,t:k.t,felder:k.f};})};}
/* Rückmeldung des Skripts eintragen; gilt nur für die Fassung, die übertragen wurde */
function korrErgebnis(d,liste){var ok=0,fehl=0;(liste||[]).forEach(function(r){var k=d.korr[r.id];if(!k||+k.t!==+r.t)return;
  if(r.ok){k.ue=k.t;delete k.fx;ok++;}else{k.fx=String(r.meldung||"nicht übernommen").slice(0,120);fehl++;}});return {ok:ok,fehl:fehl};}

/* ---------- Startseite: „Heute & demnächst“ ---------- */
function eur(v){return (Math.round(v*100)/100).toLocaleString("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2})+" €";}
function de(s){if(!s)return "–";var p=String(s).slice(0,10).split("-");return p[2]+"."+p[1]+"."+p[0];}
function hinweise(d,idx,konfig,jetzt){d=norm(d);var l=rechnungen(d,idx,konfig);if(!l.length)return [];
  var f=fristen(d,l,jetzt).filter(function(x){return x.rest!=null;});if(!f.length)return [];
  var erst=f[0],st=stufe(erst.rest,d);if(!st)return [];
  var bald=f.filter(function(x){return x.rest<=d.einst.vorlauf;}),offen=offene(d,l);
  var txt=erst.rest<0?"Arztrechnungen: Antragsfrist überschritten":"Arztrechnungen einreichen – Frist endet "+(erst.rest===0?"heute":erst.rest===1?"morgen":"am "+de(erst.ende));
  var sub=bald.length+" Rechnung"+(bald.length===1?"":"en")+" "+(erst.rest<0?"betroffen":"bis dahin")+" · offen insgesamt "+offen.length+" ("+eur(summe(offen))+")";
  return [{ic:"🩺",txt:txt,sub:sub,prio:st==="gelb"?8:9.6,rot:st!=="gelb"}];}

/* ---------- Gesamtdatei ---------- */
var laden=null;
function lib(){if(typeof window!=="undefined"&&window.PDFLib)return Promise.resolve(window.PDFLib);if(laden)return laden;
  laden=new Promise(function(ok,fail){var s=document.createElement("script");s.src=PDFLIB;
    s.onload=function(){window.PDFLib?ok(window.PDFLib):fail(new Error("PDF-Werkzeug nicht verfügbar"));};
    s.onerror=function(){laden=null;fail(new Error("PDF-Werkzeug konnte nicht geladen werden (offline?)"));};
    document.head.appendChild(s);});
  return laden;}
/* Standardschriften kennen nur WinAnsi – alles andere wird ersetzt statt abzubrechen */
function ansi(s){return String(s==null?"":s).replace(/_/g," ").replace(/[–—]/g,"-").replace(/[^\x20-\x7e\xa0-\xff€„“”‚‘’…•]/g,"?");}
function kuerzen(t,font,size,max){t=ansi(t);if(font.widthOfTextAtSize(t,size)<=max)return t;
  while(t.length>1&&font.widthOfTextAtSize(t+"…",size)>max)t=t.slice(0,-1);return t+"…";}
function absender(e){var a=String(e.absender||"").replace(/_/g," ").trim(),b=String(e.betreff||"").replace(/_/g," ").trim();return a&&b?a+" – "+b:(a||b||e.datei||"Beleg");}
/* Deckblatt(e) mit Aufstellung; liefert die Anzahl Seiten */
function deckblatt(L,pdf,font,fett,info,liste){var W=595.28,H=841.89,X=50,R=W-50,y,seite,n=0,grau=L.rgb(0.35,0.35,0.35);
  function neu(){seite=pdf.insertPage(n,[W,H]);n++;y=H-60;
    if(n===1){seite.drawText(ansi(info.titel),{x:X,y:y,size:16,font:fett});y-=22;
      if(info.person){seite.drawText(ansi(info.person),{x:X,y:y,size:11,font:font});y-=16;}
      seite.drawText(ansi("Erstellt am "+info.erstellt+" · "+liste.length+" Beleg"+(liste.length===1?"":"e")+" · Summe "+eur(summe(liste))),{x:X,y:y,size:10,font:font,color:grau});y-=28;}
    else{seite.drawText(ansi(info.titel+" (Fortsetzung)"),{x:X,y:y,size:11,font:fett});y-=24;}
    [["Nr.",X],["Datum",X+30],["Rechnungssteller / Betreff",X+100]].forEach(function(c){seite.drawText(c[0],{x:c[1],y:y,size:9,font:fett});});
    seite.drawText("Betrag",{x:R-fett.widthOfTextAtSize("Betrag",9),y:y,size:9,font:fett});y-=6;
    seite.drawLine({start:{x:X,y:y},end:{x:R,y:y},thickness:0.6,color:grau});y-=14;}
  neu();
  liste.forEach(function(e,i){if(y<70)neu();var b=betrag(e),bt=b==null?"–":eur(b);
    seite.drawText(String(i+1),{x:X,y:y,size:9,font:font});
    seite.drawText(de(e.datum),{x:X+30,y:y,size:9,font:font});
    seite.drawText(kuerzen(absender(e),font,9,R-X-100-80),{x:X+100,y:y,size:9,font:font});
    seite.drawText(ansi(bt),{x:R-font.widthOfTextAtSize(ansi(bt),9),y:y,size:9,font:font});y-=15;});
  if(y<80)neu();y-=2;seite.drawLine({start:{x:X,y:y+10},end:{x:R,y:y+10},thickness:0.6,color:grau});
  var s=ansi("Summe "+eur(summe(liste)));seite.drawText(s,{x:R-fett.widthOfTextAtSize(s,10),y:y-4,size:10,font:fett});
  seite.drawText(ansi("Die Belege folgen in dieser Reihenfolge."),{x:X,y:y-4,size:9,font:font,color:grau});
  return n;}
/* liste: Index-Einträge (mit .archiv); lese(pfad) → Promise<ArrayBuffer>. Ergebnis: {bytes, ok:[e], fehler:[{e,msg}], seiten} */
function gesamtdatei(liste,lese,info){return lib().then(async function(L){
  var quellen=[],fehler=[];
  var sortiert=liste.slice().sort(function(a,b){return String(a.datum||"").localeCompare(String(b.datum||""));});
  for(var i=0;i<sortiert.length;i++){var e=sortiert[i];
    try{var buf=await lese(e.archiv);quellen.push({e:e,doc:await L.PDFDocument.load(buf,{ignoreEncryption:true})});}
    catch(x){fehler.push({e:e,msg:(x&&x.message)||String(x)});}}
  if(!quellen.length)throw new Error("Keine der ausgewählten Rechnungen ließ sich lesen.");
  var pdf=await L.PDFDocument.create(),font=await pdf.embedFont(L.StandardFonts.Helvetica),fett=await pdf.embedFont(L.StandardFonts.HelveticaBold);
  pdf.setTitle(ansi(info.titel+(info.person?" – "+info.person:"")));pdf.setProducer("Cockpit");pdf.setCreator("Cockpit");
  for(var j=0;j<quellen.length;j++){var q=quellen[j];
    try{var pages=await pdf.copyPages(q.doc,q.doc.getPageIndices());pages.forEach(function(p){pdf.addPage(p);});q.ok=true;}
    catch(x){fehler.push({e:q.e,msg:(x&&x.message)||String(x)});}}
  var ok=quellen.filter(function(q){return q.ok;}).map(function(q){return q.e;});
  if(!ok.length)throw new Error("Keine der ausgewählten Rechnungen ließ sich übernehmen.");
  deckblatt(L,pdf,font,fett,info,ok);
  var bytes=await pdf.save();
  return {bytes:bytes,ok:ok,fehler:fehler,seiten:pdf.getPageCount()};});}
function dateiName(kat,jetzt){return heuteIso(jetzt).replace(/-/g,"")+"_"+String(kat||"Arztrechnungen").replace(/[^A-Za-z0-9_-]/g,"")+"_Einreichung.pdf";}
function zielOrdner(jetzt){return [ORDNER,String(new Date(jetzt||Date.now()).getFullYear())];}

return {STATUS:STATUS,ORDNER:ORDNER,blank:blank,norm:norm,merge:merge,kategorien:kategorien,kategorie:kategorie,betrag:betrag,rechnungen:rechnungen,
  zustand:zustand,jahr:jahr,person:person,fristEnde:fristEnde,tageBis:tageBis,fristen:fristen,stufe:stufe,summe:summe,jahre:jahre,offene:offene,
  altbestand:altbestand,setzen:setzen,anwenden:anwenden,zahl:zahl,korrigieren:korrigieren,zuruecksetzen:zuruecksetzen,korrOffen:korrOffen,
  korrAuftrag:korrAuftrag,korrErgebnis:korrErgebnis,einst:einst,paket:paket,hinweise:hinweise,eur:eur,de:de,heuteIso:heuteIso,ansi:ansi,absender:absender,
  gesamtdatei:gesamtdatei,dateiName:dateiName,zielOrdner:zielOrdner};
})();
