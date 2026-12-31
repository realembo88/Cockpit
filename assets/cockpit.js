/* Cockpit – gemeinsames Modul: Sync (GitHub), Hilfsfunktionen, Diagramme, Kopfzeile
   Speicherziel ist austauschbar (später z. B. Raspberry Pi) – siehe Backend-Abschnitt. */
(function(){
"use strict";

/* Eigenständige Apps (z. B. sport/) setzen vorab window.COCKPIT_NS + COCKPIT_LOCAL_ONLY:
   eigener Speicherbereich, kein Sync – alles bleibt auf dem Gerät. */
var NS = window.COCKPIT_NS || "cockpit";
var LOCAL_ONLY = !!window.COCKPIT_LOCAL_ONLY;
/* lokale Apps mit PIN-Sperre (z. B. haushaltsbuch/): COCKPIT_PIN = true; Titel für den Sperrbildschirm: COCKPIT_TITLE */
var LOCAL_PIN = !!window.COCKPIT_PIN, APP_TITLE = window.COCKPIT_TITLE || "Cockpit";
var CFG_KEY = "cockpit:config";
var LOCAL_PREFIX = NS+":data:";
var SHA_PREFIX = NS+":sha:";
var LASTBK_KEY = NS+":lastBackup";

/* ---------------- Offline: Service Worker ---------------- */
(function(){try{
  var me=document.currentScript&&document.currentScript.src;
  if(!me||!("serviceWorker" in navigator)||!window.isSecureContext)return;
  var root=me.replace(/assets\/cockpit\.js(\?.*)?$/,"");
  window.addEventListener("load",function(){navigator.serviceWorker.register(root+"sw.js",{scope:root}).catch(function(){});});
}catch(e){}})();

/* ---------------- Hilfsfunktionen ---------------- */
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function num(n,d){d=(d==null?1:d);if(n==null||isNaN(n))return "–";return Number(n).toLocaleString("de-DE",{minimumFractionDigits:d,maximumFractionDigits:d});}
function eurRaw(n,d){if(n==null||isNaN(n))return "–";return Number(n).toLocaleString("de-DE",{minimumFractionDigits:d==null?2:d,maximumFractionDigits:d==null?2:d})+" €";}
/* ---------- Diskretionsmodus: Geldbeträge ausblenden (Standard), pro Gerät gemerkt ---------- */
var PRIV_KEY="cockpit:privacy",MASK="•••";
/* gilt nur für die laufende Sitzung – bei jedem Start ist der Modus wieder aktiv */
var PRIV_DEFAULT = window.COCKPIT_PRIV_DEFAULT!==false;
function priv(){try{var v=sessionStorage.getItem(PRIV_KEY);return v===null?PRIV_DEFAULT:v==="1";}catch(e){return PRIV_DEFAULT;}}
function setPriv(b){try{sessionStorage.setItem(PRIV_KEY,b?"1":"0");localStorage.removeItem(PRIV_KEY);}catch(e){}
  document.documentElement.classList.toggle("priv",!!b);
  var el=document.getElementById("cp-eye");if(el){el.textContent=b?"🙈":"👁";el.title=b?"Beträge anzeigen":"Beträge ausblenden";}
  window.dispatchEvent(new CustomEvent("cockpit:priv",{detail:!!b}));}
function togglePriv(){setPriv(!priv());}
/* Euro-Betrag – im Diskretionsmodus maskiert */
function eur(n,d){if(n==null||isNaN(n))return "–";return priv()?MASK+"\u00a0€":eurRaw(n,d);}
/* bereits fertige Texte (z. B. Kachel-Zusammenfassungen) nachträglich maskieren */
function maskText(t){if(!priv()||t==null)return t;return String(t).replace(/[+−\-]?\d[\d.,]*(\s|\u202f|\u00a0)?€/g,MASK+"\u00a0€");}
function eyeButton(){var p=priv();return '<button id="cp-eye" class="eye" onclick="Cockpit.togglePriv()" title="'+(p?"Beträge anzeigen":"Beträge ausblenden")+'" aria-label="Beträge ein- oder ausblenden">'+(p?"🙈":"👁")+'</button>';}
try{document.documentElement.classList.toggle("priv",priv());}catch(e){}

/* ---------- Sperre ----------
   a) Cockpit-PIN (pro Gerät): nur ein gesalzener PBKDF2-Hash liegt im Browser.
   b) alternativ Gerätesperre per WebAuthn (PIN/Fingerabdruck des Geräts).
   Entsperrt gilt je Browser-Sitzung; automatisch wieder gesperrt nach X Minuten ohne Bedienung oder im Hintergrund.
   Eigenständige Apps ohne Sync (sport/) bleiben ohne Sperre. */
var lockKeys=null,LOCK_KEY=NS+":lock",PIN_KEY=NS+":pin",FAIL_KEY=NS+":pinFail",UNL_KEY=NS+":unlocked",HID_KEY=NS+":hiddenAt",ACT_KEY=NS+":aktiv";
function lockCfg(){try{return JSON.parse(localStorage.getItem(LOCK_KEY))||null;}catch(e){return null;}}
function pinCfg(){try{return JSON.parse(localStorage.getItem(PIN_KEY))||null;}catch(e){return null;}}
function lockAktiv(){return (!LOCAL_ONLY||LOCAL_PIN)&&!!(pinCfg()||lockCfg());}
function relockMs(){var p=pinCfg();return ((p&&+p.min)||5)*60000;}
function lockSupported(){return !!(window.PublicKeyCredential&&navigator.credentials&&window.isSecureContext);}
function pinSupported(){return !!(window.crypto&&crypto.subtle&&window.isSecureContext);}
function rnd(n){var a=new Uint8Array(n);crypto.getRandomValues(a);return a;}
function b64u(buf){var s="",b=new Uint8Array(buf);for(var i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
function unb64u(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";var b=atob(s),a=new Uint8Array(b.length);for(var i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a;}
function isUnlocked(){try{return sessionStorage.getItem(UNL_KEY)==="1";}catch(e){return false;}}
function markUnlocked(){try{sessionStorage.setItem(UNL_KEY,"1");sessionStorage.setItem(ACT_KEY,String(Date.now()));sessionStorage.removeItem(NS+":sperreFaellig");}catch(e){}}
/* --- PIN --- */
function pinHash(pin,salt,it){return crypto.subtle.importKey("raw",new TextEncoder().encode(String(pin)),"PBKDF2",false,["deriveBits"])
  .then(function(k){return crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:salt,iterations:it},k,256);}).then(b64u);}
function pinOk(pin){return /^\d{4,8}$/.test(String(pin||""));}
function pinSet(pin,min){if(!pinSupported())return Promise.reject(new Error("Dieser Browser unterstützt die PIN-Sperre nicht."));
  if(!pinOk(pin))return Promise.reject(new Error("Die PIN muss aus 4 bis 8 Ziffern bestehen."));
  var salt=rnd(16),it=150000,old=pinCfg();
  return pinHash(pin,salt,it).then(function(h){localStorage.setItem(PIN_KEY,JSON.stringify({s:b64u(salt),h:h,it:it,n:String(pin).length,min:+min||(old&&old.min)||5,created:Date.now()}));
    localStorage.removeItem(FAIL_KEY);markUnlocked();return true;});}
function pinCheck(pin){var c=pinCfg();if(!c)return Promise.resolve(true);return pinHash(pin,unb64u(c.s),c.it).then(function(h){return h===c.h;});}
function pinRemove(pin){return pinCheck(pin).then(function(ok){if(!ok)throw new Error("PIN falsch.");localStorage.removeItem(PIN_KEY);localStorage.removeItem(FAIL_KEY);return true;});}
function pinMinuten(min){var c=pinCfg();if(!c)return;c.min=+min||5;localStorage.setItem(PIN_KEY,JSON.stringify(c));}
function failState(){try{return JSON.parse(localStorage.getItem(FAIL_KEY))||{n:0,until:0};}catch(e){return {n:0,until:0};}}
/* --- Gerätesperre (WebAuthn) --- */
function lockEnable(){
  if(!lockSupported())return Promise.reject(new Error("Dieser Browser unterstützt die Gerätesperre nicht."));
  return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(function(ok){
    if(!ok)throw new Error("Auf diesem Gerät ist keine Displaysperre (PIN, Fingerabdruck oder Gesicht) für den Browser verfügbar.");
    return navigator.credentials.create({publicKey:{rp:{name:"Cockpit"},user:{id:rnd(16),name:"cockpit",displayName:"Cockpit"},challenge:rnd(32),
      pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],timeout:60000,attestation:"none",
      authenticatorSelection:{authenticatorAttachment:"platform",userVerification:"required",residentKey:"discouraged"}}});
  }).then(function(cred){localStorage.setItem(LOCK_KEY,JSON.stringify({id:b64u(cred.rawId),created:Date.now()}));markUnlocked();return true;});
}
function lockDisable(){try{localStorage.removeItem(LOCK_KEY);}catch(e){}}
function unlockDevice(){
  var c=lockCfg();if(!c)return Promise.resolve(true);
  return navigator.credentials.get({publicKey:{challenge:rnd(32),timeout:60000,userVerification:"required",allowCredentials:[{type:"public-key",id:unb64u(c.id)}]}})
    .then(function(a){if(!a)throw new Error("abgebrochen");markUnlocked();hideLock();return true;});
}
/* --- Sperrbildschirm --- */
function showLock(){
  document.documentElement.classList.add("locked");
  var ov=document.getElementById("cp-lock");
  if(!ov){ov=document.createElement("div");ov.id="cp-lock";(document.body||document.documentElement).appendChild(ov);}
  var p=pinCfg();
  if(p){
    ov.innerHTML='<div class="lk"><div class="lk-ic">🔒</div><h2>'+esc(APP_TITLE)+' gesperrt</h2><p>PIN eingeben</p>'+
      '<div class="lk-dots" id="cp-dots">'+new Array(p.n+1).join("<i></i>")+'</div>'+
      '<div class="lk-pad">'+[1,2,3,4,5,6,7,8,9,"",0,"⌫"].map(function(k){return k===""?"<span></span>":'<button type="button" data-k="'+k+'">'+k+"</button>";}).join("")+"</div>"+
      '<div class="lk-err" id="cp-lock-err"></div>'+
      '<p class="lk-help">'+(LOCAL_ONLY?(/Android/i.test(navigator.userAgent)?"PIN vergessen? Dann bleibt nur, in Chrome die Daten dieser Website zu löschen (⋮ → Einstellungen → Website-Einstellungen → Alle Websites) und die letzte Sicherungsdatei einzulesen.":"PIN vergessen? Dann bleibt nur, die App vom Home-Bildschirm zu löschen, neu zu installieren und die letzte Sicherungsdatei einzulesen."):"PIN vergessen? Website-Daten des Cockpits im Browser löschen und die Sync neu einrichten – deine Daten liegen weiter im privaten Daten-Repo.")+'</p></div>';
    var inp={value:""},busy=false;
    var paint=function(){var d=document.querySelectorAll("#cp-dots i");for(var i=0;i<d.length;i++)d[i].className=i<inp.value.length?"on":"";};
    var go=function(){var f=failState(),err=document.getElementById("cp-lock-err");if(busy)return;
      if(f.until>Date.now()){err.textContent="Zu viele Fehlversuche – bitte "+Math.ceil((f.until-Date.now())/1000)+" s warten.";inp.value="";paint();return;}
      var v=inp.value;busy=true;
      pinCheck(v).then(function(ok){busy=false;inp.value="";paint();
        if(ok){localStorage.removeItem(FAIL_KEY);markUnlocked();hideLock();return;}
        f.n=(f.n||0)+1;if(f.n>=5)f.until=Date.now()+Math.min(900,30*Math.pow(2,f.n-5))*1000;localStorage.setItem(FAIL_KEY,JSON.stringify(f));
        err.textContent="PIN falsch"+(f.n>=5?" – nächster Versuch in "+Math.round((f.until-Date.now())/1000)+" s":"");
        var lk=ov.querySelector(".lk");if(lk){lk.classList.remove("wackel");void lk.offsetWidth;lk.classList.add("wackel");}});};
    var tippe=function(k){if(busy)return;if(k==="⌫")inp.value=inp.value.slice(0,-1);else if(/^\d$/.test(k)&&inp.value.length<p.n)inp.value+=k;paint();if(inp.value.length===p.n)go();};
    ov.querySelector(".lk-pad").addEventListener("click",function(e){var k=e.target&&e.target.getAttribute("data-k");if(k!=null)tippe(k);});
    /* Tastatur am PC – unabhängig davon, welches Element den Fokus hat */
    if(lockKeys)document.removeEventListener("keydown",lockKeys,true);
    lockKeys=function(e){if(!document.getElementById("cp-lock"))return;if(/^\d$/.test(e.key))tippe(e.key);else if(e.key==="Backspace")tippe("⌫");else if(e.key==="Enter"&&inp.value.length>=4)go();else return;e.preventDefault();e.stopPropagation();};
    document.addEventListener("keydown",lockKeys,true);
    return;
  }
  ov.innerHTML='<div class="lk"><div class="lk-ic">🔒</div><h2>'+esc(APP_TITLE)+' gesperrt</h2><p>Bestätige mit PIN, Fingerabdruck oder Gesicht deines Geräts.</p>'+
    '<button class="btn" id="cp-unlock">Entsperren</button><div class="lk-err" id="cp-lock-err"></div>'+
    '<p class="lk-help">Gerät neu oder Entsperren klappt dauerhaft nicht? Website-Daten des Cockpits im Browser löschen und die Sync neu einrichten.</p></div>';
  document.getElementById("cp-unlock").onclick=tryUnlock;
}
function hideLock(){document.documentElement.classList.remove("locked");var ov=document.getElementById("cp-lock");if(ov)ov.remove();
  try{window.dispatchEvent(new CustomEvent("cockpit:unlocked"));}catch(e){}}
function tryUnlock(){var e=document.getElementById("cp-lock-err");if(e)e.textContent="";
  unlockDevice().catch(function(err){if(e)e.textContent=(err&&err.name==="NotAllowedError")?"Abgebrochen oder nicht bestätigt – bitte erneut versuchen.":"Entsperren nicht möglich: "+(err&&err.message||err);});}
function lockNow(){try{sessionStorage.removeItem(UNL_KEY);sessionStorage.removeItem(DUE_KEY);}catch(e){}guard();}
/* Sperre aussetzen (z. B. Training/HIIT): eine Seite meldet per lockPause(fn), dass gerade nicht automatisch gesperrt werden soll.
   Wäre die Sperre fällig gewesen, wird das gemerkt – die nächste Seite ohne Aussetzen fragt dann nach der PIN. */
var DUE_KEY=NS+":sperreFaellig",lockPauseFn=null;
function lockPause(fn){lockPauseFn=fn||null;}
function paused(){try{return typeof lockPauseFn==="function"?!!lockPauseFn():!!lockPauseFn;}catch(e){return false;}}
function setDue(){try{sessionStorage.setItem(DUE_KEY,"1");}catch(e){}}
function isDue(){try{return sessionStorage.getItem(DUE_KEY)==="1";}catch(e){return false;}}
/* Bedienung jetzt (z. B. Ende eines HIIT-Trainings): die Wartezeit bis zur Sperre beginnt neu */
function lockTouch(){try{sessionStorage.removeItem(DUE_KEY);sessionStorage.setItem(ACT_KEY,String(Date.now()));}catch(e){}actT=Date.now();}
function guard(){
  if(!lockAktiv())return;
  if(isUnlocked()&&isDue()&&!paused()){try{sessionStorage.removeItem(UNL_KEY);sessionStorage.removeItem(DUE_KEY);}catch(e){}}
  if(isUnlocked())return;
  showLock();
  if(!pinCfg())setTimeout(function(){if(document.visibilityState==="visible")tryUnlock();},300);
}
/* Bedienung merken; nach X Minuten ohne Bedienung oder im Hintergrund wieder sperren */
var actT=0;
function aktiv(){var n=Date.now();if(n-actT<15000)return;actT=n;try{sessionStorage.setItem(ACT_KEY,String(n));}catch(e){}}
["pointerdown","keydown","touchstart","wheel"].forEach(function(ev){window.addEventListener(ev,aktiv,{passive:true,capture:true});});
setInterval(function(){if(!lockAktiv()||!isUnlocked()||document.hidden)return;var a=+(sessionStorage.getItem(ACT_KEY)||0);
  if(a&&Date.now()-a>relockMs()){if(paused())setDue();else lockNow();}},20000);
document.addEventListener("visibilitychange",function(){
  if(!lockAktiv())return;
  try{if(document.hidden){sessionStorage.setItem(HID_KEY,String(Date.now()));return;}
    var h=+sessionStorage.getItem(HID_KEY)||0;if(h&&Date.now()-h>relockMs()){if(paused())setDue();else sessionStorage.removeItem(UNL_KEY);}else aktiv();guard();}catch(e){}
});
if(lockAktiv()&&!isUnlocked())document.documentElement.classList.add("locked");
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",guard);else guard();
function int(n){return (n==null||isNaN(n))?"–":Math.round(n).toLocaleString("de-DE");}
/* Zahl aus einer Eingabe lesen – deutsche Schreibweise: Komma = Dezimalzeichen, Punkt = Tausenderpunkt.
   "1.500" → 1500 · "1.234.567" → 1234567 · "1.500,50" → 1500,5 · "12,5" → 12,5.
   Ein Punkt ohne Dreiergruppe dahinter ("12.5", "0.125", "1500.75") bleibt Dezimalpunkt.
   Vorbelegte Felder deshalb immer mit Komma füllen (String(n).replace(".",",")) – sonst würde aus 1.234 beim Speichern 1234. */
function parseNum(v){if(v==null)return NaN;if(typeof v==="number")return v;var s=String(v).trim().replace(/[\s€]/g,"");
  if(s.indexOf(",")>-1)s=s.replace(/\./g,"").replace(",",".");
  else if(/^[-+]?[1-9]\d{0,2}(\.\d{3})+$/.test(s))s=s.replace(/\./g,"");
  return parseFloat(s);}
/* Kalendertag in Ortszeit als JJJJ-MM-TT. (toISOString() rechnet in Weltzeit – kurz nach Mitternacht wäre das noch der Vortag.)
   isoTag() = heute · isoTag(zeitstempel|Date) = Tag dieses Zeitpunkts */
function isoTag(t){var d=t==null?new Date():new Date(t);if(isNaN(d))return "";return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);}
function today(){return isoTag();}
function lsGet(k){try{var v=localStorage.getItem(k);return v==null?null:JSON.parse(v);}catch(e){return null;}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){return false;}}

