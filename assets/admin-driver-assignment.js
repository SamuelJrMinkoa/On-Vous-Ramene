(() => {
  const client = window.ovrSupabase;
  if (!client) return;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const states = new Set(["pending_validation","under_review","accepted"]);
  let active;
  const el = (tag,text,css) => { const n=document.createElement(tag); if (text) n.textContent=text; if(css) n.className=css; return n; };
  const button = (text, css="button button-secondary") => { const n=el("button",text,css); n.type="button"; return n; };
  function open(booking, onAssigned) {
    if (!uuid.test(booking?.id || "") || !states.has(booking.status) || !(Date.parse(booking.pickup_at)>Date.now())) return;
    if (active?.open) return;
    const dialog=el("dialog","","admin-assign-dialog");
    active=dialog;
    const title=el("h2","Attribuer la course"); title.id="admin-driver-assignment-title";
    dialog.setAttribute("aria-labelledby",title.id);
    const subtitle=el("p",booking.reservation_number || "Réservation myOVR");
    const note=el("p","Le chauffeur choisi verra la course dans son espace. Le statut de la réservation ne changera pas.");
    const message=el("p"); message.setAttribute("role","status"); message.setAttribute("aria-live","polite");
    const form=el("form","","portal-form");
    const label=el("label","Profil chauffeur validé");
    const select=el("select"); select.required=true;
    label.append(select);
    const submit=button("Confirmer l’attribution","button button-primary");
    submit.type="submit"; submit.disabled=true;
    form.hidden=true; form.append(label,submit);
    const close=button("Fermer"); const refresh=button("Actualiser la liste"); refresh.hidden=true;
    const reminder=el("p","Après confirmation, la course s’affichera dans les demandes myOVR de l’espace chauffeur.","admin-assign-driver-reminder");
    dialog.append(title,subtitle,note,message,form,refresh,reminder,close); document.body.append(dialog);
    let busy=false; let generation=0;
    const live=()=>active===dialog&&dialog.open;
    const setBusy=v=>{busy=v;select.disabled=v;submit.disabled=v||!select.value;close.disabled=v;refresh.disabled=v;};
    close.addEventListener("click",()=>{if(!busy)dialog.close();});
    dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
    dialog.addEventListener("close",()=>{if(active===dialog)active=null;dialog.remove();});
    select.addEventListener("change",()=>{submit.disabled=!select.value||busy;});
    async function load() {
      const current=++generation;
      form.hidden=true;refresh.hidden=true;message.textContent="Recherche des profils chauffeurs…";
      try {
        const {data,error}=await client.rpc("ovr_admin_myovr_assignment_options",{p_booking_id:booking.id});
        if (!live()||current!==generation) return;
        if(error||!data)throw new Error();
        if(data.state==="assigned"){
          const d=data.driver;
          message.textContent=(d?.source==="admin"?"Course attribuée à ":"Course déjà acceptée par ")+(d?.name||"un chauffeur")+
            (d?.active===false?" (profil non actif).":".");
          return;
        }
        if(data.state!=="available"){message.textContent="Cette réservation ne peut plus être attribuée.";return;}
        const rows=Array.isArray(data.drivers)?data.drivers.filter(d=>uuid.test(d?.driver_id||"")):[];
        if(!rows.length){message.textContent="Aucun chauffeur validé et éligible pour cette réservation.";refresh.hidden=false;return;}
        const placeholder=el("option","Sélectionner un chauffeur"); placeholder.value="";
        select.replaceChildren(placeholder,...rows.map(d=>{const o=el("option",d.name||"Chauffeur OVR");o.value=d.driver_id;return o;}));
        message.textContent="";form.hidden=false;refresh.hidden=false;select.focus();
      } catch { if(live()){message.textContent="Impossible de charger les chauffeurs. Réessayez.";refresh.hidden=false;} }
      finally {if(live())setBusy(false);}
    }
    refresh.addEventListener("click",load);
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(!live()||busy||!uuid.test(select.value))return;
      const driverId=select.value, driverName=select.selectedOptions[0]?.textContent||"le chauffeur";
      if(!window.confirm("Attribuer la course "+(booking.reservation_number||"sélectionnée")+" à "+driverName+" ?"))return;
      setBusy(true);message.textContent="Attribution en cours…";
      try{
        const {data,error}=await client.rpc("ovr_admin_assign_myovr_driver",{p_booking_id:booking.id,p_driver_id:driverId});
        if(!live())return;
        if(error||!data)throw new Error();
        if(data.state==="assigned"){
          form.hidden=true;refresh.hidden=true;message.textContent="Course attribuée à "+driverName+".";
          if(typeof onAssigned==="function") onAssigned(driverName);
          return;
        }
        const failures={conflict:"Un autre chauffeur a déjà cette course.",unavailable:"Cette réservation ne peut plus être attribuée.",driver_ineligible:"Ce profil n’est plus éligible.",driver_declined:"Ce chauffeur avait refusé cette demande.",driver_unavailable:"Ce chauffeur n’est pas disponible sur ce créneau ou le règlement n’est pas confirmé."};
        message.textContent=failures[data.state]||"Attribution non confirmée. Actualisez avant de réessayer.";
        form.hidden=true;refresh.hidden=false;
      }catch{if(live()){message.textContent="Attribution non confirmée. Actualisez avant de réessayer.";form.hidden=true;refresh.hidden=false;}}
      finally{if(live())setBusy(false);}
    });
    dialog.showModal();void load();
  }
  const isAvailable=booking=>states.has(booking?.status)&&Date.parse(booking.pickup_at)>Date.now();
  const validAssignment=data=>data?.state==="assigned"&&data.driver?.active===true&&uuid.test(data.driver?.driver_id||"");
  let running=0;
  const queue=[];
  function drain(){
    while(running<4&&queue.length){
      const job=queue.shift();running++;
      Promise.resolve().then(job.work).then(job.resolve,job.reject).finally(()=>{running--;drain();});
    }
  }
  function bounded(work){return new Promise((resolve,reject)=>{queue.push({work,resolve,reject});drain();});}
  function mountInline(container,booking,onState,onAssigned,lazy=true){
    const select=el("select","","admin-inline-driver-select");
    select.setAttribute("aria-label","Chauffeur pour "+(booking.reservation_number||"la réservation"));select.hidden=true;select.disabled=true;
    const assign=button("Attribuer","button button-primary");assign.hidden=true;assign.disabled=true;
    const refresh=button("Charger les chauffeurs");const status=el("small","","admin-assign-row-result");status.setAttribute("role","status");
    container.replaceChildren(select,assign,refresh,status);
    let busy=false,confirmed=false,observer;
    const live=()=>container.isConnected;
    const gate=value=>{confirmed=value===true;onState?.(confirmed);};
    gate(false);
    const updateBusy=value=>{busy=value;refresh.disabled=value;select.disabled=value;assign.disabled=value||!select.value;};
    async function read(){
      if(!live()||busy)return false;
      observer?.disconnect();gate(false);updateBusy(true);
      select.hidden=true;assign.hidden=true;refresh.hidden=true;status.textContent="Vérification des chauffeurs…";
      try{
        const result=await bounded(()=>live()?client.rpc("ovr_admin_myovr_assignment_options",{p_booking_id:booking.id}):null);
        if(!live())return false;
        if(!result||result.error||!result.data)throw Error();
        const data=result.data;
        if(data.state==="assigned"){
          const valid=validAssignment(data);
          status.textContent=(valid?"Attribuée à ":"Attribution non valide : ")+(data.driver?.name||"Chauffeur OVR")+(valid?"":" (profil inéligible)");
          gate(valid&&isAvailable(booking));refresh.textContent="Vérifier l’attribution";return confirmed;
        }
        if(data.state!=="available"||!isAvailable(booking)){status.textContent="Attribution indisponible.";return false;}
        const drivers=Array.isArray(data.drivers)?data.drivers.filter(d=>uuid.test(d?.driver_id||"")):[];
        if(!drivers.length){status.textContent="Aucun chauffeur éligible.";return false;}
        const placeholder=el("option","Choisir un chauffeur");placeholder.value="";
        select.replaceChildren(placeholder,...drivers.map(d=>{const option=el("option",d.name||"Chauffeur OVR");option.value=d.driver_id;return option;}));
        select.hidden=false;assign.hidden=false;status.textContent="Sélectionnez puis cliquez sur Attribuer.";return false;
      }catch{if(live())status.textContent="Vérification indisponible. Réessayez.";return false;}
      finally{if(live()){updateBusy(false);refresh.hidden=false;if(!confirmed)refresh.textContent="Actualiser";}}
    }
    refresh.addEventListener("click",read);
    select.addEventListener("change",()=>{assign.disabled=busy||!select.value;});
    assign.addEventListener("click",async()=>{
      if(!live()||busy||!uuid.test(select.value)||!isAvailable(booking))return;
      const driverId=select.value;
      if(!window.confirm("Attribuer la course "+(booking.reservation_number||"sélectionnée")+" à "+(select.selectedOptions[0]?.textContent||"ce chauffeur")+" ?"))return;
      gate(false);updateBusy(true);status.textContent="Attribution en cours…";
      let saved=false;
      try{
        const {data,error}=await client.rpc("ovr_admin_assign_myovr_driver",{p_booking_id:booking.id,p_driver_id:driverId});
        saved=!error&&data?.state==="assigned";
      }catch{}
      finally{if(live())updateBusy(false);}
      if(!live())return;
      const verified=await read();
      if(saved&&verified)onAssigned?.();
      else if(!verified)status.textContent="Attribution non confirmée. "+status.textContent;
    });
    if(isAvailable(booking)){
      if(lazy&&typeof IntersectionObserver==="function"){
        observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();void read();}});
        observer.observe(container);
      }else if(!lazy)void read();
    }else{refresh.hidden=true;status.textContent="—";}
    return {verify:read,confirmed:()=>confirmed};
  }
  window.OVRAdminDriverAssignment=Object.freeze({open,isAvailable,mountInline,validAssignment});
  client.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT")active?.close();});
})();
