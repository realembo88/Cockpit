/* Leitplanken – Rechenkern (ohne Oberfläche). Prüft das Haushaltsvermögen gegen das eigene Anlage-Regelwerk.
   Die Regel-Werte (Zielquote, Krypto, Satellit, Reserve) liegen im privaten Datenbereich "leitplanken", nicht im Code.
   Kontext (Trendfilter-Bestände, Edelmetalle, Finanzen) wird nur aus dem lokalen Speicher gelesen – keine Netzabfrage. */
(function(root){
"use strict";
var STICHTAG="2026-11-28"; /* Beginn des Regelwerks: ab hier zählen Edelmetall-Zukäufe als Regelverstoß */
var STD={risiko:60,risikoZiel:70,band:20,krypto:5,kryptoBand:1,satProz:10,satMin:2500,reserveFaktor:5,horizont:24};

function blank(){return {regel:Object.assign({},STD),werte:{},ausgaben:[],checks:{},status:{}};}
function norm(d){d=d&&typeof d==="object"?d:blank();d.regel=Object.assign({},STD,d.regel||{});
  if(!d.werte||typeof d.werte!=="object")d.werte={};if(!Array.isArray(d.ausgaben))d.ausgaben=[];
  if(!d.checks||typeof d.checks!=="object")d.checks={};if(!d.status||typeof d.status!=="object")d.status={};
  if(!Array.isArray(d.aktien))d.aktien=[];return d;}
/* Zusammenführen zweier Geräte: neuere Version gewinnt, geplante Ausgaben werden vereinigt (gelöschte bleiben gelöscht) */
function merge(l,r,lU,rU){var a=norm(JSON.parse(JSON.stringify(lU>=rU?l:r))),b=norm(lU>=rU?r:l),ids={},weg={};
  (a.geloescht||[]).concat(b.geloescht||[]).forEach(function(id){weg[id]=1;});a.geloescht=Object.keys(weg);
  a.ausgaben=a.ausgaben.filter(function(x){return !weg[x.id];});a.ausgaben.forEach(function(x){ids[x.id]=1;});
  b.ausgaben.forEach(function(x){if(!ids[x.id]&&!weg[x.id])a.ausgaben.push(x);});
  var ai={};a.aktien=a.aktien.filter(function(x){return !weg[x.id];});a.aktien.forEach(function(x){ai[x.id]=1;});
  b.aktien.forEach(function(x){if(!ai[x.id]&&!weg[x.id])a.aktien.push(x);});
  Object.keys(b.checks).forEach(function(y){if(!a.checks[y])a.checks[y]=b.checks[y];});return a;}

function n(v){v=+v;return isFinite(v)?v:0;}
function heute(){var d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function monate(von,bis){var a=new Date(von+"T12:00:00"),b=new Date(bis+"T12:00:00");return (b-a)/(30.44*864e5);}

/* ---------- Kontext aus anderen Bereichen (nur lokal gespeicherte Stände) ---------- */
function lsJ(k){try{return JSON.parse(localStorage.getItem(k));}catch(e){return null;}}
function kontext(C){var tr=C.getLocal("trend",null)||{},tj=lsJ("cockpit:trend:json"),werte=tj&&tj.trend&&tj.trend.werte||{};
  /* Trendfilter: Bestände × aktueller Kurs, getrennt nach Rolle (Kern / Satellit); Bitcoin wird nicht über Stück gezählt */
  var kern=0,sat=0,pos=[],fehlt=[];
  Object.keys(tr.bestand||{}).forEach(function(id){var b=tr.bestand[id],w=werte[id];if(!b||!(+b.anteile>0))return;
    if(!w||!(w.price>0)){fehlt.push(id);return;}var rolle=w.rolle||"satellit",v=b.anteile*w.price;
    if(id==="BTC-EUR")return;pos.push({id:id,name:w.name||id,rolle:rolle,wert:v});if(rolle==="kern")kern+=v;else sat+=v;});
  /* Edelmetalle: Gramm × Kurs; Zukäufe seit dem Stichtag. Kurs = der jüngste aus drei Quellen:
     Kurs-Speicher des Bereichs Edelmetalle, eigener Abruf der Leitplanken, letzter Tages-Schnappschuss im (synchronisierten) Verlauf. */
  var em=C.getLocal("edelmetall",null),ev=null,zukauf=[],edel=null;
  if(em&&em.positions){var T=31.1034768,pr=edelKurs(em),met=[];
    Object.keys(em.positions).forEach(function(m){var g=0,kauf=0;(em.positions[m]||[]).forEach(function(p){
      if(p.datum&&p.datum>STICHTAG&&+p.einkauf>0)zukauf.push({metall:m,datum:p.datum,titel:p.titel});g+=+p.gramm||0;kauf+=+p.einkauf||0;});
      if(!(g>0))return;var kurs=pr&&pr.usd&&pr.usd[m]&&pr.fx?pr.usd[m]*pr.fx:null;
      met.push({id:m,name:METALLNAME[m]||m,gramm:g,kauf:kauf,kursOz:kurs,wert:kurs!=null?g/T*kurs:null});});
    if(met.length){var fehlt=met.some(function(x){return x.wert==null;});
      ev=fehlt?null:met.reduce(function(s,x){return s+x.wert;},0);
      edel={metalle:met,wert:ev,kauf:met.reduce(function(s,x){return s+x.kauf;},0),ts:pr?pr.ts:null,quelle:pr?pr.quelle:null};}}
  /* Bitcoin: Menge aus dem Trendfilter (Bestand „BTC-EUR“) × Kurs. Kurs aus dem Trendfilter-Speicher oder – wenn jünger –
     aus dem eigenen Abruf der Leitplanken (cockpit:leitplanken:btc). */
  var btc=null,bb=(tr.bestand||{})["BTC-EUR"];
  if(bb&&+bb.anteile>0){var bw=werte["BTC-EUR"],kurs=bw&&+bw.price>0?+bw.price:null,ts=kurs?(tj.trend.ts||tj.ts||null):null,fr=lsJ("cockpit:leitplanken:btc");
    if(fr&&+fr.price>0&&(!kurs||(+fr.ts||0)>(+ts||0))){kurs=+fr.price;ts=+fr.ts||null;}
    btc={menge:+bb.anteile,einstand:+bb.einstand||0,kurs:kurs,ts:ts,wert:kurs?+bb.anteile*kurs:null};}
  return {kernEtf:kern,satEtf:sat,pos:pos,fehlt:fehlt,edel:ev,edelInfo:edel,kurse:lsJ("cockpit:leitplanken:kurse"),edelZukauf:zukauf,btc:btc,ausgabenVorschlag:ausgabenVorschlag(C)};}

var METALLNAME={gold:"Gold",silver:"Silber",platinum:"Platin",palladium:"Palladium"};
function edelKurs(em){var l=[],a=lsJ("cockpit:edelmetall:prices"),b=lsJ("cockpit:leitplanken:edel");
  if(a&&a.usd&&a.fx)l.push({usd:a.usd,fx:a.fx,ts:+a.ts||0,quelle:"Edelmetalle"});
  if(b&&b.usd&&b.fx)l.push({usd:b.usd,fx:b.fx,ts:+b.ts||0,quelle:"Abruf"});
  var hs=Object.keys(em.history||{}).sort();for(var i=hs.length-1;i>=0;i--){var h=em.history[hs[i]];if(h&&h.usd&&h.fx){l.push({usd:h.usd,fx:h.fx,ts:Date.parse(hs[i]+"T12:00:00"),quelle:"Verlauf"});break;}}
  l.sort(function(x,y){return y.ts-x.ts;});return l[0]||null;}
/* Gesamtvermögen über die Töpfe (nur was im Regelwerk erfasst ist) */
function vermoegen(d,r){var w=norm(d).werte,t=[["A","Cash-Reserve",n(w.reserve)],["C1","Kern, Risikoteil",r.risiko-r.krypto.wert],["C2","Kern, Krypto",r.krypto.wert],["C3","Kern, risikoarm",n(w.risikoarm)],["D","Satellit",r.sat],["E","Edelmetalle",r.edel]];
  var sum=0,fehlt=[];t.forEach(function(x){if(x[2]==null)fehlt.push(x[1]);else sum+=x[2];});
  return {summe:sum,fehlt:fehlt,teile:t.filter(function(x){return x[2]!=null&&x[2]>0;}).map(function(x){return {k:x[0],name:x[1],wert:x[2],anteil:sum>0?x[2]/sum*100:0};})};}
/* Einzelaktien (Satellit): Stück × Kurs aus kurse.json (GitHub-Aufgabe, Fremdwährung über die Euro-Kurse in "fx"),
   sonst ein von Hand eingetragener Kurs in Euro. GBp = Pence. */
function aktienKursEur(q,fx){if(!q||!(+q.price>0))return null;var p=+q.price,c=q.cur||"USD";
  if(c==="GBp"||c==="GBX"){p=p/100;c="GBP";}if(c==="EUR")return p;var r=fx&&+fx[c];return r>0?p/r:null;}
function aktien(d,k){var kj=k&&k.kurse,j=kj&&kj.j,fx=j&&j.fx,l=[],wert=0,kauf=0,fehlt=[];
  (norm(d).aktien||[]).forEach(function(a){if(!a||a.del)return;var q=a.sym&&j?j[a.sym]:null,eur=aktienKursEur(q,fx),hand=false,ts=null;
    if(eur!=null)ts=(q.t?q.t*1000:q.abruf)||null;else if(+a.kurs>0){eur=+a.kurs;hand=true;ts=a.kursT||null;}
    var w=eur!=null?n(a.stueck)*eur:null;if(w==null)fehlt.push(a.name||a.wkn||"Aktie");else wert+=w;kauf+=n(a.einkauf);
    l.push({id:a.id,name:a.name,wkn:a.wkn,sym:a.sym,stueck:n(a.stueck),einkauf:n(a.einkauf),kurs:eur,kursOrig:q?+q.price:null,cur:q?q.cur:null,hand:hand,ts:ts,wert:w});});
  return {liste:l,wert:wert,kauf:kauf,fehlt:fehlt,abruf:kj?kj.ts:null};}
/* Krypto im Kern: aus der Bitcoin-Menge berechnet, sonst der von Hand eingetragene Euro-Wert */
function krypto(w,k){var b=k&&k.btc;if(b&&b.wert!=null)return {auto:true,wert:b.wert,btc:b};return {auto:false,wert:n(w.krypto),btc:b||null};}

/* Durchschnittliche private Ausgaben der letzten 12 vollen Monate aus Finanzen (ohne Umbuchungen/neutrale Kategorien) */
function ausgabenVorschlag(C){var f=C.getLocal("finanzen",null),F=root.FIN;if(!f||!Array.isArray(f.tx)||!f.tx.length||!F)return null;
  try{var R=f.rules||F.DEFAULT_RULES;F.setPartnerMap(f.pmap,f.tmap,f.zmap);var d=new Date(),bis=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"),
      vd=new Date(d.getFullYear(),d.getMonth()-12,1),von=vd.getFullYear()+"-"+String(vd.getMonth()+1).padStart(2,"0"),s=0,ms={};
    f.tx.forEach(function(t){var ym=t.d.slice(0,7);if(ym<von||ym>=bis||t.b>=0)return;var ko=f.konten&&f.konten[t.k];if(ko&&ko.bereich==="geschaeft")return;
      var c=F.category(t,R);if(F.isNeutral(c,R))return;s+=-t.b;ms[ym]=1;});
    var nm=Object.keys(ms).length;return nm>=3?{wert:s/nm,monate:nm}:null;}catch(e){return null;}}

/* Monatsausgaben: standardmäßig automatisch aus Finanzen; von Hand nur, wenn „automatisch“ ausgeschaltet ist */
function monatsausgaben(w,k){var auto=w.ausgabenAuto!==false,vs=k&&k.ausgabenVorschlag;
  if(auto)return {auto:true,wert:vs?vs.wert:0,monate:vs?vs.monate:0};return {auto:false,wert:n(w.monatsausgaben),monate:0};}

/* ---------- Auswertung gegen das Regelwerk ---------- */
function stufe(farbe,titel,info,tun,wert){return {f:farbe,titel:titel,info:info,tun:tun||"",wert:wert};}
function auswerten(d,k,t){d=norm(d);t=t||heute();var g=d.regel,w=d.werte,out=[];
  var kr=krypto(w,k),ak=aktien(d,k),risiko=k.kernEtf+n(w.kernSonst)+kr.wert,kern=risiko+n(w.risikoarm),sat=k.satEtf+n(w.satCash)+ak.wert,wp=kern+sat;
  /* 1 Cash-Reserve */
  var geplant=0,b2=[];d.ausgaben.forEach(function(x){if(!x.datum||x.datum<t)return;var m=monate(t,x.datum);if(m<=g.horizont)geplant+=n(x.betrag);else b2.push({x:x,m:m});});
  var ma=monatsausgaben(w,k),soll=g.reserveFaktor*ma.wert+geplant,ist=n(w.reserve);
  if(!(ma.wert>0))out.push(stufe("gelb","Cash-Reserve",ma.auto?"Monatsausgaben: noch keine Finanzdaten (mind. 3 Monate Kontoauszüge)":"Monatsausgaben noch nicht eingetragen",
    ma.auto?"In 💶 Finanzen Kontoauszüge importieren oder unter ✏️ Bestand von Hand eintragen.":"Unter ✏️ Bestand eintragen oder auf „automatisch aus Finanzen“ stellen."));
  else{var q=soll>0?ist/soll*100:100;out.push(stufe(q>=100?"gruen":q>=75?"gelb":"rot","Cash-Reserve",Math.round(q)+" % vom Soll",
    q>=100?"":"Sparrate zuerst hierher lenken, bis die Reserve voll ist.",{ist:ist,soll:soll,geplant:geplant,ma:ma}));}
  /* 2 Risikoteil im Kerndepot */
  if(!(kern>0))out.push(stufe("gelb","Kerndepot-Aufteilung","Noch keine Werte für das Kerndepot","Unter ✏️ Bestand das Tagesgeld/den Anleihen-ETF des Kerns eintragen und im Trendfilter den Bestand des Kern-ETFs."));
  else{var rq=risiko/kern*100,lo=g.risiko*(1-g.band/100),hi=g.risiko*(1+g.band/100),f=rq<lo||rq>hi?"rot":(rq<lo+2||rq>hi-2)?"gelb":"gruen";
    out.push(stufe(f,"Kerndepot-Aufteilung",Math.round(rq)+" % Risiko (Ziel "+g.risiko+" %, Band "+Math.round(lo)+"–"+Math.round(hi)+" %)",
      f==="gruen"?"":rq>g.risiko?"Neue Sparraten in den risikoarmen Teil lenken."+(f==="rot"?" Kommen Sparraten nicht binnen 24–36 Monaten zurück: umschichten.":""):"Neue Sparraten in den Kern-ETF lenken."+(f==="rot"?" Kommen Sparraten nicht binnen 24–36 Monaten zurück: umschichten.":""),{q:rq}));}
  /* 3 Krypto */
  if(kern>0){var kq=kr.wert/kern*100,kb=g.kryptoBand;
    if(!(kr.wert>0))out.push(stufe("gelb","Krypto-Anteil","Noch nicht aufgebaut (Ziel "+g.krypto+" %)","Über die Sparrate schrittweise aufbauen."));
    else{var fk=kq>=g.krypto-kb&&kq<=g.krypto+kb?"gruen":kq>=g.krypto-2*kb&&kq<=g.krypto+2*kb?"gelb":"rot";
      out.push(stufe(fk,"Krypto-Anteil",(Math.round(kq*10)/10).toString().replace(".",",")+" % (Ziel "+g.krypto+" %)",fk==="gruen"?"":kq>g.krypto?"Über "+(g.krypto+kb)+" %: auf "+g.krypto+" % zurück verkaufen.":"Unter "+(g.krypto-kb)+" %: aus der Sparrate auffüllen.",{q:kq}));}}
  /* 4 Satellit gegen Limit */
  var lim=Math.max(g.satProz/100*wp,g.satMin);
  if(sat>0||k.satEtf>0){var sq=sat/lim*100;out.push(stufe(sq<=100?"gruen":sq<=110?"gelb":"rot","Satellit gegen Limit",Math.round(sq)+" % des Limits",
    sq<=100?"":"Überschuss beim Januar-Check ins Kerndepot übertragen.",{ist:sat,lim:lim}));}
  else out.push(stufe("gruen","Satellit gegen Limit","Leer – Limit "+Math.round(lim)+" €","",{ist:0,lim:lim}));
  /* 5 Satellit seit Jahresanfang */
  if(n(w.satJahresanfang)>0){var sv=(sat/n(w.satJahresanfang)-1)*100;out.push(stufe(sv>-30?"gruen":sv>=-50?"gelb":"rot","Satellit seit Jahresanfang",(sv>=0?"+":"−")+Math.abs(Math.round(sv))+" %",
    sv<-50?"Stopp-Regel: Satellit pausiert bis zum nächsten Januar-Check.":sv<=-30?"Beobachten – bei −50 % greift die Stopp-Regel.":"",{q:sv}));}
  /* 6 Edelmetalle */
  out.push(k.edelZukauf.length?stufe("rot","Edelmetalle",k.edelZukauf.length+(k.edelZukauf.length===1?" Zukauf":" Zukäufe")+" seit Start des Regelwerks","Regel: Bestand halten, nicht nachkaufen."):
    stufe("gruen","Edelmetalle","Keine Zukäufe – Altbestand wird gehalten","",{wert:k.edel}));
  /* 7 Januar-Check */
  var jc=januar(d,t);out.push(stufe(jc.f,"Januar-Check",jc.txt,jc.f==="gruen"?"":"Unter 📅 Januar-Check durchgehen."));
  var r={pruef:out,krypto:kr,aktien:ak,risiko:risiko,kern:kern,sat:sat,wp:wp,lim:lim,soll:soll,geplant:geplant,ma:ma,spaeter:b2,edel:k.edel,
    rot:out.filter(function(x){return x.f==="rot";}).length,gelb:out.filter(function(x){return x.f==="gelb";}).length};
  return r;}
function januar(d,t){var y=+t.slice(0,4),mo=+t.slice(5,7),c=d.checks[y];
  if(c&&c.erledigt){var nx=(y+1)+"-01-01",tg=Math.round(monate(t,nx)*30.44);return {f:tg<=30?"gelb":"gruen",txt:"Nächster am 1. Januar "+(y+1)+(tg<=30?" (in "+tg+" Tagen)":""),faellig:false};}
  if(t<"2027-01-01"){var tg2=Math.round(monate(t,"2027-01-01")*30.44);return {f:tg2<=30?"gelb":"gruen",txt:"Erster am 1. Januar 2027"+(tg2<=30?" (in "+tg2+" Tagen)":""),faellig:false};}
  return mo===1?{f:"gelb",txt:"Jetzt fällig ("+y+")",faellig:true}:{f:"rot",txt:"Überfällig ("+y+")",faellig:true};}

/* Kachel der Startseite */
function summary(d,k,t){var r=auswerten(d,k,t);
  return {k:r.rot?"🔴 "+r.rot+" rot":r.gelb?"🟡 "+r.gelb+" gelb":"🟢 alles im Rahmen",s:r.rot?r.pruef.filter(function(x){return x.f==="rot";})[0].titel:r.gelb?r.pruef.filter(function(x){return x.f==="gelb";})[0].titel:"Nächster Check "+januar(norm(d),t||heute()).txt.replace(/^(Nächster|Erster) am /,"")};}

var API={monatsausgaben:monatsausgaben,STD:STD,STICHTAG:STICHTAG,blank:blank,norm:norm,merge:merge,kontext:kontext,krypto:krypto,aktien:aktien,aktienKursEur:aktienKursEur,vermoegen:vermoegen,edelKurs:edelKurs,auswerten:auswerten,januar:januar,summary:summary,monate:monate,heute:heute};
if(typeof module!=="undefined"&&module.exports)module.exports=API;else root.LEIT=API;
})(this);