/* ---------------- Konfiguration ---------------- */
var DEFAULT_CFG = {backend:"github", owner:"realembo88", repo:"cockpit-daten", branch:"main", folder:"", token:""};
function getConfig(){var c=lsGet(CFG_KEY)||{};var o={};for(var k in DEFAULT_CFG)o[k]=(c[k]!=null?c[k]:DEFAULT_CFG[k]);return o;}
function setConfig(c){var cur=getConfig();for(var k in c)cur[k]=c[k];lsSet(CFG_KEY,cur);}
function configured(){if(LOCAL_ONLY)return false;var c=getConfig();return !!(c.owner&&c.repo&&c.token);}

/* ---------------- Status ---------------- */
var status={state:"idle",msg:""}; var listeners=[];
function setStatus(state,msg){status={state:state,msg:msg||""};listeners.forEach(function(f){try{f(status);}catch(e){}});paintStatus();}
function onStatus(f){listeners.push(f);}
function statusLabel(){
  if(LOCAL_ONLY)return {cls:"ok",txt:navigator.onLine===false?"Offline · auf dem Gerät":"Auf diesem Gerät"};
  if(!configured())return {cls:"",txt:"Nur lokal"};
  if(navigator.onLine===false)return {cls:"busy",txt:"Offline · sendet später"};
  switch(status.state){
    case "busy":return {cls:"busy",txt:"Sync…"};
    case "ok":return speicherVoll?{cls:"busy",txt:"Synchron · Gerätespeicher voll"}:{cls:"ok",txt:"Synchron"};
    case "err":return {cls:"err",txt:status.msg||"Fehler"};
    default:return {cls:"",txt:"Bereit"};
  }
}
function paintStatus(){var el=document.getElementById("cp-sync");if(!el)return;var s=statusLabel();el.className="sync "+s.cls;el.innerHTML="<i></i>"+esc(s.txt);el.title=status.msg||"";}

