(()=>{
 const kinds={
  myovr_booking:{brand:"myOVR",type:"booking",where:["myovr","bookings"],singular:"Nouvelle demande de course",plural:"Nouvelles demandes de course",action:"Voir les réservations"},
  club_request:{brand:"OVR Club",type:"booking",where:["club","requests"],singular:"Nouvelle demande de prestation",plural:"Nouvelles demandes de prestation",action:"Voir les demandes"},
  myovr_signup:{brand:"myOVR",type:"signup",where:["myovr","customers"],singular:"Nouvelle inscription",plural:"Nouvelles inscriptions",action:"Voir les comptes myOVR"},
  club_signup:{brand:"OVR Club",type:"signup",where:["club","businesses"],singular:"Nouvelle inscription",plural:"Nouvelles inscriptions",action:"Voir les entreprises"}
 };
 const isId=v=>typeof v==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
 function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;}
 function mount({client,workspace,openSection,refreshData}){
  const dialog=node("dialog","admin-attention-dialog");dialog.setAttribute("aria-labelledby","admin-attention-title");dialog.setAttribute("aria-describedby","admin-attention-description");
  const content=node("div","admin-attention-inner");
  const brand=node("div","admin-attention-brand");const logo=node("img");logo.src="/assets/logo-ovr-transparent.png";logo.alt="OVR";brand.append(logo,node("span","admin-attention-label","ADMIN · NOTIFICATION"));
  const signal=node("div","admin-attention-symbol");signal.setAttribute("aria-hidden","true");signal.innerHTML='<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M24 7c-8 0-13 6-13 14v7l-4 6h34l-4-6v-7c0-8-5-14-13-14Z"/><path d="M19 39a5 5 0 0 0 10 0M24 3v4"/></svg>';
  const kicker=node("p","admin-attention-kicker","NOUVELLE ACTIVITÉ");
  const title=node("h1","admin-attention-title");title.id="admin-attention-title";title.tabIndex=-1;
  const desc=node("p","admin-attention-description");desc.id="admin-attention-description";
  const list=node("div","admin-attention-list");
  const status=node("p","admin-attention-status");status.setAttribute("role","status");
  const close=node("button","admin-attention-dismiss","J’ai pris connaissance");close.type="button";
  content.append(brand,signal,kicker,title,desc,list,status,close);dialog.append(content);document.body.append(dialog);
  let live=true,loading=false,acknowledging=false,queue=false,initial=true,absence=true,channel=null,interval=null,rows=[],signature="",total=0,counts={},displayOnReturn=false;
  const canShow=()=>live&&!workspace.hidden&&document.visibilityState==="visible";
  const buttons=()=>[...dialog.querySelectorAll("button")];
  const setBusy=v=>{acknowledging=v;buttons().forEach(b=>b.disabled=v);};
  function render(){
   if(!canShow())return;
   if(!rows.length){if(dialog.open)dialog.close();signature="";return;}
   if(document.querySelector("dialog[open]:not(.admin-attention-dialog)"))return;
   const groups=Object.entries(kinds).map(([kind,config])=>({kind,config,items:rows.filter(r=>r.kind===kind)})).filter(g=>g.items.length);
   const sig=JSON.stringify({rows:rows.map(r=>[r.id,r.kind,r.status]),total,counts,displayOnReturn});
   if(sig!==signature){
    signature=sig;
    const count=(counts.myovr_booking||0)+(counts.club_request||0);
    const signup=(counts.myovr_signup||0)+(counts.club_signup||0);
    const pending=rows.filter(r=>["pending_validation","under_review","submitted"].includes(r.status)).length;
    title.textContent=count&&signup?"Nouvelles demandes et inscriptions":count?count===1?(pending===1?"Une nouvelle demande est en cours":"Une nouvelle demande a été reçue"):count+(pending===count?" nouvelles demandes sont en cours":" nouvelles demandes ont été reçues"):signup===1?"Une nouvelle inscription a été faite":signup+" nouvelles inscriptions ont été faites";
    desc.textContent=displayOnReturn?"Voici les nouvelles activités non consultées depuis votre dernière visite.":"Une nouvelle activité vient d’arriver dans OVR Admin.";
    if(total>rows.length)desc.textContent+=" D’autres alertes seront affichées après celles-ci.";
    list.replaceChildren();
    for(const {config,items} of groups){
     const card=node("section","admin-attention-group"),info=node("div","admin-attention-info");
     const countInKind=counts[items[0].kind]||items.length;
     info.append(node("span","admin-attention-universe",config.brand),node("strong","admin-attention-group-title",countInKind+" "+(countInKind===1?config.singular.toLowerCase():config.plural.toLowerCase())));
     const button=node("button","admin-attention-open",config.action+" →");button.type="button";
     button.addEventListener("click",()=>void acknowledge(items,config.where));card.append(info,button);list.append(card);
    }
    status.textContent="";
    if(acknowledging)setBusy(true);
   }
   if(!dialog.open){dialog.showModal();title.focus({preventScroll:true});}
  }
  async function poll(){
   if(!canShow()||acknowledging)return;
   if(loading){queue=true;return;}
   loading=true;
   try{
    const {data,error}=await client.rpc("ovr_admin_attention_alerts",{p_limit:100});
    if(!live||workspace.hidden)return;
    if(error||!Array.isArray(data?.alerts)||!Number.isInteger(data.total))throw Error();
    const seen=new Set();
    rows=data.alerts.filter(r=>isId(r?.id)&&Object.hasOwn(kinds,r.kind)&&!seen.has(r.id)&&seen.add(r.id));
    total=data.total;
    counts=Object.fromEntries(Object.keys(kinds).map(kind=>[kind,Number.isInteger(data.counts?.[kind])?data.counts[kind]:rows.filter(r=>r.kind===kind).length]));
    if(initial||absence)displayOnReturn=rows.length>0;
    else if(!dialog.open)displayOnReturn=false;
    initial=false;absence=false;
    render();
   }catch{if(live&&dialog.open)status.textContent="Actualisation momentanément indisponible. Réessayez dans quelques instants.";}
   finally{loading=false;if(queue){queue=false;void poll();}}
  }
  async function acknowledge(items,where){
   if(!canShow()||acknowledging)return;
   const ids=items.map(r=>r.id);if(!ids.length)return;
   setBusy(true);status.textContent="Enregistrement…";
   try{
    const {data,error}=await client.rpc("ovr_admin_ack_attention_alerts",{p_alert_ids:ids});
    if(!live||workspace.hidden)return;
    if(error||!Number.isInteger(data?.acknowledged))throw Error();
    const removed=new Set(ids);for(const r of rows.filter(r=>removed.has(r.id)))counts[r.kind]=Math.max(0,(counts[r.kind]||0)-1);rows=rows.filter(r=>!removed.has(r.id));total=Math.max(0,total-ids.length);signature="";
    if(dialog.open)dialog.close();
    if(where){openSection(...where);void refreshData();}
    setBusy(false);render();void poll();
   }catch{if(live){status.textContent="Impossible d’enregistrer votre lecture. Réessayez.";setBusy(false);}}
  }
  close.addEventListener("click",()=>void acknowledge([...rows]));
  dialog.addEventListener("cancel",e=>e.preventDefault());
  const visibility=()=>{if(document.visibilityState==="hidden"){absence=true;return;}void poll();};
  const focus=()=>void poll();
  document.addEventListener("visibilitychange",visibility);window.addEventListener("focus",focus);
  try{channel=client.channel("ovr-admin-attention-signal").on("postgres_changes",{event:"UPDATE",schema:"public",table:"ovr_admin_attention_signal"},()=>void poll()).subscribe();}catch{}
  interval=setInterval(poll,3000);void poll();
  return {refresh:poll,stop(){live=false;clearInterval(interval);document.removeEventListener("visibilitychange",visibility);window.removeEventListener("focus",focus);if(channel)try{void client.removeChannel(channel);}catch{}if(dialog.open)dialog.close();dialog.remove();rows=[];}};
 }
 window.OVRAdminAttention=Object.freeze({mount});
})();
