/* Ferienwohnung gegen Dauervermietung: Überschuss je Monat, aufsummiert, dazu Schwelle und Ausblick. Reine Rechenlogik (VERGL).
   Einstellungen in ferienwohnung.json → vergleich {miete (kalt), nk (Vorauszahlung, nur zur Anzeige), reinigung (je Aufenthalt), ust (%), ustProv (% auf die Provision: als Kleinunternehmer nach § 13b UStG), ab (JJJJ-MM), t}.
   Zinsen, Abschreibung und Einkommensteuer fallen in beiden Fällen an und bleiben außen vor. */
(function(){
"use strict";
var DAY=864e5;
function norm(v){v=v||{};var o={miete:zahl(v.miete),nk:zahl(v.nk),reinigung:zahl(v.reinigung)||0,ust:v.ust==null||v.ust===""?7:zahl(v.ust),ustProv:zahl(v.ustProv)||0,ab:/^\d{4}-\d{2}$/.test(v.ab||"")?v.ab:null,t:v.t||0};return o;}
function zahl(x){if(x==null||x==="")return null;var n=typeof x==="number"?x:parseFloat(String(x).replace(",","."));return isFinite(n)?n:null;}
function glatt(s){return String(s||"").toLowerCase().replace(/[^a-z0-9äöüß]+/g,"");}
function leer(){return [0,0,0,0,0,0,0,0,0,0,0,0];}
function su(l){return l.reduce(function(a,x){return a+(x||0);},0);}
function gueltig(b){return b&&!b.cancelled&&!b.blocked&&b.arr&&b.dep;}
function istBooking(b){return glatt(b.channel).indexOf("booking")===0&&!/direct/i.test(b.channel);}
/* Umsatz und Nächte anteilig je Kalendermonat, Aufenthalte im Monat der Abreise */
function umsatz(bs,y){var o={ein:leer(),portal:leer(),n:leer(),auf:leer()};
  bs.filter(gueltig).forEach(function(b){var N=Math.round((new Date(b.dep)-new Date(b.arr))/DAY);if(N<1)return;var per=(+b.price||0)/N,t=new Date(b.arr+"T12:00:00Z").getTime();
    for(var i=0;i<N;i++){var d=new Date(t+i*DAY);if(d.getUTCFullYear()!==y)continue;var m=d.getUTCMonth();o.ein[m]+=per;o.n[m]++;if(istBooking(b))o.portal[m]+=per;}
    if(+b.dep.slice(0,4)===y)o.auf[+b.dep.slice(5,7)-1]++;});return o;}
var MONN=["januar","februar","maerz","april","mai","juni","juli","august","september","oktober","november","dezember"];
/* Leistungsmonat einer Portal-Rechnung aus dem Betreff, sonst Monat vor dem Belegdatum */
function rechnungsMonat(e){var s=(String(e.betreff||"")+" "+String(e.datei||"")).toLowerCase().replace(/ä/g,"ae");
  for(var i=0;i<12;i++){var m=new RegExp(MONN[i]+"[ _-]*(20\\d\\d)").exec(s);if(m)return m[1]+"-"+("0"+(i+1)).slice(-2);}
  var d=new Date(String(e.datum).slice(0,10)+"T12:00:00Z");d=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1));return d.toISOString().slice(0,7);}
/* Provisionssatz: Rechnungen ÷ Portal-Umsatz der Abreisen in denselben Monaten; ohne Rechnungen 15 % */
function provision(bs,index,y){var r={},n=0,ge={};(index||[]).forEach(function(e){if(!e||e.betrag==null||!e.datum)return;if(glatt([e.absender,e.ki_absender,e.betreff,e.datei].join(" ")).indexOf("bookingcom")<0)return;
    var k=e.md5||e.id;if(ge[k])return;ge[k]=1;var m=rechnungsMonat(e);if(+m.slice(0,4)!==y)return;if(r[m]==null)n++;r[m]=(r[m]||0)+Math.abs(+e.betrag);});
  var u=0,p=0;Object.keys(r).forEach(function(m){p+=r[m];});bs.filter(gueltig).forEach(function(b){if(istBooking(b)&&r[b.dep.slice(0,7)]!=null)u+=+b.price||0;});
  return n>=3&&u>0?{satz:p/u,n:n}:null;}