/* ---------------- Base64 (UTF-8, auch für große Dateien) ---------------- */
function b64enc(str){var bytes=new TextEncoder().encode(str);var bin="";var CH=0x8000;for(var i=0;i<bytes.length;i+=CH)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+CH));return btoa(bin);}
function b64dec(b64){var bin=atob(String(b64).replace(/\s/g,""));var bytes=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new TextDecoder().decode(bytes);}

/* ---------------- Backend: GitHub ---------------- */
var GitHub = {
  url:function(file){var c=getConfig();var path=(c.folder?c.folder.replace(/\/+$/,"")+"/":"")+file;
    return "https://api.github.com/repos/"+encodeURIComponent(c.owner)+"/"+encodeURIComponent(c.repo)+"/contents/"+path.split("/").map(encodeURIComponent).join("/");},
  headers:function(accept){return {"Authorization":"Bearer "+getConfig().token,"Accept":accept||"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};},
  err:function(r){if(r.status===401)return "Token ungültig";if(r.status===403)return "Keine Berechtigung";if(r.status===404)return "Repo nicht gefunden";return "Fehler "+r.status;},
  /* liefert {text, sha} oder null wenn Datei nicht existiert */
  read:function(file){
    var self=this,c=getConfig(),u=this.url(file)+"?ref="+encodeURIComponent(c.branch);
    return fetch(u,{headers:this.headers(),cache:"no-store"}).then(function(r){
      if(r.status===404)return null;
      if(!r.ok)throw new Error(self.err(r));
      return r.json().then(function(meta){
        if(meta.content&&meta.encoding==="base64")return {text:b64dec(meta.content),sha:meta.sha};
        // große Dateien (>1 MB): Rohinhalt separat laden
        return fetch(u,{headers:self.headers("application/vnd.github.raw+json"),cache:"no-store"}).then(function(r2){
          if(!r2.ok)throw new Error(self.err(r2));return r2.text().then(function(t){return {text:t,sha:meta.sha};});});
      });
    });
  },
  write:function(file,text,sha){
    var self=this,c=getConfig();
    var body={message:"Cockpit: "+file+" aktualisiert",content:b64enc(text),branch:c.branch};
    if(sha)body.sha=sha;
    return fetch(this.url(file),{method:"PUT",headers:Object.assign({"Content-Type":"application/json"},this.headers()),body:JSON.stringify(body)})
      .then(function(r){
        if(r.status===409||r.status===422){var e=new Error("conflict");e.conflict=true;throw e;}
        if(!r.ok)throw new Error(self.err(r));
        return r.json().then(function(j){return j.content.sha;});
      });
  }
};
GitHub.history=function(file,n){
  var c=getConfig(),u="https://api.github.com/repos/"+encodeURIComponent(c.owner)+"/"+encodeURIComponent(c.repo)+"/commits?path="+encodeURIComponent((c.folder?c.folder.replace(/\/+$/,"")+"/":"")+file)+"&sha="+encodeURIComponent(c.branch)+"&per_page="+(n||40);
  return fetch(u,{headers:GitHub.headers(),cache:"no-store"}).then(function(r){if(!r.ok)throw new Error(GitHub.err(r));return r.json();})
    .then(function(a){return a.map(function(x){return {sha:x.sha,date:x.commit&&x.commit.committer&&x.commit.committer.date};});});
};
GitHub.readAt=function(file,sha){
  var u=GitHub.url(file)+"?ref="+encodeURIComponent(sha);
  return fetch(u,{headers:GitHub.headers(),cache:"no-store"}).then(function(r){if(!r.ok)throw new Error(GitHub.err(r));return r.json();}).then(function(meta){
    if(meta.content&&meta.encoding==="base64")return b64dec(meta.content);
    return fetch(u,{headers:GitHub.headers("application/vnd.github.raw+json"),cache:"no-store"}).then(function(r2){return r2.text();});
  }).then(function(t){var o=JSON.parse(t);return o&&o.data!==undefined?o.data:o;});
};
function backend(){return GitHub;}
function versions(area,n){if(!configured())return Promise.reject(new Error("Sync nicht eingerichtet"));return backend().history(area+".json",n);}
function versionAt(area,sha){return backend().readAt(area+".json",sha);} /* hier später: Raspberry-Pi-Backend einhängen */

/* ---------------- Datenspeicher pro Bereich ---------------- */
/* Lokal:  cockpit:data:<bereich> = {updatedAt, data}
   Remote: <bereich>.json         = {schema, bereich, updatedAt, data} */
/* Bereichsdaten: Browser-Speicher plus Kopie im Arbeitsspeicher. Ist der Browser-Speicher voll (v. a. am Handy),
   werden erst die Sicherungskopien anderer Bereiche geräumt (der Stand liegt ohnehin auf GitHub, mit Versionen);
   klappt es dann immer noch nicht, arbeitet die Seite mit der Kopie im Arbeitsspeicher weiter und meldet das. */
var memRec={},speicherVoll=false;
/* Große Bereiche (Finanzen, Dokumente …) liegen verlustfrei gepackt im Browser-Speicher (rund 85 % kleiner).
   Kennung am Anfang: PACK. Eigenständige lokale Apps bleiben ungepackt. */
var PACK="\u0001P1:",PACK_AB=100000,entp={};
function pack(s){
  var n=s.length,H=65536,tab=new Int32Array(H).fill(-1),out=[],buf="",i=0,l=0;
  function add(x){buf+=x;if(buf.length>8192){out.push(buf);buf="";}}
  function lit(a,b){while(a<b){var e=Math.min(b,a+8190),klein=true,k;for(k=a;k<e;k++)if(s.charCodeAt(k)>126){klein=false;break;}
      if(!klein&&k-a>=16){e=k;klein=true;}
      if(klein){var m=e-a;add(String.fromCharCode(0x2000+m));for(k=a;k+1<e;k+=2)add(String.fromCharCode(0x20+s.charCodeAt(k)*128+s.charCodeAt(k+1)));if(m&1)add(s.charAt(e-1));}
      else{e=Math.min(e,a+64);add(String.fromCharCode(e-a)+s.slice(a,e));}
      a=e;}}
  function h(p){return (Math.imul(s.charCodeAt(p),0x9E3779B1)^Math.imul(s.charCodeAt(p+1),0x85EBCA6B)^Math.imul(s.charCodeAt(p+2),0xC2B2AE35)^Math.imul(s.charCodeAt(p+3),0x27D4EB2F)^Math.imul(s.charCodeAt(p+4),0x165667B1)^Math.imul(s.charCodeAt(p+5),0x3C6EF372))>>>16;}
  while(i+6<=n){var x=h(i),c=tab[x];tab[x]=i;
    if(c>=0&&i-c<=50000){var m=0,mx=Math.min(n-i,16000);while(m<mx&&s.charCodeAt(c+m)===s.charCodeAt(i+m))m++;
      if(m>=6){lit(l,i);add(String.fromCharCode(0x4000+m,i-c));var z=i+m;for(var q=i+1;q<z&&q+6<=n;q+=2)tab[h(q)]=q;i=z;l=i;continue;}}
    i++;}
  lit(l,n);out.push(buf);return out.join("");}
function unpack(p){
  var o=new Uint16Array(1<<16),n=0,i=0,L=p.length;
  function platz(m){if(n+m>o.length){var g=new Uint16Array(Math.max(o.length*2,n+m));g.set(o);o=g;}}
  while(i<L){var t=p.charCodeAt(i++),m,k;
    if(t>=0x4000){m=t-0x4000;var d=p.charCodeAt(i++);if(!(d>0&&d<=n))throw new Error("Daten beschädigt");platz(m);for(k=0;k<m;k++,n++)o[n]=o[n-d];}
    else if(t>=0x2000){m=t-0x2000;platz(m);for(k=0;k+1<m;k+=2){var v=p.charCodeAt(i++)-0x20;o[n++]=v>>7;o[n++]=v&127;}if(m&1)o[n++]=p.charCodeAt(i++);}
    else{platz(t);for(k=0;k<t;k++)o[n++]=p.charCodeAt(i++);}}
  var r=[];for(k=0;k<n;k+=8192)r.push(String.fromCharCode.apply(null,o.subarray(k,Math.min(n,k+8192))));return r.join("");}

function einpacken(txt){if(LOCAL_ONLY||txt.length<PACK_AB)return txt;try{var z=pack(txt);if(unpack(z)===txt)return PACK+z;}catch(e){}return txt;}
function auspacken(k,v){if(v==null||v.slice(0,PACK.length)!==PACK)return v;var c=entp[k];if(c&&c.v===v)return c.t;var t=unpack(v.slice(PACK.length));entp[k]={v:v,t:t};return t;}
function packGet(k){try{var v=auspacken(k,localStorage.getItem(k));return v==null?null:JSON.parse(v);}catch(e){return null;}}
function packSet(k,o){try{localStorage.setItem(k,einpacken(JSON.stringify(o)));return true;}catch(e){return false;}}
/* belegter Browser-Speicher in Zeichen (Grenze bei den üblichen Browsern rund 5 Mio.) */
function speicherInfo(){var n=0;try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);n+=k.length+(localStorage.getItem(k)||"").length;}}catch(e){}return {belegt:n,grenze:5*1024*1024,voll:speicherVoll};}
function localRead(area){return memRec[area]||packGet(LOCAL_PREFIX+area);}
function platzMachen(behalten){var l=[];try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);
    if(k&&k.indexOf(NS+":backup:")===0&&k!==NS+":backup:"+behalten)l.push([k,(localStorage.getItem(k)||"").length]);}}catch(e){return false;}
  l.sort(function(a,b){return b[1]-a[1];});l.forEach(function(x){try{localStorage.removeItem(x[0]);}catch(e){}});return l.length>0;}
