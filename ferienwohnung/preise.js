/* Preisvorschläge für freie Nächte – nur Rechenlogik, ändert nichts in Smoobu.
   Preise kommen vom Raspberry Pi (Bereich „fewopreise“): tage[JJJJ-MM-TT]=[Preis, Mindestnächte, verfügbar, Grundpreis].
   Der Grundpreis ist der zuerst gesehene Preis der Nacht. Vorschläge rechnen immer davon aus – sonst würde ein
   schon übernommener Nachlass am nächsten Tag noch einmal abgezogen. */
(function(){
"use strict";
var STD={min:null,max:null,wt:[[28,10],[14,15],[7,20]],we:[[14,10],[7,15]],ft:10,gw:10,termine:[],grundNeu:0,t:0},FERN=28,GEFRAGT=0.75;
function p2(n){return ("0"+n).slice(-2);}
function iso(d){return d.getFullYear()+"-"+p2(d.getMonth()+1)+"-"+p2(d.getDate());}
function dt(s){return new Date(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10),12);}
function plus(s,n){var d=dt(s);d.setDate(d.getDate()+n);return iso(d);}
function abstand(a,b){return Math.round((dt(b)-dt(a))/864e5);}
function regeln(r){return Object.assign({},STD,r||{});}
/* Ostersonntag (Gauß/Butcher) */
function ostern(y){var a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,
  i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114;return y+"-"+p2(Math.floor(n/31))+"-"+p2(n%31+1);}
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
function wochenende(s){var w=dt(s).getDay();return w===5||w===6;}
/* Anteil belegter Fr/Sa-Nächte je Kalendermonat in den letzten 24 Monaten */
function gefragteMonate(belegt,heute){var o={},i,s,m;for(i=1;i<=730;i++){s=plus(heute,-i);if(!wochenende(s))continue;m=+s.slice(5,7);o[m]=o[m]||{n:0,b:0};o[m].n++;if(belegt[s])o[m].b++;}
  Object.keys(o).forEach(function(k){o[k].q=o[k].b/o[k].n;});return o;}
function belegung(buchungen){var o={};(buchungen||[]).forEach(function(b){for(var s=b.arr,i=0;s<b.dep&&i<400;i++,s=plus(s,1))o[s]=1;});return o;}
/* höchste Stufe, deren Frist schon erreicht ist: [[Tage vorher, %], …] */
function stufe(st,tage){var o=null;(st||[]).forEach(function(x){if(+x[1]>0&&tage<=+x[0]&&(!o||+x[0]<+o[0]))o=x;});return o;}
/* Eine Nacht bewerten */
function nacht(s,t,r,heute,gm,grundAlt){
  var p=t[0],g=grundAlt||t[3]==null?p:t[3],tage=abstand(heute,s),o={d:s,tage:tage,p:p,g:g,min:t[1],ziel:p,art:"",grund:""};
  if(p==null){o.art="ohne";o.grund="kein Preis hinterlegt";return o;}
  var lw=langesWE(s),we=wochenende(s)||!!lw,te=(r.termine||[]).filter(function(x){return x.von<=s&&s<=x.bis;})[0],z=stufe(we?r.we:r.wt,tage),pz=0,gr="";
  if(z){pz=-z[1];gr="noch frei, höchstens "+z[0]+" Tage vorher";}
  else if(tage>FERN){
    if(te&&+te.pz){pz=+te.pz;gr=te.name||"Termin";}
    else if(lw&&+r.ft>0){pz=+r.ft;gr=lw;}
    else if(wochenende(s)&&+r.gw>0&&gm[+s.slice(5,7)]&&gm[+s.slice(5,7)].q>=GEFRAGT){pz=+r.gw;gr="gefragtes Wochenende";}
  }
  var ziel=Math.round(g*(1+pz/100));
  if(pz>0&&r.max)ziel=Math.max(g,Math.min(ziel,r.max));
  if(r.min&&ziel<r.min){ziel=r.min;gr=pz<0&&p>r.min?gr+", bis Mindestpreis":p<r.min?"unter Mindestpreis":gr;}
  if((pz<0&&ziel<p)||(pz>0&&ziel>p)||(r.min&&p<r.min)){o.ziel=ziel;o.art=ziel<p?"runter":"rauf";o.grund=gr;}
  return o;}
/* Alles zusammen: freie Nächte, Vorschläge in Blöcken, zu kurze Lücken */
function auswerten(q){
  var r=regeln(q.regeln),tg=q.tage||{},bel=belegung(q.buchungen),gm=gefragteMonate(bel,q.heute),alt=(r.grundNeu||0)>(q.grundStand||0),na=[],bl=[],lue=[],cur=null,run=null;
  function ende(voll){if(run&&voll&&run.vorn&&run.n<run.min)lue.push(run);run=null;}
  Object.keys(tg).sort().forEach(function(s){if(s<q.heute)return;var t=tg[s];
    if(!t[2]||bel[s]){ende(true);na.push({d:s,zu:true,belegt:!!bel[s],p:t[0]});cur=null;return;}
    var x=nacht(s,t,r,q.heute,gm,alt);na.push(x);
    if(!run)run={von:s,n:0,min:0,vorn:!!bel[plus(s,-1)]||(na.length>1&&na[na.length-2].zu)};run.n++;run.bis=s;run.min=Math.max(run.min,t[1]||1);
    if(!x.art){cur=null;return;}
    if(cur&&plus(cur.bis,1)===s&&cur.p===x.p&&cur.ziel===x.ziel&&cur.grund===x.grund){cur.bis=s;cur.n++;}
    else{cur={von:s,bis:s,n:1,p:x.p,ziel:x.ziel,art:x.art,grund:x.grund,tage:x.tage};bl.push(cur);}});
  return {naechte:na,bloecke:bl,luecken:lue,gefragt:gm,regeln:r};}
window.FEWOP={STD:STD,FERN:FERN,regeln:regeln,ostern:ostern,feiertag:ft,langesWE:langesWE,wochenende:wochenende,stufe:stufe,auswerten:auswerten,plus:plus,abstand:abstand,belegung:belegung};
})();
