/* ===== Finanzen: Sparen – „Wohin geht das Geld“, Prüfliste, Abo-Check =====
   Reine Logik (ohne Oberfläche), braucht FIN (logic.js); EINK und VERTR sind optional.
   Bewusst ohne persönliche Angaben (öffentlicher Code).

   Gespeichert im Datenbereich finanzen (Merge je Eintrag nach t):
     pruef {gruppe: {s:"ok"|undefined, c?: Kategorie für alle Buchungen der Gruppe, art?: "fix"|"laufend"|"einmalig", name?, t}}
     abo   {fixKey: {s:"pruefen"|"kuendigen"|"behalten"|"gekuendigt", jahr?: Jahreskosten beim Kündigen, t}}
     reisen {id: {id, name, von, bis, umfang:"offen"|"karte", t, del?}}
   Markierungen an Buchungen: cg=1 Kategorie aus einer Prüflisten-Gruppe, cr=<Reise-ID> Kategorie aus einem Reisezeitraum.
   Beides zählt nicht als „von Hand“: interne Umbuchungen bleiben außen vor, eine Kategorie von Hand hat Vorrang.
   Eine „Gruppe“ = gleicher Empfänger + gleicher Anfang des Verwendungszwecks (Ziffern zählen nicht),
   z. B. alle Monatsraten „Rate …“ an denselben Empfänger. */