/* Reste entfernter Bereiche (Trendfilter, Leitplanken, Turtle – Dez. 2026) aus dem Browser-Speicher räumen */
(function(){try{["trend","leitplanken","turtle"].forEach(function(a){[LOCAL_PREFIX,NS+":backup:",NS+":sha:"].forEach(function(p){localStorage.removeItem(p+a);});});
  for(var i=localStorage.length-1;i>=0;i--){var k=localStorage.key(i);if(/^cockpit:(trend|leitplanken|turtle):/.test(k))localStorage.removeItem(k);}}catch(e){}})();
/* Vor jedem Überschreiben durch GitHub: letzte lokale Fassung aufheben (1 Stück pro Bereich) */
function backup(area,rec){if(rec&&rec.data!=null&&!speicherVoll){try{if(!packSet(NS+":backup:"+area,{ts:Date.now(),rec:rec}))throw 0;}catch(e){try{localStorage.removeItem(NS+":backup:"+area);}catch(x){}}}}
function getBackup(area){return packGet(NS+":backup:"+area);}
function localWrite(area,rec){memRec[area]=rec;
  if(packSet(LOCAL_PREFIX+area,rec)||(platzMachen(area)&&packSet(LOCAL_PREFIX+area,rec))){delete memRec[area];return true;}
  if(!speicherVoll){speicherVoll=true;try{console.warn("Cockpit: Gerätespeicher voll – "+area+" nur im Arbeitsspeicher");}catch(e){}}
  return false;}
