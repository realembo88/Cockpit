/* ✉ Post (POST)
   Ungelesene Mails aller Postfächer (GMX, Strato, Gmail … per IMAP) und Aufräum-Aufträge.
   Die Mails liest ein Skript auf dem PC alle 5 Minuten (dokumente/werkzeug/cockpit_post.py) – hier im Code
   und im öffentlichen Repo steht keine Adresse. Mailtexte verlassen den PC nie, nur Absender und Betreff.

   Datenbereich post:
     stand      ms des letzten Abgleichs                                         ← PC
     fehler     [Text]                                                             ← PC
     konten     {kid:{name, adr, ungelesen, gesamt, gelistet, stand, fehler}}      ← PC
     mails      [{id:"kid:uidvalidity:uid", k, d (JJJJ-MM-TTTHH:MM), von, a (Adresse), b (Betreff),
                  nl (Newsletter), ek (Ein-Klick-Abmeldung geprüft), ab (Abmelde-Link zum Öffnen von Hand)}]   ← PC
     auftraege  {aid:{t, aktion (papierkorb|spam|gelesen|loeschen|abmelden), mails:[id], n, storno?}}         ← Cockpit
     erledigt   {aid:{t, ok, fehl, info:[Text], fertig:[kid]}}                     ← PC
     regeln     {adresse:{aktion (papierkorb|spam|gelesen), t, aus?, k?}}           ← Cockpit
     protokoll  [{t, k, x (Aktion), von, a, b, q (auftrag|regel)}]                 ← PC (letzte 300) */
