/* Mythrender, modulo «Forgia pubblica»: catalogo condiviso delle creazioni. */
window.MR_FORGIA=(function(){
"use strict";
const KIND={item:["Oggetto","customItems"],monster:["Mostro","customMonsters"],spell:["Incantesimo","customSpells"],feat:["Talento","customFeats"],subclass:["Sottoclasse","customSubclasses"],class:["Classe","customClasses"]};
const nomeDi=r=>String(r.name||r.n||"Senza nome").slice(0,80), descDi=d=>String(d.desc||d.description||"");
const link=id=>"https://mythrender.it/forgia/?id="+id;
const okImg=u=>typeof u==="string"&&/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+\/=]+$/.test(u);
const CSS=".fp-bar{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.fp-bar input,.fp-bar select{flex:1 1 130px;min-width:0;min-height:44px}.fp-bar .btn,.fp-az .btn{min-height:44px}"+
".fp-card{display:flex;gap:10px;border:1px solid rgba(182,154,98,.25);border-radius:12px;padding:10px;margin-bottom:10px}.fp-card>img,.fp-vuota{width:72px;height:72px;border-radius:8px;object-fit:cover;flex:none;background:#0d0e11}"+
".fp-testo{min-width:0;flex:1}.fp-testo b{display:block;overflow-wrap:anywhere}.fp-testo small{display:block;opacity:.75}.fp-az{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}";
function mount(host,c){
  const el=c.el;
  if(!document.getElementById("fp-css"))document.head.append(el("style",{id:"fp-css"},CSS));
  host.innerHTML="";
  const uid=c.uid(), sb=c.sb();
  if(!uid||!sb){host.append(el("p",{class:"muted"},"La Forgia pubblica è per chi ha un account. Accedi dalle Impostazioni o dalla Community, poi torna qui."));return;}
  const q=el("input",{type:"search",placeholder:"Cerca","aria-label":"Cerca per nome"});
  const k=el("select",{"aria-label":"Tipo"},el("option",{value:""},"Tutti i tipi"),...Object.entries(KIND).map(([v,x])=>el("option",{value:v},x[0])));
  const lista=el("div"), stato=el("p",{class:"muted",role:"status"}), altro=el("button",{type:"button",class:"btn ghost sm",style:"display:none",onclick:()=>carica(false)},"Mostra altre");
  let ultimo=null, giro=0, t=0;
  q.oninput=()=>{clearTimeout(t);t=setTimeout(()=>carica(true),350);}; k.onchange=()=>carica(true);
  host.append(el("button",{type:"button",class:"btn",onclick:scegli},"Pubblica una mia creazione"),el("div",{class:"fp-bar"},q,k),stato,lista,altro);
  async function carica(da0){
    const n=++giro; if(da0){ultimo=null;lista.innerHTML="";} stato.textContent="Carico…"; altro.style.display="none";
    const r=await sb.rpc("forge_list",{p_kind:k.value||null,p_q:q.value.trim()||null,p_before:ultimo,p_limit:20});
    if(n!==giro)return;
    if(r.error){stato.textContent="Non riesco a leggere la Forgia pubblica. Controlla la rete e riprova.";return;}
    r.data.forEach(x=>lista.append(scheda(x)));
    if(r.data.length){ultimo=r.data[r.data.length-1].created_at;}
    altro.style.display=r.data.length===20?"":"none";
    stato.textContent=lista.childElementCount?"":"Ancora nessuna creazione pubblicata. La prima può essere la tua.";
  }
  const btn=(t,f,cl)=>el("button",{type:"button",class:"btn sm "+(cl||"ghost"),onclick:f},t);
  function scheda(x){
    const d=x.data||{}, mio=x.author_id===uid, nome="@"+(x.nickname||"anonimo");
    const card=el("div",{class:"fp-card","data-id":x.id},
      okImg(d.img)?el("img",{src:d.img,alt:"",onclick:()=>c.view(d,x.name)}):el("div",{class:"fp-vuota"}),
      el("div",{class:"fp-testo"},el("b",{},x.name),el("small",{},(KIND[x.kind]||["?"])[0]+" di "+nome),x.based_on?el("small",{},"Basato su una creazione di "+x.based_on):"",
        el("div",{class:"fp-az"},btn("Apri",()=>apri(x)),mio?"":btn("Aggiungi alle mie",()=>aggiungi(x),""),btn("Condividi",()=>condividi(x)),
          mio?btn("Ritira",()=>ritira(x,card)):btn("Segnala",()=>segnala(x)), c.staff()&&!mio?btn("Nascondi",()=>nascondi(x,card)):"")));
    return card;
  }
  function apri(x){
    const d=x.data||{}, salta=/^(img|name|n|desc|description|pubKey|basedOn)$/;
    const righe=Object.entries(d).filter(([a,v])=>!salta.test(a)&&(typeof v==="string"||typeof v==="number")&&String(v).trim()).slice(0,20).map(([a,v])=>el("div",{},el("b",{},a+": "),String(v)));
    c.modal(x.name,el("div",{},okImg(d.img)?el("img",{src:d.img,alt:x.name,style:"display:block;max-width:100%;margin:0 auto 10px;border-radius:12px"}):"",el("p",{style:"white-space:pre-wrap"},descDi(d)),...righe),null,{});
  }
  function aggiungi(x){
    const d=JSON.parse(JSON.stringify(x.data||{})); delete d.pubKey; d.basedOn="@"+(x.nickname||"anonimo");
    c.importa(x.kind,d);
  }
  async function condividi(x){
    const u=link(x.id), testo="«"+x.name+"», dalla Forgia di Mythrender";
    if(navigator.share){try{await navigator.share({title:x.name,text:testo,url:u});return;}catch(e){if(e&&e.name==="AbortError")return;}}
    const a=(n,h)=>el("a",{class:"btn ghost",href:h,target:"_blank",rel:"noopener"},n), e=encodeURIComponent;
    c.modal("Condividi",el("div",{style:"display:flex;flex-direction:column;gap:8px"},a("WhatsApp","https://wa.me/?text="+e(testo+" "+u)),a("Telegram","https://t.me/share/url?url="+e(u)+"&text="+e(testo)),
      a("Facebook","https://www.facebook.com/sharer/sharer.php?u="+e(u)),el("button",{type:"button",class:"btn",onclick:async()=>{try{await navigator.clipboard.writeText(u);c.toast("Link copiato: incollalo su Instagram o dove vuoi");}catch(_){c.toast(u);}}},"Copia il link (per Instagram)")),null,{});
  }
  function conferma(titolo,testo,etichetta,fai){
    c.modal(titolo,el("p",{},testo),el("button",{type:"button",class:"btn",onclick:async()=>{c.closeModal();await fai();}},etichetta),{});
  }
  function ritira(x,card){conferma("Ritirare «"+x.name+"»?","Sparisce dalla Forgia pubblica e i link condivisi smettono di funzionare. La tua copia sul dispositivo resta.","Ritira",async()=>{
    const r=await sb.from("forge_shared").delete().eq("id",x.id); if(r.error)c.toast("Non riuscito"); else{card.remove();c.toast("Ritirata");}});}
  function nascondi(x,card){conferma("Nascondere «"+x.name+"»?","Non la vedrà più nessuno, tranne l'autore.","Nascondi",async()=>{
    const r=await sb.rpc("admin_moderate",{p_kind:"forge",p_id:x.id,p_action:"hide",p_reason:"Dalla Forgia pubblica"}); if(r.error)c.toast(r.error.message); else{card.remove();c.toast("Nascosta");}});}
  function segnala(x){
    const m=el("textarea",{rows:3,maxlength:300,style:"width:100%",placeholder:"Che cosa non va?","aria-label":"Motivo della segnalazione"});
    c.modal("Segnala «"+x.name+"»",m,el("button",{type:"button",class:"btn",onclick:async()=>{ if(!m.value.trim()){c.toast("Scrivi il motivo");return;}
      const r=await sb.from("social_reports").insert({reporter_id:uid,forge_id:x.id,reason:m.value.trim()}); c.closeModal(); c.toast(r.error?"Segnalazione non inviata":"Segnalazione inviata allo staff");}},"Invia"),{});
  }
  function scegli(){
    const box=el("div",{style:"display:flex;flex-direction:column;gap:8px"});
    Object.entries(KIND).forEach(([kind,[et,campo]])=>(c.STATE[campo]||[]).forEach(rec=>box.append(el("button",{type:"button",class:"btn ghost",onclick:()=>diritti(kind,rec)},nomeDi(rec)+" ("+et.toLowerCase()+")"))));
    if(!box.childElementCount)box.append(el("p",{},"Non hai ancora creazioni. Forgiane una e torna qui."));
    c.modal("Che cosa pubblichi?",box,null,{});
  }
  function diritti(kind,rec){
    const ok=el("input",{type:"checkbox"}), vai=el("button",{type:"button",class:"btn",disabled:true,onclick:async()=>{vai.disabled=true;await pubblica(kind,rec);}},"Pubblica");
    ok.onchange=()=>{vai.disabled=!ok.checked;};
    c.modal("Pubblicare «"+nomeDi(rec)+"»?",el("div",{},el("p",{},"La vedranno tutti gli utenti, con il tuo nickname. Chi ha il link vede nome, immagine e descrizione anche senza account."),
      el("label",{style:"display:flex;gap:10px;align-items:flex-start"},ok,el("span",{},"Testo e immagine sono miei, o ho il diritto di condividerli. So che Mythrender può rimuovere contenuti segnalati o illeciti."))),vai,{});
  }
  async function pubblica(kind,rec){
    if(!rec.pubKey){rec.pubKey=crypto.randomUUID();c.save();}
    const data=JSON.parse(JSON.stringify(rec)); delete data.imgId; delete data.imgFull; delete data.pubKey; const basato=data.basedOn||null; delete data.basedOn;
    if(data.img&&!okImg(data.img))delete data.img;
    if(new TextEncoder().encode(JSON.stringify(data)).length>46000){c.closeModal();c.toast("Creazione troppo grande per la Forgia pubblica: accorcia i testi");return;}
    const r=await sb.from("forge_shared").upsert({author_id:uid,source_key:rec.pubKey,kind,name:nomeDi(rec),data,based_on:basato},{onConflict:"author_id,source_key"});
    c.closeModal();
    if(r.error){c.toast(/limite/.test(r.error.message)?r.error.message:/foreign key/.test(r.error.message)?"Scegli prima un nickname nella Community":"Pubblicazione non riuscita");return;}
    c.toast("Pubblicata nella Forgia"); carica(true);
  }
  if(c.staff()) sb.rpc("forge_reports").then(r=>{ if(r.error||!r.data||!r.data.length)return;
    const box=el("div",{},el("h3",{},"Segnalazioni ("+r.data.length+")"));
    r.data.forEach(x=>{ const riga=el("div",{class:"fp-card","data-report":x.report_id},el("div",{class:"fp-testo"},el("b",{},x.name),el("small",{},"di @"+(x.nickname||"anonimo")+(x.hidden?", nascosta":"")),el("small",{},x.reason),
      el("div",{class:"fp-az"},x.hidden?"":btn("Nascondi",()=>nascondi({id:x.forge_id,name:x.name},riga)),btn("Segnalazione chiusa",async()=>{const q=await sb.rpc("forge_report_close",{p_id:x.report_id}); if(q.error)c.toast("Non riuscito"); else riga.remove();})))); box.append(riga); });
    host.append(box); });
  if(c.open){const id=c.open; c.aperto(); sb.rpc("forge_list",{p_limit:40}).then(r=>{const x=(r.data||[]).find(y=>y.id===id); if(x)apri(x); else c.toast("Creazione non trovata o ritirata");});}
  carica(true);
}
return {version:"1.0.0",apiVersion:1,mount};
})();