function getSha(area){return localStorage.getItem(SHA_PREFIX+area)||null;}
function setSha(area,sha){try{if(sha)localStorage.setItem(SHA_PREFIX+area,sha);else localStorage.removeItem(SHA_PREFIX+area);}catch(e){}}

var pushTimers={}, pending={};

/* Lokale Daten sofort liefern (für schnellen Start) */
function getLocal(area,fallback){var r=localRead(area);return r&&r.data!=null?r.data:(typeof fallback==="function"?fallback():fallback);}

/* Zusammenführen: Bereiche können eine Merge-Funktion registrieren (z. B. Einträge vereinigen),
   damit Änderungen von zwei Geräten nicht verloren gehen. Ohne Merge gilt: neuere Version gewinnt. */
var mergers={};
function registerMerge(area,fn){mergers[area]=fn;}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}

/* Remote-Stand mit lokalem Stand vereinen. Liefert {data,changedLocal,needPush} */
function reconcile(area,local,remote){
  var rU=remote.updatedAt||0,lU=local?local.updatedAt||0:0;
  if(!local||local.data==null){localWrite(area,{updatedAt:rU,data:remote.data});return {data:remote.data,changedLocal:true,needPush:false};}
  /* Keine ungesicherten Änderungen auf diesem Gerät → der Stand von GitHub gilt 1:1.
     (Früher wurde auch hier zusammengeführt – dabei konnte ein veraltetes Gerät neuere Änderungen überschreiben.) */
  if(!local.dirty){
    var ch=!same(local.data,remote.data);
    if(ch)backup(area,local);
    localWrite(area,{updatedAt:rU,data:remote.data});
    return {data:remote.data,changedLocal:ch,needPush:false};
  }
  if(mergers[area]){
    var m=mergers[area](local.data,remote.data,lU,rU);
    var chL=!same(m,local.data),push=!same(m,remote.data);
    backup(area,local);
    localWrite(area,{updatedAt:push?Math.max(lU,rU,Date.now()):rU,data:m,dirty:push});
    return {data:m,changedLocal:chL,needPush:push};
  }
  if(rU>lU){backup(area,local);localWrite(area,{updatedAt:rU,data:remote.data});return {data:remote.data,changedLocal:true,needPush:false};}
  return {data:local.data,changedLocal:false,needPush:lU>rU};
}

