/* Haus → Technik → 🌡 Raumklima (KLIMA)
   Temperaturen der Hue-Bewegungsmelder. Die Werte schreibt ein Skript auf dem PC alle 15 Minuten in den Datenbereich „klima“
   (dokumente/werkzeug/cockpit_klima.py). Plan, Räume und Melder-Plätze stehen nur in den privaten Daten (data.plan) –
   hier im Code steht nichts über das Haus.

   Datenbereich klima:
     sensoren {sid:{name, bridge, c (°C zuletzt), t (ms)}}          ← PC
     werte    {"JJJJ-MM-TT":{sid:[24 Stundenwerte|null]}}           ← PC (letzte ~2 Monate)
     tage     {"JJJJ-MM-TT":{sid:[min,max,mittel]}}                  ← PC (älter)
     stand    ms der letzten Messung                                  ← PC
     plan     {etagen:[{id,name,w,h,raeume:[{n,x,y,w,h,aussen?}]}], plaetze:[{id,etage,x,y,name,label?,aussen?}], t}
     plaetze  {platzId:{sid,t}}   Zuordnung von Hand (sonst nach Namen)
     korr     {sid:{k,t}}         Korrektur in °C je Melder
     licht    {stand, lampen:[{n, raum, an, hell, bridge}]}   ← PC, nur der aktuelle Stand
   Je Melder zusätzlich (← PC): akku (%), akkuStatus (normal|low|critical), online, lux.
   Bewegung wird bewusst nicht gelesen (Treppenhaus und Ferienwohnung nutzen auch Mieter und Gäste). */
