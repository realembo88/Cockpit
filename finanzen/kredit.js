/* Kredite – Rechenkern (ohne Oberfläche). Einträge liegen im Bereich "vermoegen" als Position mit art "kredit":
   {id, art:"kredit", name, bank, betrag (ursprünglich), start, ende (Laufzeitende), bindung (Ende der Zinsbindung), zins (% nominal), eff,
    stand (Restschuld, positiv), standT (Tag dazu), rate (je Zahlung; bei tart "tilgung" nur die Tilgung), rh (1 = monatlich, 3 = vierteljährlich …),
    tart "rate" (Rate gleich) | "tilgung" (Tilgung gleich), konto? (Kreditkonto in Finanzen), such?/suchZ? (Verwendungszweck der Tilgung/Zinsen auf dem Girokonto),
    schaetz? (Stand nur geschätzt), t}
   Die Restschuld wird ab dem letzten bekannten Stand mit den gebuchten Raten fortgeschrieben. Kundennummer, IBAN, BIC und Inhaber aus der
   Bankdatei werden nicht übernommen. */
(function(root){
"use strict";
var DAY=864e5;
function z(s){s=String(s==null?"":s).trim();if(!s)return null;var v=parseFloat(s.replace(/\./g,"").replace(",","."));return isFinite(v)?v:null;}
function r2(v){return Math.round(v*100)/100;}
function iso(s){var m=/(\d{2})\.(\d{2})\.(\d{4})/.exec(s||"");return m?m[3]+"-"+m[2]+"-"+m[1]:"";}
function dt(d){return Date.parse(d+"T12:00:00");}
/* Monate addieren, Monatsletzter bleibt Monatsletzter (30.12. + 2 = 28.02.) */
function plus(d,n,tag){var y=+d.slice(0,4),m=+d.slice(5,7)-1+n;tag=tag||+d.slice(8,10);y+=Math.floor(m/12);m=((m%12)+12)%12;var l=new Date(y,m+1,0).getDate();
  return y+"-"+String(m+1).padStart(2,"0")+"-"+String(Math.min(tag,l)).padStart(2,"0");}

/* „Finanzübersicht“ der Bank (CSV mit ;): nur Zeilen mit Kreditbetrag. null = andere Datei */
function parse(text){var l=String(text||"").replace(/^\uFEFF/,"").split(/\r?\n/).filter(function(x){return x.trim();});if(!l.length)return null;
  var k=l[0].split(";").map(function(x){return x.replace(/^"|"$/g,"").trim();}),i=function(n){return k.indexOf(n);};
  if(i("Kreditbetrag")<0||i("Saldo")<0||i("Kreditende")<0)return null;
  return l.slice(1).map(function(x){var f=x.split(";").map(function(y){return y.replace(/^"|"$/g,"").trim();}),g=function(n){return i(n)<0?"":f[i(n)]||"";},b=z(g("Kreditbetrag")),s=z(g("Saldo in EUR")||g("Saldo"));
    if(!b||s==null)return null;
    return {bank:g("Name des Instituts"),produkt:g("Produkt"),betrag:Math.abs(b),stand:Math.abs(s),standT:iso(g("Kreditstand per"))||iso(g("Aktueller Stand")),start:iso(g("Vertragsabschluss")),ende:iso(g("Kreditende")),zins:z(g("Zinssatz nom.")),eff:z(g("Zinssatz eff."))};})
    .filter(function(x){return x&&x.standT;});}

/* gebuchte Zahlungen [{d,tilgung,zins}] – vom Kreditkonto („Tilgung 638,49 Zinsen 112,30“) oder über Suchwörter auf dem Girokonto */
function zahlungen(p,tx){var eng=function(s){return String(s||"").toLowerCase().replace(/\s+/g,"");},by={},a=eng(p.such),b=eng(p.suchZ);
  (tx||[]).forEach(function(t){if(!(t.b<0))return;var til=0,zin=0;
    if(p.konto){if(t.k!==p.konto)return;var m=/Tilgung\s*([\d.]+,\d{2})/i.exec(t.z||""),q=/Zinsen\s*([\d.]+,\d{2})/i.exec(t.z||"");if(!m)return;til=z(m[1])||0;zin=q?z(q[1])||0:0;}
    else{if(!a)return;var s=eng(t.z);if(s.indexOf(a)>-1)til=-t.b;else if(b&&s.indexOf(b)>-1)zin=-t.b;else return;}
    var x=by[t.d]=by[t.d]||{d:t.d,tilgung:0,zins:0};x.tilgung=r2(x.tilgung+til);x.zins=r2(x.zins+zin);});
  return Object.keys(by).sort().map(function(d){return by[d];});}
/* Kreditkonto in Finanzen finden: Zinsen der letzten Rate passen zu Restschuld × Zinssatz */
function kontoFinden(p,tx){var l={};(tx||[]).forEach(function(t){if(/Tilgung\s*[\d.]+,\d{2}.*Zinsen/i.test(t.z||"")&&(!l[t.k]||t.d>l[t.k].d))l[t.k]=t;});var soll=p.stand*(p.zins||0)/1200;
  return Object.keys(l).filter(function(k){var q=/Zinsen\s*([\d.]+,\d{2})/i.exec(l[k].z);return soll>0&&Math.abs(z(q[1])/soll-1)<0.06;})[0]||"";}

/* Alles zu einem Kredit. heute = JJJJ-MM-TT */
function rechne(p,tx,heute){var rh=+p.rh||1,q=(+p.zins||0)/100*rh/12,zl=zahlungen(p,tx),rest=+p.stand||0,neu=zl.filter(function(x){return x.d>p.standT;}),letzte=zl[zl.length-1]||null;
  neu.forEach(function(x){rest=r2(rest-x.tilgung);});
  var gleich=p.tart==="tilgung",rate=+p.rate||(letzte?gleich?letzte.tilgung:r2(letzte.tilgung+letzte.zins):0),tag=letzte?+letzte.d.slice(8,10):+(p.standT||"").slice(8,10);
  /* Kreditkonto bucht am Monatsletzten bzw. nächsten Werktag: Zieltag ist der größte Tag der letzten Zahlungen */
  if(letzte&&rh===1)tag=Math.max.apply(null,zl.slice(-6).map(function(x){return +x.d.slice(8,10);}));if(tag>28&&rh===1)tag=30;
  function schritt(r){var zi=r2(r*q),ti=gleich?rate:r2(rate-zi);if(ti<=0)return null;if(ti>r)ti=r;return {zins:zi,tilgung:ti,rest:r2(r-ti)};}
  /* ohne Kontoauszug: nach Plan weiterrechnen, sobald eine Rate länger als 10 Tage überfällig ist */
  var ab=letzte&&letzte.d>p.standT?letzte.d:p.standT||heute,basis=ab,geschaetzt=0,n,s;
  if(letzte&&letzte.d<=p.standT)basis=letzte.d;
  var i=1;n=plus(basis,rh*i,tag);while(n<=p.standT)n=plus(basis,rh*++i,tag);
  while(rate>0&&rest>0&&dt(heute)-dt(n)>10*DAY&&geschaetzt<600){s=schritt(rest);if(!s)break;rest=s.rest;geschaetzt++;n=plus(basis,rh*++i,tag);}
  /* Plan bis zum letzten Cent */
  var plan=[],r=rest,ende="",amEnde=null,naechste=n;if(rate>0)for(var j=0;j<720&&r>0;j++){s=schritt(r);if(!s)break;if(p.ende&&amEnde==null&&n>p.ende)amEnde=r;r=s.rest;plan.push({d:n,zins:s.zins,tilgung:s.tilgung,rest:r});ende=n;n=plus(basis,rh*++i,tag);}
  if(r>0)ende="";if(p.ende&&amEnde==null&&ende)amEnde=0;
  var y=heute.slice(0,4),su=function(l,f){return r2(l.filter(function(x){return x.d.slice(0,4)===y;}).reduce(function(a,x){return a+x[f];},0));},zinsRest=plan.reduce(function(a,x){return a+x.zins;},0);
  var beiB=null;if(p.bindung){beiB=rest;plan.forEach(function(x){if(x.d<=p.bindung)beiB=x.rest;});}
  /* Jahresendstände: zinsRestwärts aus den Buchungen, vorwärts aus dem Plan */
  var kurve=[],h={},rr=+p.stand||0;zl.filter(function(x){return x.d<=p.standT;}).reverse().forEach(function(x){var v=x.d.slice(0,4);if(h[v]==null)h[v]=r2(rr);rr=r2(rr+x.tilgung);h[+v-1]=r2(rr);});
  neu.reduce(function(a,x){a=r2(a-x.tilgung);h[x.d.slice(0,4)]=a;return a;},+p.stand||0);
  /* Stand vor dem ersten vollständig gebuchten Jahr ist unbekannt */
  if(zl.length&&+zl[0].d.slice(5,7)>rh)delete h[+zl[0].d.slice(0,4)-1];
  delete h[y];Object.keys(h).filter(function(v){return v<y;}).sort().forEach(function(v){kurve.push({jahr:+v,rest:h[v]});});
  var pj={};plan.forEach(function(x){pj[x.d.slice(0,4)]=x.rest;});if(pj[y]==null)pj[y]=rest;Object.keys(pj).sort().forEach(function(v){kurve.push({jahr:+v,rest:pj[v]});});
  return {rest:rest,geschaetzt:geschaetzt,stand:geschaetzt?"plan":ab,letzte:letzte,rate:rate,getilgt:p.betrag>0?Math.max(0,1-rest/p.betrag):null,zinsJahr:su(zl,"zins"),tilgungJahr:su(zl,"tilgung"),n:zl.filter(function(x){return x.d.slice(0,4)===y;}).length,
    naechste:naechste,ende:ende,amEnde:amEnde,restZins:r2(zinsRest),beiBindung:beiB,plan:plan,kurve:kurve};}

function liste(d){var o=(d&&d.pos)||{};return Object.keys(o).map(function(k){return o[k];}).filter(function(p){return p&&!p.del&&p.art==="kredit";});}
/* eingelesene Kredite übernehmen: gleicher Kredit = gleiche Bank, gleicher Betrag, gleicher Vertragsabschluss. setze(id, felder). Ergebnis {neu,upd,alt} */
function uebernehmen(d,l,tx,setze){var o={neu:0,upd:0,alt:0};(l||[]).forEach(function(x){var a=liste(d).filter(function(p){return p.bank===x.bank&&Math.abs((+p.betrag||0)-x.betrag)<1&&(p.start||"")===x.start;})[0];
  if(a&&a.standT>x.standT&&!a.schaetz){o.alt++;return;}
  var f={art:"kredit",bank:x.bank,betrag:x.betrag,start:x.start,ende:x.ende,zins:x.zins,eff:x.eff,stand:x.stand,standT:x.standT,schaetz:null};
  if(!a){f.name=x.bank+" "+(x.produkt||"Kredit");f.rh=1;f.tart="rate";}
  if(!a||!a.konto)f.konto=kontoFinden(x,tx);setze(a?a.id:null,f);o[a?"upd":"neu"]++;});return o;}
/* Hinweis vor Ende der Zinsbindung: ab 24 Monaten vorher, ab 6 Monaten dringend. {name, monate, rot}[] */
function hinweise(d,heute){return liste(d).filter(function(p){return p.bindung&&p.bindung>=heute&&p.bindung<=plus(heute,24);}).map(function(p){
  var m=Math.max(0,(+p.bindung.slice(0,4)-heute.slice(0,4))*12+(+p.bindung.slice(5,7)-heute.slice(5,7)));return {name:p.name,bindung:p.bindung,monate:m,rot:m<=6};});}

var API={parse:parse,zahlungen:zahlungen,kontoFinden:kontoFinden,rechne:rechne,liste:liste,uebernehmen:uebernehmen,hinweise:hinweise,plus:plus};
if(typeof module!=="undefined"&&module.exports)module.exports=API;else root.KRED=API;
})(typeof window!=="undefined"?window:this);