/* Mit Remote abgleichen. Liefert Promise<{data,changed}> */
function pull(area){
  var local=localRead(area);
  if(!configured())return Promise.resolve({data:local?local.data:null,changed:false});
  setStatus("busy");
  return backend().read(area+".json").then(function(res){
    if(!res){ // noch keine Datei im Repo → lokale Daten hochladen
      setSha(area,null);
      if(local&&local.data!=null)return push(area).then(function(){return {data:local.data,changed:false};});
      setStatus("ok");return {data:null,changed:false};
    }
    setSha(area,res.sha);
    var remote;try{remote=JSON.parse(res.text);}catch(e){setStatus("err","Datei defekt: "+area);return {data:local?local.data:null,changed:false};}
    var r=reconcile(area,local,remote);
    if(r.needPush)return push(area).then(function(){return {data:getLocal(area,null),changed:r.changedLocal};});
    setStatus("ok");return {data:r.data,changed:r.changedLocal};
  }).catch(function(e){setStatus("err",e.message||"Keine Verbindung");return {data:local?local.data:null,changed:false,fehler:true};});
}

/* Speichern: lokal sofort, Remote nach kurzer Pause gebündelt */
function save(area,data){
  localWrite(area,{updatedAt:Date.now(),data:data,dirty:true});
  if(!configured())return;
  setStatus("busy");
  clearTimeout(pushTimers[area]);
  pushTimers[area]=setTimeout(function(){push(area);},1200);
}

function push(area,retry){
  if(!configured())return Promise.resolve();
  if(pending[area])return pending[area];
  var rec=localRead(area);if(!rec)return Promise.resolve();
  var text=JSON.stringify({schema:"cockpit/1",bereich:area,updatedAt:rec.updatedAt,data:rec.data},null,1);
  setStatus("busy");
  pending[area]=backend().write(area+".json",text,getSha(area)).then(function(sha){
    setSha(area,sha);setStatus("ok");
    var cur=localRead(area);if(cur&&cur.updatedAt===rec.updatedAt){cur.dirty=false;localWrite(area,cur);}
  }).catch(function(e){
    if(e.conflict&&!retry){ // Datei wurde anderswo geändert → aktuellen Stand holen, vereinen, erneut speichern
      pending[area]=null;
      return backend().read(area+".json").then(function(res){
        if(!res){setSha(area,null);return push(area,true);}
        setSha(area,res.sha);var remote={};try{remote=JSON.parse(res.text);}catch(x){}
        var r=reconcile(area,localRead(area),remote);
        if(r.changedLocal)window.dispatchEvent(new CustomEvent("cockpit:remote",{detail:{area:area}}));
        if(r.needPush)return push(area,true);
        setStatus("ok");
      });
    }
    setStatus("err",e.message||"Speichern fehlgeschlagen");
  }).then(function(){pending[area]=null;},function(){pending[area]=null;});
  return pending[area];
}

/* Verbindung testen */
function testConnection(){
  var c=getConfig();
  return fetch("https://api.github.com/repos/"+encodeURIComponent(c.owner)+"/"+encodeURIComponent(c.repo),{headers:GitHub.headers(),cache:"no-store"})
    .then(function(r){if(!r.ok)throw new Error(GitHub.err(r));return r.json();})
    .then(function(j){
      if(!j.private)return {ok:true,warn:"Achtung: Das Daten-Repo ist ÖFFENTLICH. Bitte auf privat stellen!"};
      if(j.permissions&&!j.permissions.push)return {ok:false,msg:"Token hat nur Leserechte – bitte 'Contents: Read and write' setzen."};
      return {ok:true};
    });
}

/* ---------------- Kopfzeile ---------------- */
function topbar(o){
  document.documentElement.style.setProperty("--accent",o.accent||"#0095ff");
  if(o.accent2)document.documentElement.style.setProperty("--accent2",o.accent2);
  var base=(o.base!=null)?o.base:"../";
  return '<header class="topbar">'+
    (o.home===false?'':'<a class="home" href="'+base+'index.html" aria-label="Zur Startseite">⌂</a>')+
    (o.zurueck?'<a class="home" href="'+esc(o.zurueck.href)+'" aria-label="Zurück zu '+esc(o.zurueck.name)+'" title="Zurück zu '+esc(o.zurueck.name)+'">‹</a>':"")+
    '<div class="ttl"><b>'+(o.icon?o.icon+" ":"")+esc(o.title)+'</b>'+(o.sub?'<span>'+esc(o.sub)+'</span>':'')+'</div>'+
    '<div class="right">'+(lockAktiv()?'<button class="eye" onclick="Cockpit.lockNow()" title="Jetzt sperren" aria-label="Cockpit jetzt sperren">🔒</button>':"")+(o.eye===false?"":eyeButton())+(o.sync===false?"":'<a id="cp-sync" class="sync" href="'+(o.syncHref||base+"einstellungen.html")+'"><i></i></a>')+'</div></header>';
}

/* ---------------- Diagramme (SVG, ohne Bibliothek) ---------------- */
function axisFmt(v,step){var a=Math.abs(v);if(step!=null){var d=step>=1?0:step>=0.1?1:2;return a>=1000&&d===0?int(v):num(v,d);}return a>=1000?int(v):num(v,a>=50?0:1);}
/* runde Achsenwerte: Schrittweite 1/2/2,5/5 × 10^k (2,5 erst ab 25, also 25/250/2.500 …), Grenzen auf ganze Schritte, 3–6 Linien */
function niceAxis(mn,mx,ziel){ziel=ziel||3;if(!(mx>mn))mx=mn+1;var roh=(mx-mn)/ziel,p=Math.pow(10,Math.floor(Math.log10(roh))),f=roh/p,
  step=(f<=1?1:f<=2?2:f<=2.5&&p>=10?2.5:f<=5?5:10)*p;var a=Math.floor(mn/step+1e-9)*step,b=Math.ceil(mx/step-1e-9)*step;if(b===a)b=a+step;
  var t=[];for(var v=a;v<=b+step/2;v+=step)t.push(Math.round(v/step)*step);return {mn:a,mx:b,step:step,ticks:t};}