/* Verbrauch je Monat aus Zählerständen; Lücken gleichmäßig verteilt, danach Schnitt der letzten drei bekannten Monate */
function strom(en,y,unit,tarif){var J=en&&en.data&&en.data[y],f={UG:["stug_s","sug"],DG:["stdg_s","sdg"]}[unit],o={eur:leer(),geschaetzt:[],kwh:0};if(!J||!f)return null;
  var st=[zahl(J[f[0]])].concat((J.m||[]).map(function(x){return zahl(x[f[1]]);})),v=[];while(st.length<13)st.push(null);
  if(st[0]==null){var V=en.data[y-1];st[0]=V&&V.m&&V.m[11]?zahl(V.m[11][f[1]]):null;}
  if(st[0]==null)return null;var l=0;for(var i=1;i<=12;i++)if(st[i]!=null){for(var k=l+1;k<=i;k++){v[k-1]=(st[i]-st[l])/(i-l);if(i-l>1)o.geschaetzt.push(k-1);}l=i;}
  if(!l)return null;var letzt=v.slice(Math.max(0,l-3),l),mw=su(letzt)/letzt.length;for(i=l;i<12;i++){v[i]=mw;o.geschaetzt.push(i);}
  for(i=0;i<12;i++){var p=tarif(y,i);if(p==null)return null;o.eur[i]=v[i]*p;}o.kwh=su(v);return o;}
function tarifAus(en){var l=((en&&en.tariffs&&en.tariffs.strom)||[]).slice().sort(function(a,b){return a.from.localeCompare(b.from);});
  return function(y,m){var k=y+"-"+("0"+(m+1)).slice(-2),r=null;l.forEach(function(t){if(t.from<=k)r=t;});var a=r&&zahl(r.ap);return a==null?null:a/100;};}
/* Anteil der Ferienwohnung an den Hauskosten; ist das Jahr noch unvollständig, gelten die Werte des Vorjahres */
function haus(H,h,bs,y){if(!H||!h||!h.jahre)return null;
  function von(j){if(!h.jahre[j])return null;var r=H.calc(h,j,{bookings:bs}),s=r.segs.filter(function(x){return x.art==="fewo";});if(!s.length)return null;
    return {n:r.pos.filter(function(p){return p.betrag>0;}).length,summe:su(s.map(function(x){return x.summe;})),unit:s[s.length-1].unit};}
  var a=von(y),b=von(y-1);if(a&&(!b||a.n>=b.n)&&a.n)return {summe:a.summe,unit:a.unit,jahr:y};
  return b&&b.n?{summe:b.summe,unit:(a||b).unit,jahr:y-1}:null;}
/* Kontobuchungen der Kategorie „Ferienwohnung: Kosten“: Kurbeitrag zahlt der Gast extra → zählt nicht. Jahresabo der Buchungssoftware auf 12 Monate ab Zahlung. */
function konto(fin,F,y){var o={sonst:leer(),software:leer(),kur:0};if(!fin||!F)return null;var tx=Array.isArray(fin.tx)?fin.tx:Object.keys(fin.tx||{}).map(function(k){return fin.tx[k];});
  F.setPartnerMap(fin.pmap,fin.tmap,fin.zmap);var abo=[];
  tx.forEach(function(t){if(!t||!t.d||+t.d.slice(0,4)<y-2||+t.d.slice(0,4)>y||F.category(t,fin.rules)!=="Ferienwohnung: Kosten")return;var s=((t.p||"")+" "+(t.z||"")).toLowerCase(),j=+t.d.slice(0,4),m=+t.d.slice(5,7)-1;
    if(/smoobu/.test(s)){if(t.b<0)abo.push({i:j*12+m,d:t.d,b:-t.b});return;}
    if(/staatsbad|kurbeitrag|g(ä|ae)stebeitrag|kurtaxe/.test(s)){if(j===y)o.kur-=t.b;return;}
    if(j===y)o.sonst[m]-=t.b;});
  /* Ab der Monatsmitte gilt die Zahlung für die zwölf Monate ab dem Folgemonat; das neueste Abo gewinnt, bis zum nächsten läuft der Preis weiter */
  abo.sort(function(a,b){return a.d.localeCompare(b.d);});for(var i=0;i<12;i++){var p=null;abo.forEach(function(a){var s=a.i+(+a.d.slice(8)>15?1:0);if(s<=y*12+i)p=a;});if(p)o.software[i]=p.b/12;}
  return o;}