var FANA=(function(){
"use strict";

var GRENZE=200;          /* Prüfliste: Buchungen ab diesem Betrag */
var EINMAL=300;          /* „Wohin“: einzelne Ausgaben ab diesem Betrag gelten als einmalig … */
var NIE_EINMAL=/lebensmittel|drogerie|restaurant|caf|bargeld|tank|kindergarten|miete|nebenkosten/i;  /* … außer bei Alltagskategorien */
var EINMAL_KAT=/urlaub|reise/i;
var ART={fix:"Fix",laufend:"Laufend",einmalig:"Einmalig"};

function ymPlus(ym,n){var y=+ym.slice(0,4),m=+ym.slice(5,7)-1+n;y+=Math.floor(m/12);m=((m%12)+12)%12;return y+"-"+("0"+(m+1)).slice(-2);}
function monEnde(ym){var d=new Date(+ym.slice(0,4),+ym.slice(5,7),0).getDate();return ym+"-"+("0"+d).slice(-2);}
function tage(a,b){return Math.round((Date.parse(b+"T12:00:00Z")-Date.parse(a+"T12:00:00Z"))/864e5);}
function r2(x){return Math.round(x*100)/100;}

/* Kategorie von Hand gesetzt (nicht aus Gruppe oder Reise) */
function vonHand(t){return !!t.cat&&!t.cg&&!t.cr;}
/* Gruppenschlüssel einer Buchung */
function gruppe(t){var z=FIN.partnerKey(t.z).replace(/[0-9]+/g,"#").replace(/[^a-zäöüß#]+/g," ").replace(/\s+/g," ").trim().slice(0,18);
  return "g:"+FIN.partnerKey(t.p||t.t)+"|"+z;}

/* Umbuchungen zwischen eigenen Konten: gleicher Betrag mit umgekehrtem Vorzeichen auf einem anderen eigenen Konto
   innerhalb von 4 Tagen. Nur erkennbar, wenn beide Konten für diesen Zeitraum geladen sind.
   Seit 11.12.2026 zusätzlich: Empfänger und Auftraggeber müssen ein Namenswort gemeinsam haben (z. B. den Nachnamen
   oder „Kleingeld Plus“). Sonst wurden echte Ausgaben (PayPal 1,50 €, eine Spende) zufällig mit einem gleich hohen
   Eingang auf einem Sparkonto gepaart. Eingänge von Gästen o. Ä. sind damit erst recht keine Umbuchung. */
var NW_LEER=/^(gmbh|bank|sparen|konto|europe|und|der|die|das)$/;
function nameWorte(s){var o={};FIN.partnerKey(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").split(/[^a-z0-9]+/).forEach(function(w){if(w.length>=4&&!NW_LEER.test(w))o[w]=1;});return o;}
function gleicherName(a,b){var A=nameWorte(a.p),B=nameWorte(b.p);for(var w in A)if(B[w])return true;return false;}
var iCache={sig:"",m:{}};
function intern(d){var tx=d.tx||[],ks=Object.keys(d.konten||{});if(ks.length<2)return {};
  var sig=tx.length+"|"+(tx.length?tx[tx.length-1].id:"")+"|"+ks.length;if(iCache.sig===sig)return iCache.m;
  var m={},rein={};tx.forEach(function(t){if(t.b>0){var k=t.b.toFixed(2);(rein[k]=rein[k]||[]).push(t);}});
  tx.forEach(function(t){if(!(t.b<0))return;var l=rein[(-t.b).toFixed(2)];if(!l)return;
    for(var i=0;i<l.length;i++){var x=l[i];if(m[x.id]||x.k===t.k)continue;var dd=tage(t.d,x.d);if(dd<-1||dd>4)continue;if(!gleicherName(t,x))continue;m[t.id]=x.id;m[x.id]=t.id;break;}});
  iCache={sig:sig,m:m};return m;}

function letzterMonat(d){var max=(d.tx||[]).reduce(function(m,t){return t.d>m?t.d:m;},"");return max.slice(0,7);}
function ersterMonat(d){var min=(d.tx||[]).reduce(function(m,t){return !m||t.d<m?t.d:m;},"");return min.slice(0,7);}
/* Letzter vollständiger Monat der Daten (läuft der jüngste Monat noch, zählt der davor) */
function refMonat(d){var max=(d.tx||[]).reduce(function(m,t){return t.d>m?t.d:m;},"");if(!max)return null;
  var ym=max.slice(0,7);if(tage(max,monEnde(ym))>3)ym=ymPlus(ym,-1);return ym;}
/* Zeitraum: art "12m" (12 Monate bis ref), "jahr" (Kalenderjahr j) oder "monat" (Monat j = "JJJJ-MM", Vergleich: Ø der 12 Monate davor) – jeweils mit dem Zeitraum davor */
function zeitraum(d,art,j){var ref=refMonat(d);if(!ref)return null;
  if(art==="monat"){var ym=j||ref,lz=letzterMonat(d);if(ym>lz)ym=lz;
    return {von:ym+"-01",bis:monEnde(ym),pvon:ymPlus(ym,-12)+"-01",pbis:monEnde(ymPlus(ym,-1)),ref:ref,mon:ym,laeuft:ym>ref};}
  if(art==="jahr"){var y=String(j||ref.slice(0,4)),bis=y+"-12";if(bis>ref)bis=ref;
    if(bis<y+"-01")return {von:y+"-01-01",bis:y+"-12-31",pvon:(y-1)+"-01-01",pbis:(y-1)+"-12-31",leer:true};
    return {von:y+"-01-01",bis:monEnde(bis),pvon:(y-1)+"-01-01",pbis:monEnde(ymPlus(bis,-12)),ref:ref};}
  var v=ymPlus(ref,-11);return {von:v+"-01",bis:monEnde(ref),pvon:ymPlus(v,-12)+"-01",pbis:monEnde(ymPlus(ref,-12)),ref:ref};}

/* Bestehende Gruppen-Kategorien auch auf neue Buchungen anwenden (nach Import/Sync). Gibt die Zahl der geänderten Buchungen zurück. */
function anwenden(d){var p=d.pruef||{},n=0,now=Date.now();
  if(Object.keys(p).length)(d.tx||[]).forEach(function(t){if(t.cat||!(t.b<0))return;var e=p[gruppe(t)];if(e&&e.c&&!e.del){t.cat=e.c;t.cg=1;t.ct=now;n++;}});
  return n+reisenAnwenden(d);}

/* Fix-Kennzeichen je Buchung: Buchungen erkannter/bestätigter Fixkosten (nicht abgelehnte) */
var fxCache={sig:"",v:null};
function fixSig(d){var tx=d.tx||[],c=0;for(var i=0;i<tx.length;i++)if(tx[i].ct)c+=tx[i].ct%9973;
  return tx.length+"|"+(tx.length?tx[tx.length-1].id:"")+"|"+c+"|"+JSON.stringify(d.fix||{})+"|"+JSON.stringify(d.rules||0).length+"|"+Object.keys(d.pmap||{}).length+"|"+Object.keys(d.zmap||{}).length;}
function fixIds(d){var sig=fixSig(d);if(fxCache.sig===sig)return fxCache.v;var v=fixIds0(d);fxCache={sig:sig,v:v};return v;}
var ALLTAG=/lebensmittel|drogerie|restaurant|caf|bargeld|tank|shopping|einkauf/i;
/* Vorschläge (noch nicht bestätigt) bei Alltagskategorien zählen nicht als fix – regelmäßig 200 € abheben ist kein Vertrag */
function fixIds0(d){var o={},names={},ok={},rh={};try{FIN.fixkosten(d).list.forEach(function(x){if(x.status==="no"||!x.ids)return;if(x.status==="ok")x.ids.forEach(function(id){ok[id]=Math.max(+x.amount||0,1);});if(x.status!=="ok"&&ALLTAG.test(x.cat||""))return;x.ids.forEach(function(id){o[id]=1;names[id]=x.name;if(x.rh>1)rh[id]=x.rhName;});});}catch(e){}
  return {ids:o,names:names,ok:ok,rh:rh};}

/* Art einer Ausgabe: Vorgabe aus der Prüfliste, sonst Fixkosten → fix, Urlaub/große Einzelbeträge → einmalig, sonst laufend */
function artVon(t,c,pr,F){if(pr&&pr.art&&ART[pr.art])return pr.art;
  if(F.ids[t.id])return "fix";
  if(EINMAL_KAT.test(c))return "einmalig";
  if(Math.abs(t.b)>=EINMAL&&!NIE_EINMAL.test(c))return "einmalig";
  return "laufend";}

/* ---------- Wohin geht das Geld ----------
   opt: {zr (aus zeitraum), konten: {k:1}|null, bons: EINK.bons(...)|null, katName: fn(index)} */
function konsum(d,opt){opt=opt||{};var zr=opt.zr;if(!zr)return null;
  var R=d.rules||FIN.DEFAULT_RULES;FIN.setPartnerMap(d.pmap,d.tmap,d.zmap);
  var I=intern(d),F=fixIds(d),P=d.pruef||{},kf=opt.konten;
  var cats={},monA={},monP={},inter={n:0,s:0},ein={a:0,p:0},list=[];
  (d.tx||[]).forEach(function(t){if(t.d<zr.pvon||t.d>zr.bis)return;if(kf&&!kf[t.k])return;
    var per=t.d>=zr.von?"a":(t.d<=zr.pbis?"p":null);if(!per)return;
    (per==="a"?monA:monP)[t.d.slice(0,7)]=1;
    if(I[t.id]&&!vonHand(t)){if(per==="a"&&t.b<0){inter.n++;inter.s-=t.b;}return;}
    var c=FIN.category(t,R);if(FIN.isNeutral(c,R))return;
    (cats[c]=cats[c]||{a:0,p:0})[per]+=t.b;list.push({t:t,c:c,per:per});});
  /* Ausgaben-Kategorien: über alle Buchungen (dieser Konten) mehr raus als rein – gleiche Einteilung für jeden Zeitraum,
     damit die Monate zusammen den 12-Monats-Wert ergeben. Erstattungen mindern ihre Kategorie. */
  var ges=katSaldo(d,kf,I,R),ausK={};Object.keys(cats).forEach(function(c){if((ges[c]!=null?ges[c]:cats[c].a+cats[c].p)<0)ausK[c]=1;else{ein.a+=cats[c].a;ein.p+=cats[c].p;}});
  var pots={};Object.keys(ART).forEach(function(a){pots[a]={a:0,p:0,zeilen:{}};});
  list.forEach(function(x){if(!ausK[x.c])return;var t=x.t,pr=P[gruppe(t)],art=artVon(t,x.c,pr,F),pot=pots[art],v=-t.b;
    /* Fix: nach Vertrag/Name, sonst nach Kategorie */
    var zk=art==="fix"?((pr&&pr.name)||F.names[t.id]||t.p||t.t||x.c):x.c;
    var z=pot.zeilen[zk]=pot.zeilen[zk]||{name:zk,kat:x.c,a:0,p:0,emp:{}};if(art==="fix"&&F.rh[t.id])z.rh=F.rh[t.id];
    pot[x.per]+=v;z[x.per]+=v;
    if(x.per==="a"){var en=(pr&&pr.name)||t.p||t.t||"?",e=z.emp[en]=z.emp[en]||{name:en,v:0,n:0};e.v+=v;e.n++;}});
  var ma=Math.max(1,Object.keys(monA).length),mp=Object.keys(monP).length;
  function avg(v,p){return p==="a"?v/ma:(mp?v/mp:null);}
  var out={zr:zr,ma:ma,mp:mp,pots:{},summe:{a:0,p:0},ein:{a:ein.a/ma,p:mp?ein.p/mp:null},intern:{n:inter.n,mon:inter.s/ma}};
  Object.keys(pots).forEach(function(a){var p=pots[a];
    var zeilen=Object.keys(p.zeilen).map(function(k){var z=p.zeilen[k];
      return {name:z.name,kat:z.kat,rh:z.rh||null,mon:avg(z.a,"a"),vor:avg(z.p,"p"),
        emp:Object.keys(z.emp).map(function(n){var e=z.emp[n];return {name:e.name,mon:e.v/ma,n:e.n};}).sort(function(x,y){return y.mon-x.mon;}).slice(0,8)};})
      .filter(function(z){return Math.abs(z.mon)>=0.5||(z.vor&&Math.abs(z.vor)>=0.5);}).sort(function(x,y){return y.mon-x.mon;});
    out.pots[a]={name:ART[a],mon:avg(p.a,"a"),vor:avg(p.p,"p"),zeilen:zeilen};
    out.summe.a+=p.a;out.summe.p+=p.p;});
  out.summe={mon:out.summe.a/ma,vor:mp?out.summe.p/mp:null};
  /* größte Veränderungen je Kategorie (nur mit Vergleichszeitraum) */
  var jeKat={};Object.keys(out.pots).forEach(function(a){out.pots[a].zeilen.forEach(function(z){var k=z.kat,o=jeKat[k]=jeKat[k]||{kat:k,mon:0,vor:0};o.mon+=z.mon;o.vor+=(z.vor||0);});});
  out.veraenderung=mp?Object.keys(jeKat).map(function(k){var o=jeKat[k];o.diff=o.mon-o.vor;return o;}).filter(function(o){return Math.abs(o.diff)>=5;}).sort(function(x,y){return y.diff-x.diff;}):[];
  /* Bargeld: abgehoben vs. per Kassenbon (Barzahlung) belegt */
  var bar=null,bk=Object.keys(ausK).filter(function(c){return /bargeld/i.test(c);});
  if(bk.length){var ab=0;list.forEach(function(x){if(x.per==="a"&&/bargeld/i.test(x.c))ab-=x.t.b;});
    var bel=0,kat={},erst="";(opt.bons||[]).forEach(function(b){if(b.aus||b.zahlart!=="bar"||b.datum<zr.von||b.datum>zr.bis)return;bel+=b.summe;if(!erst||b.datum<erst)erst=b.datum;
      var parts={};(b.artikel||[]).forEach(function(a){var k=+a[2]||0;parts[k]=(parts[k]||0)+(+a[1]||0);});
      var ps=Object.keys(parts).reduce(function(s,k){return s+parts[k];},0);
      if(!ps)kat[-1]=(kat[-1]||0)+b.summe;else Object.keys(parts).forEach(function(k){kat[k]=(kat[k]||0)+b.summe*parts[k]/ps;});});
    bar={mon:ab/ma,belegt:bel/ma,summe:ab,belegtSumme:bel,ab:erst,
      kat:Object.keys(kat).map(function(k){return {name:+k<0?"ohne Artikel":(opt.katName?opt.katName(+k):"Warengruppe "+k),v:kat[k]};}).sort(function(x,y){return y.v-x.v;})};}
  out.bar=bar;
  return out;
}

/* ---------- Prüfliste ----------
   Gruppen mit mindestens einer Ausgabe ab GRENZE € im Zeitraum ab „von“ (unkategorisierte zuerst).
   Interne Umbuchungen (beide Seiten geladen) werden ausgelassen. */
function pruefliste(d,opt){opt=opt||{};var R=d.rules||FIN.DEFAULT_RULES;FIN.setPartnerMap(d.pmap,d.tmap,d.zmap);
  var I=intern(d),P=d.pruef||{},F=fixIds(d),von=opt.von||"0000",kf=opt.konten,g={},gr=opt.grenze||GRENZE;
  (d.tx||[]).forEach(function(t){if(!(t.b<0)||t.d<von)return;if(kf&&!kf[t.k])return;if(I[t.id]&&!vonHand(t))return;
    var k=gruppe(t),x=g[k]=g[k]||{key:k,tx:[],gross:false,unk:false};x.tx.push(t);
    var c=FIN.category(t,R);if(-t.b>=gr)x.gross=true;if(c===FIN.UNKAT)x.unk=true;});
  var offen=[],erledigt=[];
  Object.keys(g).forEach(function(k){var x=g[k];if(!x.gross)return;
    var l=x.tx.sort(function(a,b){return a.d.localeCompare(b.d);}),last=l[l.length-1],cs={};
    l.forEach(function(t){var c=FIN.category(t,R);cs[c]=(cs[c]||0)+1;});
    var ck=Object.keys(cs).sort(function(a,b){return cs[b]-cs[a];}),pr=P[k]||{};
    /* automatisch erledigt: alles bestätigte Fixkosten oder alles schon von Hand kategorisiert (außer wieder geöffnet) */
    /* fix nur, wenn der Betrag zur Serie passt (eine Sonderzahlung an denselben Empfänger bleibt offen) */
    var auto=pr.s?"":l.every(function(t){return F.ok[t.id]&&-t.b<=F.ok[t.id]*1.5+1;})?"fix":l.every(vonHand)?"hand":"";
    var o={key:k,name:last.p||last.t||"Unbekannt",z:last.z||"",n:l.length,summe:r2(l.reduce(function(s,t){return s-t.b;},0)),
      min:Math.min.apply(null,l.map(function(t){return -t.b;})),max:Math.max.apply(null,l.map(function(t){return -t.b;})),
      von:l[0].d,bis:last.d,konten:Object.keys(l.reduce(function(m,t){m[t.k]=1;return m;},{})),kat:ck[0],gemischt:ck.length>1,
      art:pr.art||"",vorschlag:artVon(last,ck[0],null,F),nameAus:pr.name||"",ok:pr.s==="ok"||!!auto,autoOk:auto,unk:x.unk,ids:l.map(function(t){return t.id;})};
    (o.ok?erledigt:offen).push(o);});
  offen.sort(function(a,b){return (b.unk-a.unk)||(b.summe-a.summe);});erledigt.sort(function(a,b){return b.summe-a.summe;});
  return {offen:offen,erledigt:erledigt};
}
/* Kategorie für eine ganze Gruppe setzen (alle Ausgaben, auch frühere; neue über anwenden()).
   cg=1 merkt, dass die Kategorie von der Gruppe kommt: interne Umbuchungen bleiben dann trotzdem außen vor. */
function gruppeKategorie(d,key,c){var now=Date.now(),n=0;(d.tx||[]).forEach(function(t){if(!(t.b<0)||gruppe(t)!==key)return;
  if(c){t.cat=c;t.cg=1;}else{delete t.cat;delete t.cg;}delete t.cr;t.ct=now;n++;});
  var p=d.pruef=d.pruef||{},e=Object.assign({},p[key]);if(c)e.c=c;else delete e.c;e.t=now;p[key]=e;return n;}

/* ---------- Abo- und Vertrags-Check ----------
   Alle erkannten regelmäßigen Abbuchungen (bestätigt oder vorgeschlagen, nicht abgelehnt) nach Jahreskosten. */
function normName(s){var w=String(s||"").toLowerCase().replace(/^visa\s+/,"").replace(/[^a-zäöüß0-9 ]+/g," ").split(/\s+/)
  .filter(function(x){return x.length>=3&&!/^(gmbh|mbh|the|und|der|die|das|ag|kg|co|inc|ltd|sarl|sca|cie|europe|deutschland|germany|payments|niederlassung|online)$/.test(x);});
  return w[0]||"";}
function aboListe(d,opt){opt=opt||{};var A=FIN.fixkosten(d,{today:opt.heute}),R=d.rules||FIN.DEFAULT_RULES,S=d.abo||{},V=opt.vertraege||null,heute=opt.heute||/* heute in Ortszeit */(function(d){return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);})(new Date());
  var vByKey={};if(V&&V.vertraege)Object.keys(V.vertraege).forEach(function(id){var v=V.vertraege[id];if(v&&!v.del&&v.fixKey)vByKey[v.fixKey]=v;});
  var bis24=FIN.addMonths(heute,-24),I=intern(d),byId={};(d.tx||[]).forEach(function(t){byId[t.id]=t;});
  /* überwiegend Umbuchungen zwischen eigenen Konten → kein Vertrag */
  function umbuchung(x){var n=0;(x.ids||[]).forEach(function(id){var t=byId[id];if(I[id]&&t&&!vonHand(t))n++;});return x.ids&&x.ids.length&&n*2>x.ids.length;}
  var l=A.list.filter(function(x){return !umbuchung(x)&&x.status!=="no"&&!(x.status!=="ok"&&ALLTAG.test(x.cat||""))&&(!opt.ber||opt.ber==="alle"||x.ber===opt.ber)&&!FIN.isNeutral(x.cat,R);}).map(function(x){
    var v=vByKey[x.key],s=(S[x.key]||{}).s||"",term=null;
    var VT=typeof VERTR!=="undefined"?VERTR:null;if(v&&VT)try{term=VT.termin(v,heute);}catch(e){}
    if(v&&(v.status==="gekuendigt"||v.status==="beendet"))s="gekuendigt";
    var teurer=null;if(x.change&&x.change.d>=bis24&&x.change.to>x.change.from)teurer={von:x.change.from,zu:x.change.to,d:x.change.d,pct:Math.round(100*(x.change.to-x.change.from)/x.change.from)};
    return {key:x.key,name:x.name,kat:x.cat,grp:x.grp,rhName:x.rhName,rh:x.rh,betrag:x.amount,jahr:r2(x.monthly*12),aktiv:!!x.active,ueber:!!x.overdue,ber:x.ber,pays:x.pays,src:x.src,bestaetigt:x.status==="ok",
      next:x.next,teurer:teurer,variabel:!!x.variable,status:s,jahrBeimKuendigen:(S[x.key]||{}).jahr||null,
      vertrag:v?{id:v.id,termin:term,frist:VT?VT.fristText(v):""}:null,norm:normName(x.name)};});
  /* mehrfach: gleicher Name (erstes markantes Wort) bei mehreren aktiven Posten */
  var nn={};l.forEach(function(x){if(x.aktiv&&x.norm)(nn[x.norm]=nn[x.norm]||[]).push(x);});
  l.forEach(function(x){var g=nn[x.norm];x.mehrfach=g&&g.length>1?g.length:0;});
  var aktiv=l.filter(function(x){return x.aktiv&&x.status!=="gekuendigt";});
  var gespart=l.filter(function(x){return x.status==="gekuendigt";}).reduce(function(s,x){return s+(x.jahrBeimKuendigen||x.jahr);},0);
  return {list:l.sort(function(a,b){return b.jahr-a.jahr;}),
    jahr:r2(aktiv.reduce(function(s,x){return s+x.jahr;},0)),
    kuendigen:r2(l.filter(function(x){return x.status==="kuendigen";}).reduce(function(s,x){return s+x.jahr;},0)),
    gespart:r2(gespart),offen:aktiv.filter(function(x){return !x.status||x.status==="pruefen";}).length};
}

/* ---------- Reisezeiträume ----------
   Kartenzahlungen in einem Zeitraum werden zu „Urlaub & Reisen“. Umfang „offen“: nur Buchungen ohne Kategorie;
   „karte“: alle Kartenzahlungen (VISA) inkl. Bargeld am Automaten, außer Fixkosten, neutralen und von Hand gesetzten.
   Maßgeblich ist das Kaufdatum aus dem Verwendungszweck („KAUFUMSATZ 20.04“), sonst das Buchungsdatum. */
function kaufDatum(t){var m=/(?:KAUFUMSATZ|BARGELDAUSZAHLUNG|AUSZAHLUNG)\s+(\d{2})\.(\d{2})/i.exec(t.z||"");if(!m)return t.d;
  var y=+t.d.slice(0,4),mo=+m[2];if(mo>+t.d.slice(5,7)+1)y--;return y+"-"+m[2]+"-"+m[1];}
function land(t){var m=/\s([A-Z]{2})\s+(?:KAUFUMSATZ|BARGELDAUSZAHLUNG)/.exec(t.z||"");return m?m[1]:"";}
function istKarte(t){return /^visa\s/i.test(t.p||"")||/^NR XXXX/.test(t.z||"");}
function reiseKat(R){for(var i=0;i<R.length;i++)if(/urlaub|reise/i.test(R[i].name)&&!R[i].neutral)return R[i].name;return "Urlaub & Reisen";}
function reiseTrifft(t,r,R,F,I){if(!(t.b<0)||vonHand(t)||t.cg)return false;if(t.cr&&t.cr!==r.id)return false;
  var kd=kaufDatum(t);if(kd<r.von||kd>r.bis)return false;if(I[t.id])return false;
  if(r.umfang==="karte"){if(!istKarte(t)||F.ok[t.id])return false;var c=t.cr?null:FIN.category(t,R);return t.cr===r.id||(c!=null&&!FIN.isNeutral(c,R));}
  if(t.cr===r.id)return true;return FIN.category(t,R)===FIN.UNKAT;}
function reiseBuchungen(d,r){var R=d.rules||FIN.DEFAULT_RULES;FIN.setPartnerMap(d.pmap,d.tmap,d.zmap);var F=fixIds(d),I=intern(d);
  return (d.tx||[]).filter(function(t){return reiseTrifft(t,r,R,F,I);});}
function reisenAnwenden(d){var rs=d.reisen||{},R=d.rules||FIN.DEFAULT_RULES,ziel=reiseKat(R),now=Date.now(),n=0;
  var aktiv=Object.keys(rs).map(function(k){return rs[k];}).filter(function(r){return r&&!r.del&&r.von&&r.bis;});
  var hat=(d.tx||[]).some(function(t){return t.cr;});if(!aktiv.length&&!hat)return 0;
  FIN.setPartnerMap(d.pmap,d.tmap,d.zmap);var F=fixIds(d),I=intern(d),byR={};aktiv.forEach(function(r){byR[r.id]=r;});
  /* zuerst zurücknehmen, was nicht mehr passt (Reise gelöscht oder geändert) */
  (d.tx||[]).forEach(function(t){if(!t.cr)return;var r=byR[t.cr];if(!r||!reiseTrifft(t,r,R,F,I)||t.cat!==ziel){if(t.cat===ziel||!r){delete t.cat;}delete t.cr;t.ct=now;n++;}});
  aktiv.forEach(function(r){(d.tx||[]).forEach(function(t){if(t.cr===r.id)return;if(reiseTrifft(t,r,R,F,I)){t.cat=ziel;t.cr=r.id;t.ct=now;n++;}});});
  return n;}
/* Vorschläge: Häufungen von Kartenzahlungen im Ausland (ohne typische Online-Länder), Abstand höchstens 4 Tage */
var ONLINE=/^(IE|LU|US|GB|NL|SE|MT|CY)$/;
function reiseVorschlaege(d,opt){opt=opt||{};var R=d.rules||FIN.DEFAULT_RULES;FIN.setPartnerMap(d.pmap,d.tmap,d.zmap);
  var rs=d.reisen||{},aktiv=Object.keys(rs).map(function(k){return rs[k];}).filter(function(r){return r&&!r.del;}),kf=opt.konten;
  var l=(d.tx||[]).filter(function(t){if(!(t.b<0)||!istKarte(t))return false;if(kf&&!kf[t.k])return false;var c=land(t);return c&&c!=="DE"&&!ONLINE.test(c);})
    .map(function(t){return {t:t,kd:kaufDatum(t),land:land(t)};}).sort(function(a,b){return a.kd.localeCompare(b.kd);});
  var cl=[];l.forEach(function(x){var c=cl[cl.length-1];if(c&&tage(c.bis,x.kd)<=4){c.l.push(x);c.bis=x.kd;}else cl.push({von:x.kd,bis:x.kd,l:[x]});});
  return cl.filter(function(c){return c.l.length>=3;}).map(function(c){var ls={};c.l.forEach(function(x){ls[x.land]=(ls[x.land]||0)+1;});
      var offen=c.l.filter(function(x){return !x.t.cat&&FIN.category(x.t,R)===FIN.UNKAT;}).length;
      return {von:c.von,bis:c.bis,laender:Object.keys(ls).sort(function(a,b){return ls[b]-ls[a];}),n:c.l.length,summe:r2(c.l.reduce(function(s,x){return s-x.t.b;},0)),offen:offen};})
    .filter(function(v){return !aktiv.some(function(r){return r.von<=v.bis&&r.bis>=v.von;});}).reverse();}

var ksCache={sig:"",v:null};
function katSaldo(d,kf,I,R){var sig=fixSig(d)+"|"+JSON.stringify(kf||0);if(ksCache.sig===sig)return ksCache.v;var o={};
  (d.tx||[]).forEach(function(t){if(kf&&!kf[t.k])return;if(I[t.id]&&!vonHand(t))return;var c=FIN.category(t,R);if(FIN.isNeutral(c,R))return;o[c]=(o[c]||0)+t.b;});
  ksCache={sig:sig,v:o};return o;}
/* Monatsreihe für die Leiste: je Monat (bis ende, n Monate) Ausgaben nach Topf – gleiche Rechnung wie der Zeitraum „monat“ */
function monate(d,opt){opt=opt||{};var ende=opt.ende||refMonat(d);if(!ende)return [];var n=opt.n||12,erst=ersterMonat(d),out=[];
  for(var i=n-1;i>=0;i--){var ym=ymPlus(ende,-i);if(ym<erst)continue;var k=konsum(d,{zr:zeitraum(d,"monat",ym),konten:opt.konten});
    out.push({ym:ym,fix:k.pots.fix.mon,laufend:k.pots.laufend.mon,einmalig:k.pots.einmalig.mon,summe:k.summe.mon,ein:k.ein.a});}
  return out;}

return {GRENZE:GRENZE,monate:monate,letzterMonat:letzterMonat,ersterMonat:ersterMonat,EINMAL:EINMAL,ART:ART,gruppe:gruppe,intern:intern,gleicherName:gleicherName,refMonat:refMonat,zeitraum:zeitraum,anwenden:anwenden,konsum:konsum,
  pruefliste:pruefliste,gruppeKategorie:gruppeKategorie,vonHand:vonHand,kaufDatum:kaufDatum,land:land,reiseBuchungen:reiseBuchungen,reisenAnwenden:reisenAnwenden,reiseVorschlaege:reiseVorschlaege,reiseKat:reiseKat,aboListe:aboListe,normName:normName,ymPlus:ymPlus};
})();
if(typeof module!=="undefined")module.exports=FANA;