var POST=(function(){
"use strict";
var AKTIONEN={
  papierkorb:{ic:"🗑",n:"Papierkorb",lang:"in den Papierkorb"},
  spam:{ic:"🚫",n:"Spam",lang:"in den Spam-Ordner"},
  gelesen:{ic:"✓",n:"Gelesen",lang:"als gelesen markieren"},
  loeschen:{ic:"💥",n:"Endgültig löschen",lang:"endgültig löschen"},
  abmelden:{ic:"✉✕",n:"Abmelden",lang:"abmelden und in den Papierkorb"}
};
var REGEL_AKTIONEN=["papierkorb","spam","gelesen"];
function blank(){return {stand:0,fehler:[],konten:{},mails:[],auftraege:{},erledigt:{},regeln:{},protokoll:[],quelle:"pc"};}
/* wer liest die Mails? */
function geraet(d){return d&&d.quelle==="pi"?"Raspberry Pi":"PC";}
function obj(x){return x&&typeof x==="object"&&!Array.isArray(x)?x:{};}
function arr(x){return Array.isArray(x)?x:[];}
function norm(d){d=obj(d);var b=blank();
  b.stand=+d.stand||0;b.fehler=arr(d.fehler);b.konten=obj(d.konten);b.mails=arr(d.mails).filter(function(m){return m&&m.id;});
  b.auftraege=obj(d.auftraege);b.erledigt=obj(d.erledigt);b.regeln=obj(d.regeln);b.protokoll=arr(d.protokoll);b.quelle=d.quelle==="pi"?"pi":"pc";
  if(d._summary)b._summary=d._summary;return b;}
function byT(a,b){var o=Object.assign({},a);Object.keys(b).forEach(function(k){if(!o[k]||(+(b[k]||{}).t||0)>=(+(o[k]||{}).t||0))o[k]=b[k];});return o;}
/* Zusammenführen: was der PC schreibt, kommt vom neueren Abgleich; Aufträge und Regeln je Eintrag der neuere */
function merge(a,b){a=norm(a);b=norm(b);var pc=b.stand>=a.stand?b:a,o=norm(pc);
  o.auftraege=byT(a.auftraege,b.auftraege);o.regeln=byT(a.regeln,b.regeln);
  o.erledigt=byT(a.erledigt,b.erledigt);o._summary=summary(o);return o;}

function kontenVon(ids){var s={};ids.forEach(function(id){s[String(id).split(":")[0]]=1;});return Object.keys(s);}
/* Zustand eines Auftrags: wartet | laeuft (teilweise) | fertig | storno */
function zustand(d,aid){var a=d.auftraege[aid];if(!a)return null;if(a.storno)return "storno";
  var e=d.erledigt[aid];if(!e)return "wartet";var f=arr(e.fertig);
  return kontenVon(arr(a.mails)).every(function(k){return f.indexOf(k)>-1;})?"fertig":"laeuft";}
/* Mail-IDs, für die ein Auftrag noch aussteht → in der Liste als „wartet“ zeigen */
function wartend(d){var o={};Object.keys(d.auftraege).forEach(function(aid){var z=zustand(d,aid);if(z!=="wartet"&&z!=="laeuft")return;
  var a=d.auftraege[aid],f=arr((d.erledigt[aid]||{}).fertig);arr(a.mails).forEach(function(id){if(f.indexOf(String(id).split(":")[0])<0)o[id]=a.aktion;});});return o;}
function neueId(jetzt){return "a"+(jetzt||Date.now()).toString(36)+Math.random().toString(36).slice(2,6);}
/* Auftrag anlegen; liefert die ID oder null */
function auftrag(d,aktion,ids,jetzt){if(!AKTIONEN[aktion])return null;
  var bekannt={};d.mails.forEach(function(m){bekannt[m.id]=1;});
  var l=[];arr(ids).forEach(function(id){if(bekannt[id]&&l.indexOf(id)<0)l.push(id);});if(!l.length)return null;
  var id=neueId(jetzt);d.auftraege[id]={t:jetzt||Date.now(),aktion:aktion,mails:l,n:l.length};return id;}
function stornieren(d,aid,jetzt){var a=d.auftraege[aid];if(!a||zustand(d,aid)!=="wartet")return false;
  d.auftraege[aid]=Object.assign({},a,{storno:true,t:jetzt||Date.now()});return true;}
function adresseOk(a){a=String(a||"").trim();return /^[^\s@<>"'`\\]+@[^\s@<>"'`\\]+\.[a-z0-9-]{2,}$/i.test(a)&&/^[\x21-\x7e]+$/.test(a);}
function regel(d,adr,aktion,jetzt){adr=String(adr||"").trim().toLowerCase();if(!adresseOk(adr)||REGEL_AKTIONEN.indexOf(aktion)<0)return false;
  d.regeln[adr]={aktion:aktion,t:jetzt||Date.now()};return true;}
function regelAus(d,adr,aus,jetzt){var r=d.regeln[adr];if(!r)return false;d.regeln[adr]=Object.assign({},r,{aus:!!aus,t:jetzt||Date.now()});return true;}
function regelnAktiv(d){return Object.keys(d.regeln).filter(function(a){return !d.regeln[a].aus;}).sort();}

/* Liste für die Ansicht: ohne Mails mit laufendem Auftrag (die zeigt die Seite gesondert) */
function liste(d,f){f=f||{};var w=wartend(d),q=String(f.q||"").trim().toLowerCase();
  return d.mails.filter(function(m){if(f.k&&m.k!==f.k)return false;if(f.nl&&!m.nl)return false;if(!f.mitWartend&&w[m.id])return false;
    if(q&&(m.von+" "+m.a+" "+m.b).toLowerCase().indexOf(q)<0)return false;return true;});}
/* Newsletter nach Absender gruppiert, größte zuerst */
function absender(d,f){var g={},o=[];liste(d,Object.assign({},f,{nl:true})).forEach(function(m){var k=m.a||m.von;
  if(!g[k]){g[k]={a:m.a,von:m.von,k:m.k,ids:[],ek:0,ab:"",letzter:m};o.push(g[k]);}
  var x=g[k];x.ids.push(m.id);if(m.ek)x.ek++;if(!x.ab&&m.ab)x.ab=m.ab;if((m.d||"")>(x.letzter.d||""))x.letzter=m;});
  return o.sort(function(a,b){return b.ids.length-a.ids.length||(b.letzter.d||"").localeCompare(a.letzter.d||"");});}
/* nur Links, die man gefahrlos von Hand öffnen kann */
function linkOk(u){return /^(https:\/\/|mailto:)[^\s"'<>]+$/i.test(String(u||""));}

/* Kurze Aussetzer des Mailservers sind normal und lösen sich meist selbst: gemeldet wird erst nach einer Stunde – Anmeldefehler sofort. */
function ausfall(x,jetzt){return !!(x&&x.fehler)&&(/Anmeldung|Passwort/i.test(x.fehler)||(jetzt||Date.now())-(+x.stand||0)>3600e3);}
function zahlen(d){var ung=0,fe=0;Object.keys(d.konten).forEach(function(k){ung+=+d.konten[k].ungelesen||0;if(ausfall(d.konten[k]))fe++;});
  return {ung:ung,nl:d.mails.filter(function(m){return m.nl;}).length,fehlerKonten:fe,wartend:Object.keys(wartend(d)).length};}
function summary(d){d=norm(d);if(!d.stand&&!Object.keys(d.konten).length)return {k:"—",s:"PC-Skript noch nicht eingerichtet"};
  var z=zahlen(d),s=z.fehlerKonten?"⚠ "+z.fehlerKonten+" Postfach"+(z.fehlerKonten>1?"fächer":"")+" nicht erreichbar":(z.nl?z.nl+" Newsletter/Werbung":"keine Werbung");
  if(z.wartend)s+=" · "+z.wartend+" wartet auf "+geraet(d);
  return {k:z.ung+" ungelesen",s:s};}
/* Hinweise für „Heute & demnächst“ auf der Startseite */
function hinweise(d,jetzt){d=norm(d);var out=[];if(!d.stand)return out;
  var h=Math.round((jetzt-d.stand)/3600e3);
  if(h>=24)out.push({ic:"✉️",txt:"Post: seit "+(h<48?h+" Std.":Math.round(h/24)+" Tagen")+" kein Abgleich",sub:d.quelle==="pi"?"Raspberry Pi prüfen: journalctl -u cockpit-dienst@post":"PC aus oder Aufgabe „Cockpit Post“ prüfen (post.log)",prio:9});
  Object.keys(d.konten).forEach(function(k){var x=d.konten[k];if(ausfall(x,jetzt))out.push({ic:"✉️",txt:"Post: "+(x.name||k)+" nicht erreichbar",sub:String(x.fehler).slice(0,90),prio:8.6,rot:true});});
  return out;}
function vor(ms,jetzt){var m=Math.round((jetzt-ms)/60e3);if(m<1)return "gerade eben";if(m<60)return "vor "+m+" Min.";var h=Math.round(m/60);if(h<48)return "vor "+h+" Std.";return "vor "+Math.round(h/24)+" Tagen";}
function datumKurz(iso,jetzt){if(!iso)return "";var d=new Date(iso.replace(" ","T"));if(isNaN(d))return "";var j=new Date(jetzt||Date.now());
  var hm=("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2);
  if(d.toDateString()===j.toDateString())return hm;var g=new Date(j);g.setDate(g.getDate()-1);if(d.toDateString()===g.toDateString())return "gestern";
  return ("0"+d.getDate()).slice(-2)+"."+("0"+(d.getMonth()+1)).slice(-2)+"."+(d.getFullYear()!==j.getFullYear()?String(d.getFullYear()).slice(2):"");}

return {geraet:geraet,AKTIONEN:AKTIONEN,REGEL_AKTIONEN:REGEL_AKTIONEN,blank:blank,norm:norm,merge:merge,zustand:zustand,wartend:wartend,auftrag:auftrag,
  stornieren:stornieren,regel:regel,regelAus:regelAus,regelnAktiv:regelnAktiv,adresseOk:adresseOk,liste:liste,absender:absender,linkOk:linkOk,
  zahlen:zahlen,summary:summary,hinweise:hinweise,vor:vor,datumKurz:datumKurz,kontenVon:kontenVon};
})();
