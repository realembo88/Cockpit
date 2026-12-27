/* Preisvorschläge für freie Nächte – nur Rechenlogik, ändert nichts in Smoobu.
   Preise kommen vom Raspberry Pi (Bereich „fewopreise“): tage[JJJJ-MM-TT]=[Preis, Mindestnächte, verfügbar, Grundpreis].
   Der Grundpreis ist der zuerst gesehene Preis der Nacht. Vorschläge rechnen immer davon aus – sonst würde ein
   schon übernommener Nachlass am nächsten Tag noch einmal abgezogen. */
(function(){
"use strict";
var STD={min:null,minWe:null,max:null,wt:[[28,10],[14,15],[7,20]],we:[[14,10],[7,15]],ft:15,gw:15,sf:10,termine:[],grundNeu:0,t:0},FERN=28,GEFRAGT=0.75;
function p2(n){return ("0"+n).slice(-2);}
function iso(d){return d.getFullYear()+"-"+p2(d.getMonth()+1)+"-"+p2(d.getDate());}
function dt(s){return new Date(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10),12);}
function plus(s,n){var d=dt(s);d.setDate(d.getDate()+n);return iso(d);}
function abstand(a,b){return Math.round((dt(b)-dt(a))/864e5);}
function regeln(r){return Object.assign({},STD,r||{});}
/* Ostersonntag (Gauß/Butcher) */
function ostern(y){var a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,
  i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114;return y+"-"+p2(Math.floor(n/31))+"-"+p2(n%31+1);}
/* Schulferien Bayern: erster und letzter Ferientag laut Ferienordnung (gesetze-bayern.de, BayVV 2230.1.1.0-K). Für spätere Jahre ergänzen. */
var SF=[["Weihnachtsferien","2026-12-24","2027-01-08"],["Frühjahrsferien","2027-02-08","2027-02-12"],["Osterferien","2027-03-22","2027-04-02"],["Pfingstferien","2027-05-18","2027-05-28"],
  ["Sommerferien","2027-08-02","2027-09-13"],["Herbstferien","2027-11-02","2027-11-05"],["Weihnachtsferien","2027-12-24","2028-01-07"],["Frühjahrsferien","2028-02-28","2028-03-03"],
  ["Osterferien","2028-04-10","2028-04-21"],["Pfingstferien","2028-06-06","2028-06-16"],["Sommerferien","2028-07-31","2028-09-11"],["Herbstferien","2028-10-30","2028-11-03"]],SFX=null;
var FT={};
function feiertage(y){if(FT[y])return FT[y];var o=ostern(y),f={};
  [["01-01","Neujahr"],["01-06","Dreikönig"],["05-01","1. Mai"],["10-03","Tag der Einheit"],["11-01","Allerheiligen"],["12-24","Weihnachten"],["12-25","Weihnachten"],["12-26","Weihnachten"],["12-31","Silvester"]].forEach(function(x){f[y+"-"+x[0]]=x[1];});
  [[-2,"Ostern"],[0,"Ostern"],[1,"Ostern"],[39,"Christi Himmelfahrt"],[49,"Pfingsten"],[50,"Pfingsten"],[60,"Fronleichnam"]].forEach(function(x){f[plus(o,x[0])]=x[1];});return FT[y]=f;}
function ft(s){return feiertage(+s.slice(0,4))[s]||null;}
/* arbeitsfrei: Wochenende, Feiertag oder Brückentag (Fr nach Do-Feiertag, Mo vor Di-Feiertag) */
function frei(s){var w=dt(s).getDay();return w===0||w===6||!!ft(s)||(w===5&&!!ft(plus(s,-1)))||(w===1&&!!ft(plus(s,1)));}
/* Nacht vor einem freien Tag, der zu mindestens drei freien Tagen am Stück mit Feiertag gehört */
function langesWE(s){var m=plus(s,1);if(!frei(m))return null;var a=m,b=m,n;while(frei(plus(a,-1)))a=plus(a,-1);while(frei(plus(b,1)))b=plus(b,1);
  if(abstand(a,b)<2)return null;for(n=a;n<=b;n=plus(n,1))if(ft(n))return ft(n);return null;}
/* Ferien samt angrenzender freier Tage; eine Nacht zählt, wenn der nächste Tag dazugehört */
function ferien(s){if(!SFX)SFX=SF.map(function(x){var a=x[1],b=x[2];while(frei(plus(a,-1)))a=plus(a,-1);while(frei(plus(b,1)))b=plus(b,1);return [x[0],a,b];});
  var m=plus(s,1),o=SFX.filter(function(x){return x[1]<=m&&m<=x[2];})[0];return o?o[0]:null;}
function wochenende(s){var w=dt(s).getDay();return w===5||w===6;}
/* Anteil belegter Fr/Sa-Nächte je Kalendermonat in den letzten 24 Monaten */
function gefragteMonate(belegt,heute){var o={},i,s,m;for(i=1;i<=730;i++){s=plus(heute,-i);if(!wochenende(s))continue;m=+s.slice(5,7);o[m]=o[m]||{n:0,b:0};o[m].n++;if(belegt[s])o[m].b++;}
  Object.keys(o).forEach(function(k){o[k].q=o[k].b/o[k].n;});return o;}
function belegung(buchungen){var o={};(buchungen||[]).forEach(function(b){for(var s=b.arr,i=0;s<b.dep&&i<400;i++,s=plus(s,1))o[s]=1;});return o;}
/* Mindestpreis der Nacht: Fr und Sa eigener Wert, sonst der allgemeine (So bis Do) */
function mindest(r,s){return wochenende(s)&&r.minWe?r.minWe:r.min;}
/* höchste Stufe, deren Frist schon erreicht ist: [[Tage vorher, %], …] */
function stufe(st,tage){var o=null;(st||[]).forEach(function(x){if(+x[1]>0&&tage<=+x[0]&&(!o||+x[0]<+o[0]))o=x;});return o;}
/* Eine Nacht bewerten */
function nacht(s,t,r,heute,gm,grundAlt,eigen,hand){
  var p=t[0],g=grundAlt||t[3]==null?p:t[3],tage=abstand(heute,s),o={d:s,hand:!!hand,tage:tage,p:p,g:g,min:t[1],ziel:p,art:"",grund:""};
  if(p==null){o.art="ohne";o.grund="kein Preis hinterlegt";return o;}
  var lw=langesWE(s),we=wochenende(s)||!!lw,te=(r.termine||[]).filter(function(x){return x.von<=s&&s<=x.bis;})[0],z=stufe(we?r.we:r.wt,tage),pz=0,gr="";
  if(z){pz=-z[1];gr="noch frei, höchstens "+z[0]+" Tage vorher";}
  else if(tage>FERN){
    if(te&&+te.pz){pz=+te.pz;gr=te.name||"Termin";}
    else{      /* nicht addieren: der höchste Aufschlag gilt */
      var fe=ferien(s);
      if(lw&&+r.ft>pz){pz=+r.ft;gr=lw;}
      if(wochenende(s)&&+r.gw>pz&&gm[+s.slice(5,7)]&&gm[+s.slice(5,7)].q>=GEFRAGT){pz=+r.gw;gr="gefragtes Wochenende";}
      if(fe&&+r.sf>pz){pz=+r.sf;gr=fe;}
    }
  }
  var ziel=Math.floor(g*(1+pz/100)+0.5);
  if(pz>0&&r.max)ziel=Math.max(g,Math.min(ziel,r.max));
  var mi=mindest(r,s);
  if(mi&&ziel<mi){ziel=mi;gr=pz<0&&p>mi?gr+", bis Mindestpreis":p<mi?"unter Mindestpreis":gr;}
  o.soll=ziel;if(hand)return o;
  if(eigen&&ziel!==p){o.ziel=ziel;o.art=ziel<p?"runter":"rauf";o.grund=gr||"Grundpreis";return o;}
  if((pz<0&&ziel<p)||(pz>0&&ziel>p)||(mi&&p<mi)){o.ziel=ziel;o.art=ziel<p?"runter":"rauf";o.grund=gr;}
  return o;}
/* Gesperrte Zeiträume: in Smoobu nicht verfügbar, aber ohne Buchung. puffer = einzelne Nacht direkt vor oder nach einer Buchung */
function sperren(tg,bel,heute){var o=[],c=null;Object.keys(tg||{}).sort().forEach(function(s){if(s<heute||tg[s][2]||bel[s]){c=null;return;}
    if(c&&plus(c.bis,1)===s){c.bis=s;c.n++;}else{c={von:s,bis:s,n:1};o.push(c);}});
  o.forEach(function(x){x.puffer=x.n===1&&!!(bel[plus(x.von,-1)]||bel[plus(x.bis,1)]);});return o;}
/* Alles zusammen: freie Nächte, Vorschläge in Blöcken, zu kurze Lücken */
function auswerten(q){
  var r=regeln(q.regeln),tg=q.tage||{},bel=belegung(q.buchungen),gm=gefragteMonate(bel,q.heute),alt=(r.grundNeu||0)>(q.grundStand||0),na=[],bl=[],lue=[],cur=null,run=null;
  function ende(voll){if(run&&voll&&run.vorn&&run.n<run.min)lue.push(run);run=null;}
  Object.keys(tg).sort().forEach(function(s){if(s<q.heute)return;var t=tg[s];
    if(!t[2]||bel[s]){ende(true);na.push({d:s,zu:true,belegt:!!bel[s],p:t[0]});cur=null;return;}
    var x=nacht(s,t,r,q.heute,gm,alt,!alt&&q.gesetzt&&q.gesetzt[s]===t[0],!alt&&q.hand&&q.hand[s]!=null);na.push(x);
    if(!run)run={von:s,n:0,min:0,vorn:!!bel[plus(s,-1)]||(na.length>1&&na[na.length-2].zu)};run.n++;run.bis=s;run.min=Math.max(run.min,t[1]||1);
    if(!x.art){cur=null;return;}
    if(cur&&plus(cur.bis,1)===s&&cur.p===x.p&&cur.ziel===x.ziel&&cur.grund===x.grund){cur.bis=s;cur.n++;}
    else{cur={von:s,bis:s,n:1,p:x.p,ziel:x.ziel,art:x.art,grund:x.grund,tage:x.tage};bl.push(cur);}});
  return {naechte:na,bloecke:bl,luecken:lue,sperren:sperren(tg,bel,q.heute),gefragt:gm,regeln:r};}
window.FEWOP={STD:STD,FERN:FERN,regeln:regeln,ostern:ostern,feiertag:ft,langesWE:langesWE,ferien:ferien,sperren:sperren,wochenende:wochenende,stufe:stufe,auswerten:auswerten,plus:plus,abstand:abstand,belegung:belegung};
})();