var KLIMA=(function(){
"use strict";
function blank(){return {sensoren:{},werte:{},tage:{},stand:0,plan:null,plaetze:{},korr:{},licht:{stand:0,lampen:[]},quelle:"pc"};}
function obj(x){return x&&typeof x==="object"&&!Array.isArray(x)?x:{};}
function norm(d){d=obj(d);var b=blank();Object.keys(b).forEach(function(k){if(d[k]!=null)b[k]=d[k];});
  ["sensoren","werte","tage","plaetze","korr"].forEach(function(k){b[k]=obj(b[k]);});b.stand=+b.stand||0;
  b.licht=obj(b.licht);b.licht.stand=+b.licht.stand||0;if(!Array.isArray(b.licht.lampen))b.licht.lampen=[];return b;}
function byT(a,b){var o=Object.assign({},a);Object.keys(b).forEach(function(k){if(!o[k]||(+(b[k]||{}).t||0)>=(+(o[k]||{}).t||0))o[k]=b[k];});return o;}
/* Zusammenführen: Messwerte vereinigen, sonst je Eintrag der neuere */
function merge(a,b){a=norm(a);b=norm(b);var o=norm(a);
  o.sensoren=byT(a.sensoren,b.sensoren);o.plaetze=byT(a.plaetze,b.plaetze);o.korr=byT(a.korr,b.korr);
  o.werte={};[a.werte,b.werte].forEach(function(w){Object.keys(w).forEach(function(tag){var z=o.werte[tag]=o.werte[tag]||{};
    Object.keys(w[tag]).forEach(function(sid){var r=w[tag][sid]||[],q=z[sid]||[];var n=[];for(var i=0;i<24;i++){var v=r[i]!=null?r[i]:q[i];n.push(v==null?null:v);}z[sid]=n;});});});
  o.tage=Object.assign({},a.tage);Object.keys(b.tage).forEach(function(tag){o.tage[tag]=Object.assign({},o.tage[tag]||{},b.tage[tag]);});
  Object.keys(o.tage).forEach(function(tag){if(o.werte[tag])delete o.tage[tag];});
  o.stand=Math.max(a.stand,b.stand);o.quelle=(b.stand>=a.stand?b:a).quelle;o.licht=b.licht.stand>=a.licht.stand?b.licht:a.licht;o.plan=(+((b.plan||{}).t)||0)>=(+((a.plan||{}).t)||0)?(b.plan||a.plan):a.plan;return o;}

function korr(d,sid){var k=d.korr[sid];return k&&isFinite(+k.k)?+k.k:0;}
/* Melder für einen Platz: Zuordnung von Hand, sonst gleicher Name */
function sensorFuer(d,p){var z=d.plaetze[p.id];if(z&&z.sid&&d.sensoren[z.sid])return z.sid;if(z&&z.sid==="")return null;
  var ids=Object.keys(d.sensoren),soll=String(p.name||"").trim().toLowerCase();for(var i=0;i<ids.length;i++)if(String(d.sensoren[ids[i]].name||"").trim().toLowerCase()===soll)return ids[i];return null;}   /* Hue-Namen haben manchmal ein Leerzeichen am Ende */
function plaetze(d){return d.plan&&Array.isArray(d.plan.plaetze)?d.plan.plaetze:[];}
/* aktueller Wert eines Platzes: {sid,name,c,t,alt(min)} */
function aktuell(d,p,jetzt){var sid=sensorFuer(d,p);if(!sid)return {sid:null};var s=d.sensoren[sid];
  return {sid:sid,name:s.name,c:s.c!=null?+s.c+korr(d,sid):null,t:+s.t||0,alt:s.t?Math.round(((jetzt||Date.now())-s.t)/60000):null};}
/* Melder, die keinem Platz zugeordnet sind */
function ohnePlatz(d){var belegt={};plaetze(d).forEach(function(p){var s=sensorFuer(d,p);if(s)belegt[s]=1;});
  return Object.keys(d.sensoren).filter(function(s){return !belegt[s];}).map(function(s){return {sid:s,name:d.sensoren[s].name};});}

/* Lampen je Hue-Raum: {raum:{an,n,lampen}} */
function lichtRaeume(d){var o={};(d.licht.lampen||[]).forEach(function(l){var k=l.raum||"ohne Raum",r=o[k]=o[k]||{an:0,n:0,lampen:[]};r.n++;if(l.an)r.an++;r.lampen.push(l);});return o;}
/* Licht in einem Raum des Plans: Hue-Räume aus r.hue (Liste), sonst gleicher Name (ohne Groß/klein) */
function planLicht(d,r){var lr=lichtRaeume(d),namen=(Array.isArray(r.hue)?r.hue:[r.n]).map(function(x){return String(x||"").toLowerCase();}),o={an:0,n:0};
  Object.keys(lr).forEach(function(k){if(namen.indexOf(k.toLowerCase())>-1){o.an+=lr[k].an;o.n+=lr[k].n;}});return o;}
function akkuNiedrig(s){return s&&((s.akku!=null&&+s.akku<=20)||s.akkuStatus==="low"||s.akkuStatus==="critical");}
/* Hinweise für die Startseite: schwache Batterie, Melder offline, keine Messung seit 24 Std. */
function hinweise(d,jetzt){jetzt=jetzt||Date.now();var out=[];if(!d||!d.stand)return out;
  var h=Math.round((jetzt-d.stand)/3600e3);if(h>=24)out.push({ic:"🌡",txt:"Raumklima: seit "+(h<48?h+" Std.":Math.round(h/24)+" Tagen")+" keine Messung",sub:d.quelle==="pi"?"Raspberry Pi prüfen: journalctl -u cockpit-dienst@klima":"PC aus oder Aufgabe „Cockpit Raumklima“ prüfen (klima.log)",prio:9});
  Object.keys(d.sensoren).forEach(function(sid){var s=d.sensoren[sid];
    if(akkuNiedrig(s)){var kr=s.akkuStatus==="critical"||(s.akku!=null&&+s.akku<=5);out.push({ic:"🔋",txt:"Melder „"+s.name+"“: Batterie "+(s.akku!=null?s.akku+" %":kr?"fast leer":"schwach"),sub:"Batterie im Melder tauschen",prio:kr?20:13,rot:kr});}
    if(s.online===false&&h<24)out.push({ic:"📡",txt:"Melder „"+s.name+"“ nicht erreichbar",sub:"Batterie oder Abstand zur Bridge prüfen",prio:12});});
  /* Wächter: Das Skript läuft, aber Melder einer Bridge liefern seit über 3 Std. nichts mehr (z. B. Bridge mit neuer IP-Adresse) */
  if(h<24){var weg={};Object.keys(d.sensoren).forEach(function(sid){var s=d.sensoren[sid];if(s&&+s.t>0&&d.stand-s.t>3*3600e3){var b=String(s.bridge||"").trim()||"?";(weg[b]=weg[b]||[]).push(s);}});
    Object.keys(weg).forEach(function(b){var l=weg[b],alt=Math.min.apply(null,l.map(function(s){return +s.t;})),dt=new Date(alt),
        seit=(jetzt-alt>20*3600e3?dt.getDate()+"."+(dt.getMonth()+1)+".":("0"+dt.getHours()).slice(-2)+":"+("0"+dt.getMinutes()).slice(-2)+" Uhr");
      out.push({ic:"🌡",txt:"Raumklima: "+(l.length===1?"Melder „"+l[0].name+"“ sendet":l.length+" Melder"+(b!=="?"?" der Bridge „"+b+"“":"")+" senden")+" seit "+seit+" nichts",
        sub:l.length>1?"Bridge erreichbar? Strom, Netzwerkkabel oder neue IP-Adresse prüfen (klima.log)":"Batterie oder Abstand zur Bridge prüfen",prio:jetzt-alt>24*3600e3?8.8:11,rot:jetzt-alt>24*3600e3});});}
  return out;}
function isoTag(t){var d=new Date(t);return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);}
/* Stundenreihe der letzten n Stunden bis jetzt: [{t,v}] */
function stunden(d,sid,n,jetzt){jetzt=jetzt||Date.now();var out=[],k=korr(d,sid),h0=new Date(jetzt);h0.setMinutes(0,0,0);
  for(var i=n-1;i>=0;i--){var t=h0.getTime()-i*3600e3,dt=new Date(t),r=(d.werte[isoTag(t)]||{})[sid],v=r?r[dt.getHours()]:null;out.push({t:t,v:v==null?null:+v+k});}return out;}
/* Tagesreihe der letzten n Tage: [{tag,mi,ma,av}] aus Stundenwerten bzw. Tageswerten */
function tage(d,sid,n,jetzt){jetzt=jetzt||Date.now();var out=[],k=korr(d,sid);
  for(var i=n-1;i>=0;i--){var tag=isoTag(jetzt-i*864e5),r=(d.werte[tag]||{})[sid],x=null;
    if(r){var v=r.filter(function(y){return y!=null;});if(v.length)x=[Math.min.apply(null,v),Math.max.apply(null,v),v.reduce(function(s,y){return s+y;},0)/v.length];}
    else if((d.tage[tag]||{})[sid])x=d.tage[tag][sid];
    out.push({tag:tag,mi:x?x[0]+k:null,ma:x?x[1]+k:null,av:x?x[2]+k:null});}return out;}
/* heute: min/max */
function heute(d,sid,jetzt){var t=tage(d,sid,1,jetzt)[0];return t;}

/* Farbe nach Temperatur */
function farbe(c){if(c==null)return "#5c6b88";var s=[[-10,"#6366f1"],[0,"#3b82f6"],[8,"#06b6d4"],[15,"#14b8a6"],[19,"#22c55e"],[22,"#eab308"],[25,"#f97316"],[30,"#ef4444"]];
  for(var i=s.length-1;i>=0;i--)if(c>=s[i][0])return s[i][1];return s[0][1];}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function n1(v){return v==null?"–":(Math.round(v*10)/10).toLocaleString("de-DE",{minimumFractionDigits:1,maximumFractionDigits:1});}

/* Grundriss einer Etage als SVG; Melder antippbar über onTap(platzId) als Funktionsname; o.ohneMelder = nur Räume */
function planSvg(d,e,o){o=o||{};var pad=1.6,W=e.w+2*pad,H=e.h+2*pad,jetzt=o.jetzt||Date.now();
  var s='<svg viewBox="'+(-pad)+" "+(-pad)+" "+W+" "+H+'" width="100%" style="display:block;touch-action:manipulation" role="img" aria-label="'+esc(e.name)+'">';
  (e.raeume||[]).slice().sort(function(a,b){return (b.aussen?1:0)-(a.aussen?1:0);}).forEach(function(r){var au=!!r.aussen;   /* Außenflächen zuerst, Wände liegen darüber */
    s+='<rect x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'" rx="0" fill="'+(au?"rgba(34,197,94,.06)":"rgba(148,163,184,.08)")+'" stroke="'+(au?"rgba(34,197,94,.35)":"rgba(148,163,184,.55)")+'" stroke-width="'+(au?0.05:0.08)+'"'+(au?' stroke-dasharray="0.25 0.2"':"")+"/>";
    if(r.n)s+='<text x="'+(r.x+r.w/2)+'" y="'+(r.y+(r.ly!=null?r.ly:r.h/2)+0.15)+'" font-size="'+(r.fs||0.42)+'" fill="rgba(203,213,225,.55)" text-anchor="middle">'+esc(r.n)+"</text>";
    var li=planLicht(d,r);if(li.an)s+='<text x="'+(r.x+r.w-0.25)+'" y="'+(r.y+0.62)+'" font-size="0.5" text-anchor="end"><title>'+esc(li.an+" von "+li.n+" Lampen an")+"</title>💡</text>";});
  if(!o.ohneMelder)plaetze(d).filter(function(p){return p.etage===e.id;}).forEach(function(p){var a=aktuell(d,p,jetzt),c=a.c,alt=a.alt!=null&&a.alt>180,sel=o.sel===p.id;
    var col=farbe(c),r=0.62,sn=a.sid&&d.sensoren[a.sid],R=r+0.2,tt=ringTitel(sn);
    s+='<g style="cursor:pointer" onclick="'+(o.onTap||"")+"('"+esc(p.id)+"')\">"+(tt?"<title>"+esc(tt)+"</title>":"")+
      (sel?'<circle cx="'+p.x+'" cy="'+p.y+'" r="'+(R+0.24)+'" fill="none" stroke="#fff" stroke-width="0.07"/>':"")+ringSvg(p.x,p.y,R,sn)+
      '<circle cx="'+p.x+'" cy="'+p.y+'" r="'+r+'" fill="'+col+'" fill-opacity="'+(alt||c==null?0.35:0.92)+'" stroke="'+(p.aussen?"#e2e8f0":"rgba(15,23,42,.6)")+'" stroke-width="0.06"'+(p.aussen?' stroke-dasharray="0.18 0.12"':"")+"/>"+
      '<text x="'+p.x+'" y="'+(p.y+0.17)+'" font-size="0.46" font-weight="700" fill="#0b1220" text-anchor="middle">'+(c==null?"?":Math.round(c))+"°</text>"+
      '<text x="'+p.x+'" y="'+(p.y+R+0.48)+'" font-size="0.36" fill="rgba(226,232,240,.85)" text-anchor="middle">'+esc(p.label||a.name||p.name)+"</text>"+
      (sn&&sn.online===false?'<text x="'+(p.x+R*0.75)+'" y="'+(p.y-R*0.6)+'" font-size="0.42">⚠</text>':akkuNiedrig(sn)?'<text x="'+(p.x+R*0.7)+'" y="'+(p.y-R*0.6)+'" font-size="0.42">🔋</text>':"")+"</g>";});
  /* o.extra: weitere Ebene (z. B. Netzwerk-Geräte) in denselben Koordinaten */
  return s+(o.extra||"")+"</svg>";}

/* Ring um den Temperaturkreis: links Batterie (grün→rot, grau = leer), rechts Helligkeit (violett, log. bis 10.000 lx).
   Beide Hälften füllen sich von unten nach oben. */
function luxAnteil(lx){return lx==null||!(lx>0)?0:Math.min(1,Math.log(1+lx)/Math.log(10001));}
function akkuFarbe(a){return "hsl("+Math.round(120*Math.max(0,Math.min(100,a))/100)+",80%,50%)";}
function ringSvg(cx,cy,R,sn){if(!sn)return "";var g=5,w=0.15;
  function pt(w0){var r=w0*Math.PI/180;return (cx+R*Math.cos(r)).toFixed(3)+" "+(cy+R*Math.sin(r)).toFixed(3);}
  function bogen(a0,a1,f,col,op){return '<path d="M'+pt(a0)+" A"+R+" "+R+" 0 0 "+(a1>a0?1:0)+" "+pt(a1)+'" fill="none" stroke="'+col+'" stroke-width="'+w+'" stroke-linecap="round"'+(op?' stroke-opacity="'+op+'"':"")+"/>";}
  var s=bogen(90+g,270-g,1,"#64748b",0.45)+bogen(90-g,-90+g,1,"#64748b",0.45);
  var a=sn.akku;if(a!=null&&a>0)s+=bogen(90+g,90+g+(180-2*g)*Math.min(100,a)/100,1,akkuFarbe(a));
  var f=luxAnteil(sn.lux);if(f>0.01)s+=bogen(90-g,90-g-(180-2*g)*f,1,"#e879f9");
  return s;}
function ringTitel(sn){if(!sn)return "";var t=[];if(sn.akku!=null)t.push("Batterie "+Math.round(sn.akku)+" %");if(sn.lux!=null)t.push("Helligkeit "+Math.round(sn.lux).toLocaleString("de-DE")+" lx");return t.join(" · ");}

/* Linien-Diagramm für eine oder mehrere Reihen [{name,farbe,punkte:[{t,v}]}] */
function chart(reihen,o){o=o||{};var W=340,H=o.h||190,pL=34,pR=10,pT=12,pB=26;
  var alle=[];reihen.forEach(function(r){r.punkte.forEach(function(p){if(p.v!=null)alle.push(p.v);});});
  if(!alle.length)return '<div class="small muted">Für diesen Zeitraum gibt es noch keine Messwerte.</div>';
  var mn=Math.floor(Math.min.apply(null,alle)-1),mx=Math.ceil(Math.max.apply(null,alle)+1),st=mx-mn>20?5:mx-mn>8?2:1;mn=Math.floor(mn/st)*st;mx=Math.ceil(mx/st)*st;
  var n=reihen[0].punkte.length,iW=W-pL-pR,iH=H-pT-pB;function x(i){return pL+(n<2?iW/2:iW*i/(n-1));}function y(v){return pT+iH*(1-(v-mn)/(mx-mn));}
  var s='<svg viewBox="0 0 '+W+" "+H+'" width="100%" role="img">';
  for(var g=mn;g<=mx+1e-9;g+=st){var gy=y(g);s+='<line x1="'+pL+'" y1="'+gy+'" x2="'+(W-pR)+'" y2="'+gy+'" stroke="#1e2a4a" stroke-dasharray="3 3"/><text x="'+(pL-4)+'" y="'+(gy+3)+'" fill="#5c7aaa" font-size="9" text-anchor="end">'+g+"°</text>";}
  if(mn<0&&mx>0)s+='<line x1="'+pL+'" y1="'+y(0)+'" x2="'+(W-pR)+'" y2="'+y(0)+'" stroke="#3b82f6" stroke-opacity=".5"/>';
  reihen.forEach(function(r){var dd="",on=false;r.punkte.forEach(function(p,i){if(p.v==null){on=false;return;}dd+=(on?" L":" M")+x(i).toFixed(1)+" "+y(p.v).toFixed(1);on=true;});
    s+='<path d="'+dd+'" fill="none" stroke="'+r.farbe+'" stroke-width="'+(r.dick||2)+'"'+(r.gestrichelt?' stroke-dasharray="4 3"':"")+' stroke-linejoin="round"/>';
    var last=null;r.punkte.forEach(function(p,i){if(p.v!=null)last=i;});if(last!=null&&n<=40)s+='<circle cx="'+x(last)+'" cy="'+y(r.punkte[last].v)+'" r="2.6" fill="'+r.farbe+'"/>';});
  var lab=o.label||function(t){return "";},every=Math.max(1,Math.ceil(n/6));
  for(var i=0;i<n;i+=every)s+='<text x="'+x(i)+'" y="'+(H-8)+'" fill="#5c7aaa" font-size="9" text-anchor="'+(i===0?"start":"middle")+'">'+esc(lab(reihen[0].punkte[i].t,i))+"</text>";
  return s+"</svg>";}

return {lichtRaeume:lichtRaeume,planLicht:planLicht,akkuNiedrig:akkuNiedrig,ringSvg:ringSvg,luxAnteil:luxAnteil,akkuFarbe:akkuFarbe,hinweise:hinweise,blank:blank,norm:norm,merge:merge,sensorFuer:sensorFuer,plaetze:plaetze,aktuell:aktuell,ohnePlatz:ohnePlatz,stunden:stunden,tage:tage,heute:heute,
  korr:korr,farbe:farbe,planSvg:planSvg,chart:chart,n1:n1,isoTag:isoTag};
})();
if(typeof module!=="undefined")module.exports=KLIMA;