function lineChart(points,o){
  o=o||{};var W=340,H=o.h||200,pL=40,pR=12,pT=14,pB=32;
  var vals=points.map(function(p){return p.value;}).filter(function(v){return v!=null&&!isNaN(v);});
  if(!vals.length)return '<div class="small muted">Noch keine Daten</div>';
  if(o.ref!=null)vals.push(o.ref);
  var mn=Math.min.apply(null,vals),mx=Math.max.apply(null,vals);if(mn===mx){mn-=1;mx+=1;}
  var pd=(mx-mn)*0.08;var nn=mn>=0;mn-=pd;mx+=pd;if(o.zero&&nn)mn=0;var ax=niceAxis(mn,mx);mn=ax.mn;mx=ax.mx;
  var iW=W-pL-pR,iH=H-pT-pB,n=points.length;
  function x(i){return pL+(n===1?iW/2:iW*i/(n-1));} function y(v){return pT+iH*(1-(v-mn)/(mx-mn));}
  var col=o.color||"var(--accent)",s='<svg viewBox="0 0 '+W+" "+H+'" width="100%" role="img">';
  ax.ticks.forEach(function(gv){var gy=y(gv);s+='<line x1="'+pL+'" y1="'+gy+'" x2="'+(W-pR)+'" y2="'+gy+'" stroke="#1e2a4a" stroke-dasharray="3 3"/><text x="'+(pL-5)+'" y="'+(gy+3)+'" fill="#5c7aaa" font-size="9" text-anchor="end">'+(o.money&&priv()?"":axisFmt(gv,ax.step))+"</text>";});
  if(o.ref!=null){var ry=y(o.ref);s+='<line x1="'+pL+'" y1="'+ry+'" x2="'+(W-pR)+'" y2="'+ry+'" stroke="#ff9800" stroke-opacity=".6" stroke-dasharray="4 4"/><text x="'+(W-pR)+'" y="'+(ry-4)+'" fill="#ff9800" font-size="9" text-anchor="end">'+esc(o.refLabel||"")+"</text>";}
  var d="",st=false;points.forEach(function(p,i){if(p.value==null||isNaN(p.value)){st=false;return;}d+=(st?" L":" M")+x(i).toFixed(1)+" "+y(p.value).toFixed(1);st=true;});
  s+='<path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="2"/>';
  var every=Math.ceil(n/6);
  points.forEach(function(p,i){if(p.value!=null&&!isNaN(p.value))s+='<circle cx="'+x(i)+'" cy="'+y(p.value)+'" r="3.2" fill="'+col+'"><title>'+esc(p.label+": "+(o.fmt?o.fmt(p.value):num(p.value,2)))+"</title></circle>";
    if(i===n-1||(i%every===0&&n-1-i>=every*0.6))s+='<text x="'+x(i)+'" y="'+(H-10)+'" fill="#5c7aaa" font-size="9" text-anchor="'+(n>1&&i===n-1?"end":n>1&&i===0?"start":"middle")+'">'+esc(p.label)+"</text>";});
  return s+"</svg>";
}
function barChart(points,o){
  o=o||{};var W=340,H=o.h||180,pL=40,pR=12,pT=14,pB=32;
  if(!points.length)return '<div class="small muted">Noch keine Daten</div>';
  var vals=points.map(function(p){return p.value||0;});
  var mx=Math.max.apply(null,vals.concat([0])),mn=Math.min.apply(null,vals.concat([0]));if(mx===mn)mx=mn+1;
  var span=(mx-mn)*1.05;mx=mn+span;var ax=null;if(o.ganz){mx=Math.max(3,Math.ceil(mx/3)*3);}
  else if(o.step>0){/* feste Schrittweite (z. B. 2.500 kg); bei mehr als 16 Linien doppelt so große Schritte */
    var stp=o.step;while((mx-mn)/stp>16)stp*=2;var a0=Math.floor(mn/stp+1e-9)*stp,b0=Math.ceil(mx/stp-1e-9)*stp;if(b0===a0)b0=a0+stp;
    var tk=[];for(var tv=a0;tv<=b0+stp/2;tv+=stp)tk.push(Math.round(tv/stp)*stp);ax={mn:a0,mx:b0,step:stp,ticks:tk};mn=a0;mx=b0;}
  else{ax=niceAxis(mn,mx);mn=ax.mn;mx=ax.mx;}
  var iW=W-pL-pR,iH=H-pT-pB,n=points.length,bw=Math.max(3,Math.min(40,iW/n*0.62));
  function cx(i){return pL+iW*(i+.5)/n;} function y(v){return pT+iH*(1-(v-mn)/(mx-mn));}
  var s='<svg viewBox="0 0 '+W+" "+H+'" width="100%" role="img">';
  (ax?ax.ticks:[0,1,2,3].map(function(g){return mn+(mx-mn)*g/3;})).forEach(function(gv){var gy=y(gv);s+='<line x1="'+pL+'" y1="'+gy+'" x2="'+(W-pR)+'" y2="'+gy+'" stroke="#1e2a4a" stroke-dasharray="3 3"/><text x="'+(pL-5)+'" y="'+(gy+3)+'" fill="#5c7aaa" font-size="9" text-anchor="end">'+(o.money&&priv()?"":(o.ganz?String(Math.round(gv)):axisFmt(gv,ax?ax.step:null)))+"</text>";});
  var every=Math.ceil(n/8),y0=y(0);
  points.forEach(function(p,i){var v=p.value||0,top=Math.min(y(v),y0),h=Math.abs(y(v)-y0);
    s+='<rect x="'+(cx(i)-bw/2)+'" y="'+top+'" width="'+bw+'" height="'+Math.max(0,h)+'" rx="3" fill="'+(p.color||o.color||"var(--accent2)")+'"><title>'+esc((p.tip||p.label)+": "+(o.fmt?o.fmt(v):num(v,2)))+"</title></rect>";
    if(i===n-1||(i%every===0&&n-1-i>=every*0.6))s+='<text x="'+cx(i)+'" y="'+(H-10)+'" fill="#5c7aaa" font-size="9" text-anchor="middle">'+esc(p.label)+"</text>";});
  return s+"</svg>";
}

/* ---------------- Datei-Helfer ---------------- */
function downloadText(filename,text,mime){
  try{var blob=new Blob([text],{type:mime||"application/json"});var u=URL.createObjectURL(blob);var a=document.createElement("a");a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},1500);return true;}catch(e){return false;}
}
function readFile(file,encoding){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result));};r.onerror=rej;r.readAsText(file,encoding||"utf-8");});}

/* ---------------- Sicherungsdatei ---------------- */
/* Format: {schema:"cockpit-backup/1", created, app, areas:{<bereich>:{updatedAt,data}}}
   Enthält keine Zugangsdaten (Token, API-Schlüssel) – nur die Daten der Bereiche. */
function makeBackup(areas,app){var out={schema:"cockpit-backup/1",created:new Date().toISOString(),app:app||NS,areas:{}};
  areas.forEach(function(a){var r=localRead(a);if(r&&r.data!=null)out.areas[a]={updatedAt:r.updatedAt||0,data:r.data};});return out;}