/* q: {bookings:[…], index, energie, haus, finanzen, HAUS, FIN}; heute JJJJ-MM-TT */
function jahr(v,q,y,heute){v=norm(v);var bs=q.bookings||[],u=umsatz(bs,y),ab=v.ab||"0000",ym=function(i){return y+"-"+("0"+(i+1)).slice(-2);},hint=[],fehlt=[];
  var hs=haus(q.HAUS,q.haus,bs,y),pr=provision(bs,q.index,y)||provision(bs,q.index,y-1),k=konto(q.finanzen,q.FIN,y),st=hs?strom(q.energie,y,hs.unit,tarifAus(q.energie)):null,stJ=y;
  if(!st&&hs){st=strom(q.energie,y-1,hs.unit,tarifAus(q.energie));stJ=y-1;}
  if(!hs)fehlt.push("Nebenkosten (Haus)");if(!st)fehlt.push("Strom (Energie)");if(!k)fehlt.push("Software und Werbung (Finanzen)");
  var satz=pr?pr.satz:.15,m=[],kum=0,kumM=0;
  for(var i=0;i<12;i++){if(ym(i)<ab||ym(i)>heute.slice(0,7))continue;
    var x={i:i,ein:u.ein[i],n:u.n[i],auf:u.auf[i],prov:u.portal[i]*satz,ust:u.ein[i]*v.ust/(100+v.ust),reinigung:u.auf[i]*v.reinigung,nk:hs?hs.summe/12:0,strom:st?st.eur[i]:0,software:k?k.software[i]:0,sonst:k?k.sonst[i]:0};
    x.ustProv=x.prov*v.ustProv/100;x.kosten=x.prov+x.ustProv+x.ust+x.reinigung+x.nk+x.strom+x.software+x.sonst;x.rest=x.ein-x.kosten;kum+=x.rest;kumM+=v.miete||0;x.kum=kum;x.kumMiete=kumM;x.abstand=kum-kumM;m.push(x);}
  var s={};["ein","n","auf","prov","ustProv","ust","reinigung","nk","strom","software","sonst","kosten","rest"].forEach(function(f){s[f]=su(m.map(function(x){return x[f];}));});
  return {y:y,m:m,s:s,miete:kumM,abstand:kum-kumM,satz:satz,satzN:pr?pr.n:0,hausJahr:hs&&hs.jahr,stromJahr:st&&stJ,stromKwh:st&&st.kwh,geschaetzt:st?(stJ===y?st.geschaetzt.filter(function(i){return m.some(function(x){return x.i===i;});}):[]):[],kur:k?k.kur:0,fehlt:fehlt,ust:v.ust,v:v};}
/* Schwelle und Ausblick aus einem ganzen Jahr: Preis je Nacht, Provision, Reinigung und Strom je Nacht wie bisher, Einmaliges (sonst) bleibt außen vor.
   preis: Faktor auf den Preis je Nacht */
function ausblick(r,naechte,preis){preis=preis||1;var s=r.s;if(r.m.length<12||!s.n||r.v.miete==null)return null;
  var je=(s.ein-s.prov-(s.ustProv||0)-s.ust)/s.n*preis-(s.reinigung+s.strom)/s.n,fix=s.nk+s.software,M=r.v.miete*12;
  return {je:je,schwelle:je>0?Math.ceil((M+fix)/je):null,rest:naechte*je-fix,abstand:naechte*je-fix-M};}
window.VERGL={norm:norm,umsatz:umsatz,provision:provision,strom:strom,haus:haus,konto:konto,jahr:jahr,ausblick:ausblick,rechnungsMonat:rechnungsMonat};
})();
