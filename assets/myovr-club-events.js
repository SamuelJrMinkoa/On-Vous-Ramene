(function () {
  "use strict";
  const key = "ovr.myovr.pending-club-event.v1";
  const hash = new URLSearchParams(location.hash.slice(1));
  const raw = hash.get("evenement");
  const valid = value => /^[A-Za-z0-9_-]{32,128}$/.test(value || "");
  let inMemory = null;
  let generation = 0;
  let activeUser = null;
  let readyGeneration = null;
  function remember(token) {
    inMemory={token,savedAt:Date.now()};
    try { localStorage.setItem(key,JSON.stringify(inMemory)); } catch {}
  }
  function pending() {
    try {
      const current=JSON.parse(localStorage.getItem(key) || "null") || inMemory;
      if(valid(current?.token)&&Date.now()-current.savedAt<=7*86400000)return current.token;
    } catch { if(valid(inMemory?.token))return inMemory.token; }
    return null;
  }
  function clear(token) {
    if(pending()!==token)return;
    inMemory=null;
    try{localStorage.removeItem(key);}catch{}
  }
  if(raw!==null){
    if(valid(raw))remember(raw);
    hash.delete("evenement");
    const clean=new URL(location.href);
    clean.hash=hash.toString();
    clean.searchParams.delete("invitation");
    history.replaceState(history.state,"",clean.href);
  }
  const guestNote=document.getElementById("myovr-club-invite-note");
  if(guestNote && pending()) guestNote.hidden=false;
  const ui=document.getElementById("myovr-club-events");
  if(!ui) return;
  const list=ui.querySelector("[data-club-event-list]"), state=ui.querySelector("[data-club-event-status]");
  const date=d=>{const m=String(d||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?m[3]+"/"+m[2]+"/"+m[1]:"";};
  const E=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const action=(text,primary=false)=>{const b=E("button",text,"button "+(primary?"button-primary":"button-secondary"));b.type="button";return b;};
  const statuses={
    invited:"Confirmez votre participation pour préparer votre retour.",
    declined:"Vous avez indiqué que vous ne participerez pas. Aucune course n’a été créée.",
    awaiting_details:"Complétez les informations de votre trajet.",
    awaiting_estimate:"Votre demande individuelle a été enregistrée. Elle ne s’affiche pas encore dans Mes réservations.",
    awaiting_payment:"Votre course n’est pas encore active. Elle apparaîtra dans Mes réservations après confirmation de votre paiement.",
    awaiting_ovr_validation:"Votre course est encore en cours de validation. Elle ne s’affiche pas encore dans Mes réservations."
  };
  function field(name,title,type,value,opts={}){
    const l=E("label",title), x=E("input");
    x.type=type;x.name=name;x.required=true;x.value=value||"";
    if(opts.autocomplete)x.autocomplete=opts.autocomplete;
    if(opts.maxLength)x.maxLength=opts.maxLength;
    l.append(x);return l;
  }
  async function setParticipation(client, params) {
    const {data,error}=await client.rpc("myovr_set_club_event_participation",params);
    if(error || !data)throw new Error("Impossible d’enregistrer votre réponse pour l’instant.");
    return data;
  }
  function showParticipation(client,entry,slot,details,profile,current,showForm=false){
    if(current!==generation||!slot.isConnected)return;
    const info=details||{}, id=entry.event_id;
    slot.replaceChildren();
    slot.append(E("p",statuses[info.state]||statuses.invited));
    if(info.reservation_visible===true){
      slot.append(E("p","Votre course individuelle est accessible dans Mes réservations."));
      return;
    }
    const due=Number(info.employee_due_cents);
    if(info.state==="awaiting_payment"&&Number.isInteger(due)&&due>0){
      const amount=new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"}).format(due/100);
      slot.append(E("p","Part à votre charge : "+amount+"."));
    }
    const feedback=E("p");feedback.setAttribute("role","status");
    if (showForm || info.state==="awaiting_details") {
      const f=E("form",null,"portal-form myovr-club-event-form");
      const pickupNotice=E("p","Départ : "+(info.pickup_venue||entry.venue||"lieu de l’événement"),"myovr-club-event-pickup");
      slot.append(pickupNotice);

      const local=String(info.pickup_local||"").replace(" ","T");
      f.append(
        field("last_name","Nom","text",info.last_name||profile?.last_name,{autocomplete:"family-name",maxLength:100}),
        field("first_name","Prénom","text",info.first_name||profile?.first_name,{autocomplete:"given-name",maxLength:100}),
        field("destination_line","Adresse de destination","text",info.destination_line||profile?.home_address,{autocomplete:"street-address",maxLength:240}),
        field("destination_city","Ville","text",info.destination_city,{autocomplete:"address-level2",maxLength:100}),
        field("destination_postcode","Code postal","text",info.destination_postcode,{autocomplete:"postal-code",maxLength:12}),
        field("pickup_date","Date de prise en charge","date",local.slice(0,10)||entry.event_date),
        field("pickup_time","Heure souhaitée de prise en charge (heure de Paris)","time",local.slice(11,16))
      );
      const save=action("Confirmer ma demande de course",true);
      save.type="submit";
      const back=action("Retour");
      back.addEventListener("click",()=>showParticipation(client,entry,slot,{...info,state:info.attends===true?"invited":info.state},profile,current));
      f.append(save,back);slot.append(f,feedback);
      f.addEventListener("submit",async e=>{
        e.preventDefault();
        if(save.disabled||!f.reportValidity())return;
        const v=Object.fromEntries(new FormData(f).entries());
        save.disabled=back.disabled=true;
        feedback.textContent="Enregistrement en cours…";
        try{
          const answer=await setParticipation(client,{p_event_id:id,p_attends:true,
            p_first_name:v.first_name.trim(),p_last_name:v.last_name.trim(),
            p_destination_line:v.destination_line.trim(),p_destination_postcode:v.destination_postcode.trim(),p_destination_city:v.destination_city.trim(),
            p_pickup_local:v.pickup_date+"T"+v.pickup_time+":00"});
          showParticipation(client,entry,slot,answer,profile,current);
        }catch(error){if(current===generation&&slot.isConnected)feedback.textContent=error.message;}
        finally{save.disabled=back.disabled=false;}
      });
      return;
    }
    if (!["invited","declined"].includes(info.state||"invited")) return;
    const yes=action("Oui, je confirme",true);
    const no=action("Non, je ne participerai pas");
    slot.append(E("p","Confirmez-vous votre participation à cet événement ?"),yes,no,feedback);
    yes.addEventListener("click",()=>showParticipation(client,entry,slot,info,profile,current,true));
    no.addEventListener("click",async()=>{
      if(no.disabled)return;
      no.disabled=yes.disabled=true;feedback.textContent="Enregistrement en cours…";
      try{const answer=await setParticipation(client,{p_event_id:id,p_attends:false});showParticipation(client,entry,slot,answer,profile,current);}
      catch(error){if(current===generation&&slot.isConnected)feedback.textContent=error.message;}
      finally{no.disabled=yes.disabled=false;}
    });
  }
  function showRows(client,rows,profile,current,highlight){
    list.replaceChildren();
    for(const entry of rows){
      const card=E("article",null,"myovr-club-event");
      card.append(E("h3",entry.event_name||"Événement OVR Club"));
      card.append(E("p",[date(entry.event_date),String(entry.start_time||"").slice(0,5),entry.venue].filter(Boolean).join(" · ")));
      const slot=E("div",null,"myovr-club-event-actions");
      const respond=action("Voir mon invitation",true);
      slot.append(respond);card.append(slot);list.append(card);
      async function open(){
        respond.disabled=true;
        const {data,error}=await client.rpc("myovr_get_club_event_participation",{p_event_id:entry.event_id});
        if(current!==generation||!slot.isConnected)return;
        if(!error&&data)showParticipation(client,entry,slot,data,profile,current);
        else{slot.append(E("p","Cette invitation ne peut pas être ouverte pour l’instant."));respond.disabled=false;}
      }
      respond.addEventListener("click",()=>open().catch(()=>{respond.disabled=false;}));
      if(entry.event_id===highlight) open().catch(()=>{respond.disabled=false;});
    }
    ui.hidden=!rows.length&&!state.textContent;
  }
  const dialog=document.getElementById("myovr-club-answer");
  let answering=null;
  if(dialog){
    dialog.addEventListener("cancel",event=>event.preventDefault());
    dialog.querySelector("[data-answer-yes]").addEventListener("click",()=>void answer(true));
    dialog.querySelector("[data-answer-no]").addEventListener("click",()=>void answer(false));
  }
  function showNextInvitation(context){
    if(!dialog||typeof dialog.showModal!=="function"||context.current!==generation)return;
    const entry=context.queue[0];
    if(!entry){
      answering=null;
      if(dialog.open)dialog.close();
      if(context.chosen){
        showRows(context.client,context.rows,context.profile,context.current,context.chosen);
        document.querySelector('[data-myovr-view="overview"]')?.click();
        ui.scrollIntoView({block:"start"});
      }
      return;
    }
    answering=context;
    dialog.querySelector("[data-answer-event]").textContent=entry.event_name||"Événement OVR Club";
    dialog.querySelector("[data-answer-details]").textContent=[date(entry.event_date),String(entry.start_time||"").slice(0,5),entry.venue].filter(Boolean).join(" · ");
    dialog.querySelector("[data-answer-feedback]").textContent="";
    if(!dialog.open)dialog.showModal();
    dialog.querySelector("h2").focus();
  }
  async function answer(attends){
    const context=answering, entry=context?.queue[0];
    if(!context||context.waiting||!entry||context.current!==generation)return;
    const buttons=dialog.querySelectorAll("button");
    const feedback=dialog.querySelector("[data-answer-feedback]");
    context.waiting=true;buttons.forEach(b=>b.disabled=true);
    feedback.textContent="Enregistrement de votre réponse…";
    try{
      const {data,error}=await context.client.rpc("myovr_set_club_event_participation",{p_event_id:entry.event_id,p_attends:attends});
      if(context.current!==generation||answering!==context)return;
      if(error?.code==="22023"||error?.code==="42501"){
        const latest=await context.client.rpc("myovr_pending_club_event_invitations");
        if(context.current!==generation||answering!==context)return;
        if(!latest.error&&Array.isArray(latest.data)&&!latest.data.some(row=>row.event_id===entry.event_id)){
          context.queue=latest.data;
          state.textContent="Cette invitation n’est plus disponible.";
          showNextInvitation(context);
          return;
        }
      }
      if(error||data?.attends!==attends)throw new Error();
      context.queue.shift();
      if(attends)context.chosen=entry.event_id;
      state.textContent=attends?"Participation confirmée. Vous pouvez maintenant préparer votre trajet.":"Votre refus a été enregistré. Aucune course n’a été créée.";
      ui.hidden=false;
      if(!context.queue.length){
        // Pick up additional invitations if the first batch was full.
        const latest=await Promise.resolve(context.client.rpc("myovr_pending_club_event_invitations")).catch(()=>null);
        if(context.current!==generation||answering!==context)return;
        if(!latest?.error&&Array.isArray(latest?.data))context.queue=latest.data.filter(row=>row.event_id!==entry.event_id);
        if(!context.queue.length&&!context.chosen){
          showRows(context.client,context.rows,context.profile,context.current,entry.event_id);
        }
      }
      showNextInvitation(context);
    }catch{if(context.current===generation&&answering===context)feedback.textContent="Impossible d’enregistrer votre réponse. Réessayez.";}
    finally{context.waiting=false;buttons.forEach(b=>b.disabled=false);}
  }
  window.addEventListener("myovr:ready",async event=>{
    const client=window.ovrSupabase, user=event.detail?.user;
    if(!client||!user?.id)return;
    if(activeUser!==user.id){if(dialog?.open)dialog.close();answering=null;activeUser=user.id;generation+=1;state.textContent="";ui.hidden=true;list.replaceChildren();}
    if(readyGeneration===generation||answering?.current===generation)return;
    const current=generation;
    readyGeneration=current;
    const token=pending();
    let highlight=null;
    try {
      state.textContent="";
      if(token){
        const {data,error}=await client.rpc("myovr_redeem_club_event_invite",{p_token:token});
        if(current!==generation)return;
        if(!error){clear(token);highlight=data?.event_id||null;state.textContent="Vous avez reçu une invitation. Confirmez d’abord votre participation.";}
        else if(error.code==="22023"){clear(token);state.textContent="Cette invitation n’est plus disponible. Demandez un nouveau lien à l’organisateur.";}
        else if(error.code==="55000") state.textContent="L’événement est en attente de confirmation par l’organisateur. Gardez votre lien et revenez une fois la demande confirmée.";
        else state.textContent="Impossible de charger l’invitation pour l’instant. Revenez dans votre espace pour réessayer.";
      }
      const [events,pendingInvitations]=await Promise.all([
        client.rpc("myovr_my_club_events"),
        Promise.resolve(client.rpc("myovr_pending_club_event_invitations")).catch(()=>null)
      ]);
      if(current!==generation)return;
      const rows=!events.error&&Array.isArray(events.data)?events.data:[];
      const profile=event.detail?.profile;
      const queue=!pendingInvitations?.error&&Array.isArray(pendingInvitations?.data)?[...pendingInvitations.data]:[];
      const first=queue.findIndex(entry=>entry.event_id===highlight);
      if(first>0)queue.unshift(queue.splice(first,1)[0]);
      const useModal=queue.length>0&&dialog&&typeof dialog.showModal==="function";
      showRows(client,rows,profile,current,useModal?null:highlight);
      if(useModal)showNextInvitation({client,current,queue,rows,profile,chosen:null,waiting:false});
      else if(highlight){document.querySelector('[data-myovr-view="overview"]')?.click();ui.scrollIntoView({block:"start"});}
    }catch{if(current===generation&&token){state.textContent="L’invitation n’a pas pu être chargée pour l’instant.";ui.hidden=false;}}
    finally{if(readyGeneration===current)readyGeneration=null;}
  });
  window.addEventListener("myovr:signed-out",()=>{
    generation+=1;activeUser=null;answering=null;if(dialog?.open)dialog.close();state.textContent="";list.replaceChildren();ui.hidden=true;
  });
})();