function parseBackup(text){var o=JSON.parse(text);
  if(o&&o.schema==="cockpit-backup/1"&&o.areas)return o;
  if(o&&o.schema==="cockpit/1"&&o.bereich){var x={schema:"cockpit-backup/1",created:null,areas:{}};x.areas[o.bereich]={updatedAt:o.updatedAt||0,data:o.data};return x;}
  throw new Error("Keine gültige Sicherungsdatei");}
function backupName(prefix){var d=new Date(),p=function(n){return ("0"+n).slice(-2);};return (prefix||"cockpit")+"-sicherung-"+d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+".json";}
function markBackup(){try{localStorage.setItem(LASTBK_KEY,String(Date.now()));}catch(e){}}
function lastBackup(){try{return +localStorage.getItem(LASTBK_KEY)||0;}catch(e){return 0;}}
function canShareFiles(){try{return !!(navigator.canShare&&window.File&&navigator.canShare({files:[new File(["{}"],"t.json",{type:"application/json"})]}));}catch(e){return false;}}
/* Speichern als Download oder – auf dem Handy – über „Teilen“ (Mail, Cloud, Messenger …) */
function saveBackup(obj,prefix,share){var text=JSON.stringify(obj),name=backupName(prefix);
  if(share&&canShareFiles()){var f=new File([text],name,{type:"application/json"});
    return navigator.share({files:[f],title:name}).then(function(){markBackup();return true;});}
  var ok=downloadText(name,text,"application/json");if(ok)markBackup();return Promise.resolve(ok);}
/* Bereich aus Sicherung übernehmen: bisherigen Stand vorher aufheben, dann speichern (und ggf. synchronisieren).
   mode "merge" nutzt die Merge-Funktion des Bereichs (nichts geht verloren), sonst wird ersetzt. */
function restoreArea(area,rec,mode){var cur=localRead(area),data=rec.data;
  if(cur&&cur.data!=null){backup(area,cur);if(mode==="merge"&&mergers[area])data=mergers[area](cur.data,rec.data,cur.updatedAt||0,rec.updatedAt||0);}
  save(area,data);return data;}

/* Beim Zurückkehren in die App automatisch abgleichen */
function autoPull(areas,onChange){
  function run(){areas.forEach(function(a){pull(a).then(function(r){if(r.changed&&onChange)onChange(a,r.data);});});}
  document.addEventListener("visibilitychange",function(){if(!document.hidden)run();});
  window.addEventListener("online",function(){paintStatus();run();});
  window.addEventListener("offline",paintStatus);
  window.addEventListener("cockpit:remote",function(e){if(onChange)onChange(e.detail.area,getLocal(e.detail.area,null));});
  run();
}

/* ---------- Kacheln der Startseite: Reihenfolge je Gerät ----------
   cockpit:kacheln {mode:"fest"|"nutzung", order:[id…], n:{id:Aufrufe}, decay:ts}. Nutzung halbiert sich alle 30 Tage. */
var KACHEL_KEY="cockpit:kacheln",KACHEL_STANDARD=["dokumente","finanzen","ferienwohnung","vertraege","haus","energie","auto","steuer","training","zaehler"];
/* Kacheln, die ausgeblendet sind, solange auf dem Gerät nichts anderes eingestellt wurde */
var KACHEL_AUS_STANDARD=[];
function kachelCfg(){var c=lsGet(KACHEL_KEY);c=c&&typeof c==="object"?c:{};if(c.mode!=="nutzung")c.mode="fest";if(!Array.isArray(c.order))c.order=[];if(!c.n||typeof c.n!=="object")c.n={};if(!Array.isArray(c.aus))c.aus=KACHEL_AUS_STANDARD.slice();return c;}
function kachelSet(c){try{localStorage.setItem(KACHEL_KEY,JSON.stringify(c));}catch(e){}}
function kachelOrdnung(ids){var c=kachelCfg(),std={},pos={};KACHEL_STANDARD.forEach(function(id,i){std[id]=i;});c.order.forEach(function(id,i){pos[id]=i;});
  var l=ids.slice();function p(id){return pos[id]!=null?pos[id]:1000+(std[id]!=null?std[id]:99);}
  if(c.mode==="nutzung")l.sort(function(a,b){return ((c.n[b]||0)-(c.n[a]||0))||(p(a)-p(b));});else l.sort(function(a,b){return p(a)-p(b);});return l;}
function kacheln(areas){var by={},aus=kachelCfg().aus;areas.forEach(function(a){by[a.id]=a;});
  return kachelOrdnung(areas.map(function(a){return a.id;})).filter(function(id){return aus.indexOf(id)<0;}).map(function(id){return by[id];});}
function kachelAus(id,aus){var c=kachelCfg(),i=c.aus.indexOf(id);if(aus&&i<0)c.aus.push(id);if(!aus&&i>=0)c.aus.splice(i,1);kachelSet(c);}
function kachelKlick(id){var c=kachelCfg(),now=Date.now();if(!c.decay)c.decay=now;
  if(now-c.decay>30*864e5){Object.keys(c.n).forEach(function(k){c.n[k]=Math.floor(c.n[k]/2);});c.decay=now;}c.n[id]=(c.n[id]||0)+1;kachelSet(c);}

window.Cockpit={
  esc:esc,num:num,eur:eur,int:int,parseNum:parseNum,today:today,isoTag:isoTag,
  getConfig:getConfig,setConfig:setConfig,configured:configured,testConnection:testConnection,
  lockCfg:lockCfg,lockSupported:lockSupported,lockEnable:lockEnable,lockDisable:lockDisable,
  lockPause:lockPause,lockTouch:lockTouch,pinCfg:pinCfg,pinSupported:pinSupported,pinSet:pinSet,pinCheck:pinCheck,pinRemove:pinRemove,pinMinuten:pinMinuten,pinOk:pinOk,lockAktiv:lockAktiv,lockNow:lockNow,
  priv:priv,setPriv:setPriv,togglePriv:togglePriv,eurRaw:eurRaw,maskText:maskText,eyeButton:eyeButton,
  getLocal:getLocal,speicherInfo:speicherInfo,save:save,registerMerge:registerMerge,versions:versions,versionAt:versionAt,getBackup:getBackup,pull:pull,push:push,autoPull:autoPull,
  onStatus:onStatus,paintStatus:paintStatus,topbar:topbar,
  lineChart:lineChart,barChart:barChart,niceAxis:niceAxis,axisFmt:axisFmt,downloadText:downloadText,readFile:readFile,
  kacheln:kacheln,kachelAus:kachelAus,kachelOrdnung:kachelOrdnung,kachelKlick:kachelKlick,kachelCfg:kachelCfg,kachelSet:kachelSet,KACHEL_STANDARD:KACHEL_STANDARD,
  localOnly:LOCAL_ONLY,makeBackup:makeBackup,parseBackup:parseBackup,saveBackup:saveBackup,restoreArea:restoreArea,lastBackup:lastBackup,canShareFiles:canShareFiles
};
})();
