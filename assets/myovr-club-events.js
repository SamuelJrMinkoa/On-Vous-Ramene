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
    awaiting_estimate:"Votre demande est enregistrée et attend une estimation. Suivez-la dans Mes réservations.",
    awaiting_payment:"Un règlement reste attendu. Suivez votre demande dans Mes réservations.",
    awaiting_ovr_validation:"Votre demande est enregistrée. Consultez le statut du trajet dans Mes réservations."
  };
  function field(name,title,type,value,opts={}){
    const l=E("label",title), x=E("input");
    x.type=type;x.name=name;x.required=true;x.value=value||"";
    if(opts.autocomplete)x.autocomplete=opts.autocomplete;
    if(opts.maxLength)x.maxLength=opts.maxLength;
    l.append(x);return l;
  }
  function pickupConflict(error){
    return error?.code==="23P01";
  }
  function pickupPicker(client,eventId,draft={}){
    const mount=E("div",null,"myovr-event-slot-picker");
    const notice=E("p","Créneau obligatoire pour tous les salariés","myovr-event-slot-notice");
    const help=E("p","Les créneaux sont espacés de 30 minutes. Choisissez un horaire disponible, en heure de Paris.");
    const status=E("p",null,"myovr-event-slot-feedback");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
    const dateSelect=E("select"),timeSelect=E("select");
    dateSelect.name="pickup_date";timeSelect.name="pickup_time";dateSelect.required=timeSelect.required=true;
    dateSelect.setAttribute("aria-label","Date de prise en charge");timeSelect.setAttribute("aria-label","Créneau de prise en charge");
    const dateLabel=E("label","Date de prise en charge"),timeLabel=E("label","Créneau de prise en charge");
    dateLabel.append(dateSelect);timeLabel.append(timeSelect);
    const refresh=action("Actualiser les créneaux");
    refresh.type="button";
    const choices=E("div",null,"myovr-event-slot-fields");choices.append(dateLabel,timeLabel);
    mount.append(notice,help,choices,status,refresh);
    const option=(label,value)=>{const item=E("option",label);item.value=value;return item;};
    const dateLabelFor=key=>{const [y,m,d]=key.split("-");return d+"/"+m+"/"+y;};
    const timeLabelFor=key=>key.slice(11,13)+" h "+key.slice(14,16);
    const valid=s=>typeof s==="string"&&/^\d{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])T([01][0-9]|2[0-3]):(00|30):00$/.test(s);
    let loadNumber=0,loading=false,selectedDate=draft.pickup_date||"",selectedTime=draft.pickup_time||"";
    let available=[];
    function renderDates(){
      const dates=[...new Set(available.map(value=>value.slice(0,10)))];
      dateSelect.replaceChildren(option("Choisir une date",""),...dates.map(x=>option(dateLabelFor(x),x)));
      dateSelect.value=dates.includes(selectedDate)?selectedDate:(dates.length===1?dates[0]:"");
      selectedDate=dateSelect.value;
      dateSelect.disabled=loading||!dates.length;
    }
    function renderTimes(){
      const times=available.filter(value=>selectedDate&&value.startsWith(selectedDate+"T"));
      timeSelect.replaceChildren(option("Choisir un créneau",""),...times.map(x=>option(timeLabelFor(x),x)));
      timeSelect.value=times.includes(selectedTime)?selectedTime:"";
      selectedTime=timeSelect.value;
      timeSelect.disabled=loading||!times.length;
    }
    async function reload({conflict=false}={}){
      const generation=++loadNumber;
      const previousTime=selectedTime;
      loading=true;
      if(conflict)selectedTime="";
      dateSelect.disabled=timeSelect.disabled=refresh.disabled=true;
      status.textContent=conflict?"Ce créneau n’est plus disponible. Actualisation des horaires…":"Recherche des horaires disponibles…";
      try{
        const {data,error}=await client.rpc("myovr_list_club_event_pickup_slots",{p_event_id:eventId});
        if(generation!==loadNumber||!mount.isConnected)return;
        if(error||!Array.isArray(data))throw new Error();
        available=[...new Set(data.map(row=>String(row?.pickup_local||"").replace(" ","T")).filter(valid))].sort();
        loading=false;renderDates();renderTimes();
        status.textContent=!available.length?"Aucun créneau disponible pour le moment."
          :conflict||(previousTime&&!selectedTime)?"Ce créneau n’est plus disponible. Choisissez un autre horaire."
          :selectedDate?"Choisissez l’un des créneaux de cette date.":"Choisissez d’abord une date disponible.";
      }catch{
        if(generation!==loadNumber||!mount.isConnected)return;
        available=[];loading=false;renderDates();renderTimes();
        status.textContent="Impossible de charger les créneaux. Actualisez pour réessayer.";
      }finally{if(generation===loadNumber&&mount.isConnected){loading=false;refresh.disabled=false;}}
    }
    dateSelect.addEventListener("change",()=>{selectedDate=dateSelect.value;selectedTime="";renderTimes();void reload();});
    timeSelect.addEventListener("change",()=>{selectedTime=timeSelect.value;});
    refresh.addEventListener("click",()=>void reload());
    dateSelect.replaceChildren(option("Choisir une date",""));
    timeSelect.replaceChildren(option("Choisir un créneau",""));
    dateSelect.disabled=timeSelect.disabled=true;
    return {mount,reload,value:()=>!loading&&available.includes(timeSelect.value)&&timeSelect.value.startsWith(dateSelect.value+"T")?timeSelect.value:null};
  }
  async function setParticipation(client, params) {
    const {data,error}=await client.rpc("myovr_set_club_event_participation",params);
    if(error || !data){
      const failure=new Error("Impossible d’enregistrer votre réponse pour l’instant.");
      failure.code=error?.code;throw failure;
    }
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
        field("destination_postcode","Code postal","text",info.destination_postcode,{autocomplete:"postal-code",maxLength:12})
      );
      const picker=pickupPicker(client,id,{pickup_date:local.slice(0,10)||entry.event_date,pickup_time:local});
      f.append(picker.mount);
      const save=action("Confirmer ma demande de course",true);
      save.type="submit";
      const back=action("Retour");
      back.addEventListener("click",()=>showParticipation(client,entry,slot,{...info,state:info.attends===true?"invited":info.state},profile,current));
      f.append(save,back);slot.append(f,feedback);void picker.reload();
      f.addEventListener("submit",async e=>{
        e.preventDefault();
        if(save.disabled||!f.reportValidity())return;
        const pickup=picker.value();
        if(!pickup){feedback.textContent="Choisissez un créneau disponible avant de continuer.";return;}
        const v=Object.fromEntries(new FormData(f).entries());
        save.disabled=back.disabled=true;
        feedback.textContent="Enregistrement en cours…";
        try{
          const answer=await setParticipation(client,{p_event_id:id,p_attends:true,
            p_first_name:v.first_name.trim(),p_last_name:v.last_name.trim(),
            p_destination_line:v.destination_line.trim(),p_destination_postcode:v.destination_postcode.trim(),p_destination_city:v.destination_city.trim(),
            p_pickup_local:pickup});
          if(current===generation&&answer.booking_id)window.dispatchEvent(new Event('myovr:club-ride-saved'));
          showParticipation(client,entry,slot,answer,profile,current);
        }catch(error){
          if(current!==generation||!slot.isConnected)return;
          if(pickupConflict(error)){
            feedback.textContent="Vos informations sont conservées. Sélectionnez un autre créneau.";
            await picker.reload({conflict:true});
          }else{
            feedback.textContent=error.message;
            if(error?.code==="22023")await picker.reload();
          }
        }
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
      respond.classList.add("myovr-club-event-open");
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
  const extra=dialog?.querySelector("[data-answer-form]");
  let answering=null;
  if(dialog){
    dialog.addEventListener("cancel",event=>event.preventDefault());
    window.addEventListener("keydown",event=>{
      if(dialog.open&&event.key==="Escape"){event.preventDefault();event.stopPropagation();}
    },true);
    dialog.querySelector("[data-answer-yes]").addEventListener("click",()=>void answer(true));
    dialog.querySelector("[data-answer-no]").addEventListener("click",()=>void answer(false));
  }
  const titles={1:"Vous avez reçu une invitation",2:"Vos coordonnées",3:"Votre adresse de retour",4:"Votre horaire de prise en charge"};
  const pendingRequests=client=>Promise.resolve(client.rpc("myovr_unfinished_club_event_invitations"));
  function updateStep(context, step) {
    if(!extra||answering!==context||context.current!==generation)return;
    const entry=context.queue[0];
    context.step=step;
    const draft=context.drafts.get(entry.event_id)||{
      first_name:context.profile?.first_name||"", last_name:context.profile?.last_name||"",
      destination_line:context.profile?.home_address||"", pickup_date:entry.event_date||""
    };
    context.drafts.set(entry.event_id,draft);
    const heading=dialog.querySelector("h2");
    const one=step===1;
    heading.textContent=titles[step];
    dialog.querySelector("[data-answer-progress]").textContent="Étape "+step+" sur 4";
    dialog.querySelector("[data-answer-progress]").setAttribute("aria-valuenow",String(step));
    dialog.querySelector("#myovr-invitation-question").textContent=one?"Allez-vous participer à cet événement ?":"";
    dialog.querySelector("[data-answer-choice]").hidden=!one;
    dialog.querySelector(".myovr-invitation-help").hidden=!one;
    dialog.querySelector("[data-answer-feedback]").textContent="";
    extra.hidden=one;extra.replaceChildren();
    if(!one){
      const f=E("form",null,"myovr-invitation-form");
      let picker=null;
      const add=(name,label,type,opts={})=>f.append(field(name,label,type,draft[name],opts));
      if(step===2){
        add("first_name","Prénom","text",{autocomplete:"given-name",maxLength:100});
        add("last_name","Nom","text",{autocomplete:"family-name",maxLength:100});
      }else if(step===3){
        add("destination_line","Adresse de destination","text",{autocomplete:"street-address",maxLength:220});
        add("destination_postcode","Code postal","text",{autocomplete:"postal-code",maxLength:5});
        const postal=f.elements.destination_postcode;
        postal.inputMode="numeric";postal.pattern="[0-9]{5}";postal.title="Cinq chiffres";
        add("destination_city","Ville","text",{autocomplete:"address-level2",maxLength:100});
      }else{
        const departure=E("p","Départ : "+(entry.venue||"lieu de l’événement"),"myovr-invitation-pickup");
        extra.append(departure);
        picker=pickupPicker(context.client,entry.event_id,draft);
        context.pickupPicker=picker;
        f.append(picker.mount);
      }
      const buttons=E("div",null,"myovr-invitation-actions");
      const next=E("button",step===4?"Envoyer ma demande de course":"Suivant","myovr-invitation-primary");
      next.type="submit";
      const back=E("button","Retour","myovr-invitation-secondary");back.type="button";
      buttons.append(next,back);f.append(buttons);extra.append(f);
      if(picker)void picker.reload();
      const saveDraft=()=>Object.assign(draft,Object.fromEntries(new FormData(f).entries()));
      back.addEventListener("click",()=>{if(context.waiting)return;saveDraft();updateStep(context,step-1);});
      f.addEventListener("submit",event=>{
        event.preventDefault();
        if(context.waiting||!f.reportValidity())return;
        saveDraft();
        if(step<4)updateStep(context,step+1);
        else {
          const pickup=picker?.value();
          if(!pickup){dialog.querySelector("[data-answer-feedback]").textContent="Choisissez un créneau disponible avant de continuer.";return;}
          void answer(true, {...draft,pickup_local:pickup});
        }
      });
    }
    heading.focus();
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
    if(!dialog.open)dialog.showModal();
    updateStep(context,entry.needs_trip===true?2:1);
  }
  async function answer(attends, draft=null){
    const context=answering, entry=context?.queue[0];
    if(!context||context.waiting||!entry||context.current!==generation)return;
    if(attends&&!draft&&entry.needs_trip===true){updateStep(context,2);return;}
    const buttons=dialog.querySelectorAll("button");
    const feedback=dialog.querySelector("[data-answer-feedback]");
    context.waiting=true;buttons.forEach(b=>b.disabled=true);
    feedback.textContent=draft?"Enregistrement de votre demande…":"Enregistrement de votre réponse…";
    try{
      const payload={p_event_id:entry.event_id,p_attends:attends};
      if(draft)Object.assign(payload,{p_first_name:String(draft.first_name||"").trim(),p_last_name:String(draft.last_name||"").trim(),
        p_destination_line:String(draft.destination_line||"").trim(),p_destination_postcode:String(draft.destination_postcode||"").trim(),
        p_destination_city:String(draft.destination_city||"").trim(),p_pickup_local:draft.pickup_local});
      const {data,error}=await context.client.rpc("myovr_set_club_event_participation",payload);
      if(context.current!==generation||answering!==context)return;
      if(draft&&pickupConflict(error)){
        const stored=context.drafts.get(entry.event_id);
        if(stored)stored.pickup_time="";
        feedback.textContent="Vos coordonnées et votre adresse sont conservées. Choisissez un nouveau créneau.";
        await context.pickupPicker?.reload({conflict:true});
        return;
      }
      if(["22023","42501","23505"].includes(error?.code)){
        const latest=await pendingRequests(context.client);
        if(context.current!==generation||answering!==context)return;
        if(!latest.error&&Array.isArray(latest.data)&&!latest.data.some(row=>row.event_id===entry.event_id)){
          context.queue=latest.data;
          state.textContent="Cette invitation n’attend plus de réponse.";
          showNextInvitation(context);return;
        }
      }
      if(error||data?.attends!==attends||(draft&&!data?.booking_id)){
        if(draft&&error?.code==="22023"){
          feedback.textContent="Vérifiez l’adresse, vos coordonnées et choisissez un créneau disponible.";
          await context.pickupPicker?.reload();
          return;
        }
        throw new Error();
      }
      if(attends&&!draft){
        entry.needs_trip=true;updateStep(context,2);return;
      }
      context.queue.shift();context.drafts.delete(entry.event_id);
      if(draft){context.chosen=entry.event_id;window.dispatchEvent(new Event('myovr:club-ride-saved'));}
      state.textContent=draft?"Votre demande de course a bien été enregistrée.":"Votre refus a été enregistré. Aucune course n’a été créée.";
      ui.hidden=false;
      if(!context.queue.length){
        const latest=await pendingRequests(context.client).catch(()=>null);
        if(context.current!==generation||answering!==context)return;
        if(!latest?.error&&Array.isArray(latest?.data))context.queue=latest.data.filter(row=>row.event_id!==entry.event_id);
        if(!context.queue.length&&!context.chosen)showRows(context.client,context.rows,context.profile,context.current,entry.event_id);
      }
      showNextInvitation(context);
    }catch{if(context.current===generation&&answering===context)feedback.textContent="Impossible d’enregistrer pour le moment. Réessayez.";}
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
        pendingRequests(client).catch(()=>null)
      ]);
      if(current!==generation)return;
      const rows=!events.error&&Array.isArray(events.data)?events.data:[];
      const profile=event.detail?.profile;
      const queue=!pendingInvitations?.error&&Array.isArray(pendingInvitations?.data)?[...pendingInvitations.data]:[];
      const first=queue.findIndex(entry=>entry.event_id===highlight);
      if(first>0)queue.unshift(queue.splice(first,1)[0]);
      const useModal=queue.length>0&&dialog&&typeof dialog.showModal==="function";
      showRows(client,rows,profile,current,useModal?null:highlight);
      if(useModal)showNextInvitation({client,current,queue,rows,profile,chosen:null,waiting:false,drafts:new Map()});
      else if(highlight){document.querySelector('[data-myovr-view="overview"]')?.click();ui.scrollIntoView({block:"start"});}
    }catch{if(current===generation&&token){state.textContent="L’invitation n’a pas pu être chargée pour l’instant.";ui.hidden=false;}}
    finally{if(readyGeneration===current)readyGeneration=null;}
  });
  window.addEventListener("myovr:signed-out",()=>{
    generation+=1;activeUser=null;answering=null;if(dialog?.open)dialog.close();state.textContent="";list.replaceChildren();ui.hidden=true;
  });
})();
