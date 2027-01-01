(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("admin-notice");
  const authFeedback = window.ovrAuthFeedback;
  const authPanel = document.getElementById("admin-auth");
  const workspace = document.getElementById("admin-workspace");
  const mfaGate = document.getElementById("admin-mfa-gate");
  if (!notice) return;
  const ADMIN_EMAIL = "contact@onvousramene.fr";
  let emailMfaPendingSession = "";
  let renderSequence = 0;
  let adminIdleTimer = 0;
  document.getElementById("admin-login-form")?.reset();
  let notificationChannel = null, adminAttention = null;
  function stopAttention(){adminAttention?.stop();adminAttention=null;}
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const money = (cents) => `${(Number(cents || 0) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`;
  function message(text, error) { notice.hidden = !text; notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  function loginMessage(text, error = true) { const form = document.getElementById("admin-login-form"); if (authFeedback) authFeedback.show(form, text, error); else message(text, error); }
  function resetAdminIdleTimer() {
    if (adminIdleTimer) clearTimeout(adminIdleTimer);
    adminIdleTimer = window.setTimeout(async () => {
      try { await client.auth.signOut({ scope: "local" }); } catch (error) { console.error("[OVR Admin] Idle sign-out failed", error); }
      stopAttention();
      workspace.hidden = true;
      authPanel.hidden = false;
      message("Votre session administrateur a expiré après dix minutes d’inactivité. Reconnectez-vous.", true);
    }, 10 * 60 * 1000);
  }
  (() => {
    const id = name => document.getElementById("ovr-driver-invite-" + name);
    const form = id("admin");
    if (!form) return;
    const generation = id("create"), generated = id("generated"), output = id("result"), codeNode = id("code");
    const addressStep = id("address-step"), emailForm = id("email-form"), confirmation = id("confirm-step");
    const status = id("send-status"), confirm = id("confirm"), edit = id("edit"), done = id("done");
    const normalize = value => String(value || "").trim().toLowerCase();
    let invitation = null, recipient = null, sending = false, delivered = false, blocked = false;
    function page(next) {
      generation.hidden = next !== "create";
      addressStep.hidden = next !== "address";
      confirmation.hidden = next !== "confirm";
    }
    function clear() {
      invitation = null; recipient = null; delivered = false; blocked = false;
      codeNode.textContent = ""; generated.hidden = true;
      status.textContent = ""; id("recipient").textContent = "";
      emailForm.reset(); confirm.hidden = false; edit.hidden = false; done.hidden = true;
      page("create");
    }
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (sending) return;
      const button = form.querySelector("button"), email = normalize(form.elements.email.value);
      clear(); button.disabled = true; output.textContent = "Création du code…";
      try {
        const {data,error} = await client.rpc("ovr_driver_invite", {p_email:email});
        if (error || typeof data !== "string" || !data.trim()) {
          output.textContent = error?.code === "42501" ? "Reconnectez-vous à OVR Admin." : "Code non créé. Vérifiez l’adresse ou si un profil existe déjà.";
          return;
        }
        invitation = {code:data.trim(), email};
        codeNode.textContent = invitation.code; generated.hidden = false;
        output.textContent = "Code généré avec succès.";
      } catch { output.textContent = "Impossible de générer le code. Réessayez."; }
      finally {button.disabled = false;}
    });
    id("copy").addEventListener("click", async () => {
      if (!invitation) return;
      try {
        await navigator.clipboard.writeText(invitation.code);
        output.textContent = "Code copié.";
      } catch {
        const range = document.createRange(); range.selectNodeContents(codeNode);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        output.textContent = "Code sélectionné. Copiez-le avec Ctrl+C ou Cmd+C.";
      }
    });
    id("send-open").addEventListener("click", () => {
      if (!invitation) return;
      emailForm.elements.recipient.value = invitation.email;
      id("address-error").textContent = "";
      page("address"); emailForm.elements.recipient.focus();
    });
    id("back").addEventListener("click", () => page("create"));
    emailForm.addEventListener("submit", event => {
      event.preventDefault();
      if (!invitation || sending) return;
      const email = normalize(emailForm.elements.recipient.value);
      if (email !== invitation.email) {
        id("address-error").textContent = "Ce code est lié à une autre adresse. Pour un autre chauffeur, générez un nouveau code.";
        return;
      }
      recipient = email; id("recipient").textContent = email;
      status.textContent = ""; page("confirm"); confirm.focus();
    });
    edit.addEventListener("click", () => {
      if (sending || delivered) return;
      page("address"); emailForm.elements.recipient.focus();
    });
    done.addEventListener("click", () => {
      if (sending) return;
      const wasDelivered = delivered; clear();
      output.textContent = wasDelivered ? "Invitation envoyée." : "";
    });
    confirm.addEventListener("click", async () => {
      if (!invitation || !recipient || recipient !== invitation.email || sending || delivered || blocked) return;
      sending = true; confirm.disabled = true; edit.disabled = true; status.textContent = "Envoi de l’invitation…";
      try {
        const {data,error} = await client.functions.invoke("send-driver-invitation", {body:{code:invitation.code,email:recipient}});
        if (!error && data?.sent === true) {
          delivered = true; status.textContent = data.already_sent ? "Cette invitation a déjà été envoyée." : "Invitation envoyée avec succès à " + recipient + ".";
          confirm.hidden = true; edit.hidden = true; done.hidden = false; return;
        }
        if (!error && ["manual_review","ineligible"].includes(data?.status)) {
          blocked = true;
          status.textContent = data.status === "manual_review" ? "L’envoi doit être vérifié avant de générer un nouveau code." : "Code non valide, expiré ou déjà utilisé. Générez un nouveau code si nécessaire.";
          confirm.hidden = true; edit.hidden = true; done.hidden = false; return;
        }
        status.textContent = !error && data?.status === "in_progress" ? "Un envoi est déjà en cours. Patientez avant de réessayer." : "L’envoi n’est pas confirmé. Vérifiez puis réessayez.";
      } catch {status.textContent = "L’envoi n’est pas confirmé. Réessayez.";}
      finally {sending = false; confirm.disabled = false; edit.disabled = false;}
    });
  })();
  (() => {
    const byId=id=>document.getElementById(id);
    const refresh=byId("ovr-driver-review-refresh");
    if(!refresh)return;
    const day=byId("ovr-driver-filter-day"),moment=byId("ovr-driver-filter-period"),filterStatus=byId("ovr-driver-filter-status");
    const list=byId("ovr-driver-review-list"),notice=byId("ovr-driver-directory-status");
    const prev=byId("ovr-driver-page-prev"),next=byId("ovr-driver-page-next");
    const names={"days":{"mon":"Lundi","tue":"Mardi","wed":"Mercredi","thu":"Jeudi","fri":"Vendredi","sat":"Samedi","sun":"Dimanche"},"periods":{"morning":"Matin","afternoon":"Après-midi","evening":"Soir","night":"Nuit"},"missions":{"with_customer":"Raccompagner un client chez lui dans sa voiture","vehicle_only":"Conduire la voiture d’un client sans lui à bord"}};
    let rows=null,page=0,renderId=0;const limit=18;
    const name=row=>[row.first_name,row.last_name].filter(Boolean).join(" ")||"Chauffeur";
    const state=row=>row.state==="active"?"active":row.state==="suspended"?"suspended":row.photo_status==="rejected"?"rejected":"awaiting";
    const stateName=row=>({active:"Actif",suspended:"Suspendu",rejected:"Photo à remplacer",awaiting:"À vérifier"})[state(row)];
    const say=msg=>{notice.textContent=msg;};
    const node=(type,value,style)=>{const e=document.createElement(type);if(value)e.textContent=value;if(style)e.className=style;return e;};
    const button=(value,style="button button-secondary")=>{const e=node("button",value,style);e.type="button";return e;};
    const format=(row,key)=>Array.isArray(row.onboarding_preferences?.[key])?row.onboarding_preferences[key].map(value=>names[key][value]).filter(Boolean).join(" · "):"";
    const yesno=value=>typeof value==="boolean"?(value?"Oui":"Non"):"Non renseigné";
    const canReview=row=>row.state==="pending"&&row.photo_status==="pending";
    let modal;
    async function sendApproval(row,status,panel){
      status.textContent="Profil validé. Envoi de l’e-mail de confirmation…";
      let delivery;
      try{delivery=await client.functions.invoke("driver-account-approved-email",{body:{user_id:row.user_id}});}catch{}
      if(!delivery?.error&&delivery?.data?.sent===true){
        status.textContent=delivery.data.already_sent?"Profil validé. L’e-mail de confirmation avait déjà été envoyé.":"Profil validé. E-mail de confirmation envoyé.";
        return true;
      }
      status.textContent=delivery?.data?.status==="manual_review"?"Profil validé. L’envoi a un statut incertain : à vérifier avant de le relancer.":"Profil validé. L’envoi de l’e-mail n’est pas confirmé.";
      if(delivery?.data?.status!=="manual_review"){
        const retry=button("Réessayer l’envoi");
        retry.addEventListener("click",()=>{retry.remove();void sendApproval(row,status,panel);});
        panel.append(retry);
      }
      return false;
    }
    function feedbackSection(row,dialog){
      const section=node("section",null,"ovr-driver-feedback");
      const heading=node("h4","Avis clients");section.append(heading);
      const status=node("p");status.setAttribute("role","status");section.append(status);
      const reviews=node("div",null,"ovr-driver-feedback-list");section.append(reviews);
      const controls=node("div",null,"ovr-driver-feedback-pages");
      const back=button("Précédent"),more=button("Suivant"),retry=button("Réessayer");
      controls.append(back,more,retry);section.append(controls);
      const pageSize=30;let offset=0,request=0;
      const date=new Intl.DateTimeFormat("fr-FR",{dateStyle:"medium",timeZone:"Europe/Paris"});
      function load(position){
        const generation=++request;offset=position;
        back.hidden=more.hidden=retry.hidden=true;reviews.replaceChildren();
        status.textContent="Chargement des avis…";
        Promise.resolve().then(()=>client.rpc("ovr_admin_driver_feedback_list",{
          p_driver_id:row.user_id,p_limit:pageSize+1,p_offset:position
        })).then(({data,error})=>{
          if(generation!==request||!dialog.open||!section.isConnected)return;
          if(error||!Array.isArray(data))throw new Error();
          offset=position;
          back.hidden=offset===0;more.hidden=data.length<=pageSize;
          if(!data.length){status.textContent=offset?"Aucun autre avis.":"Aucun avis client.";return;}
          status.textContent="Avis "+(offset+1)+" à "+(offset+Math.min(data.length,pageSize));
          for(const feedback of data.slice(0,pageSize)){
            const entry=node("article",null,"ovr-driver-feedback-entry");
            const top=node("div",null,"ovr-driver-feedback-meta");
            const published=new Date(feedback.reviewed_at);
            top.append(node("span",feedback.reviewed_at&&!Number.isNaN(published.valueOf())?date.format(published):"Date indisponible"));
            if(typeof feedback.reservation_number==="string"&&feedback.reservation_number.trim())
              top.append(node("span","Réservation : "+feedback.reservation_number));
            entry.append(top);
            const rating=Number(feedback.rating);
            if(feedback.rating!==null&&Number.isFinite(rating)&&rating>=1&&rating<=5){
              const score=node("div",null,"ovr-driver-feedback-score");
              score.append(ratingStars(rating),node("strong",rating.toLocaleString("fr-FR",{minimumFractionDigits:1,maximumFractionDigits:1})+"/5"));
              entry.append(score);
            }else entry.append(node("p","Note indisponible"));
            const hasComment=typeof feedback.comment==="string"&&feedback.comment.trim();
            entry.append(node("p",hasComment?feedback.comment:"Sans commentaire.",hasComment?"ovr-driver-feedback-comment":"ovr-driver-feedback-no-comment"));
            reviews.append(entry);
          }
        }).catch(()=>{
          if(generation!==request||!dialog.open||!section.isConnected)return;
          status.textContent="Impossible de charger les avis.";retry.hidden=false;
          back.hidden=position===0;
          retry.onclick=()=>load(position);
        });
      }
      back.addEventListener("click",()=>load(Math.max(0,offset-pageSize)));
      more.addEventListener("click",()=>load(offset+pageSize));
      dialog.addEventListener("close",()=>{request++;reviews.replaceChildren();});
      return {section,load:()=>load(0)};
    }
    function open(row,{review=false}={}){
      modal?.close();
      modal=node("dialog",null,"ovr-driver-dialog");
      modal.setAttribute("aria-label","Fiche chauffeur : "+name(row));
      const panel=node("div",null,"ovr-driver-dialog-panel"), close=button("Fermer");
      const heading=node("h3",name(row));panel.append(heading,node("p",stateName(row)),close);
      close.addEventListener("click",()=>modal?.close());
      const status=node("p");status.setAttribute("role","status");panel.append(status);
      const details=node("dl",null,"admin-booking-details");
      const line=(label,value)=>details.append(node("dt",label),node("dd",value||"Non renseigné"));
      const p=row.onboarding_preferences||{};
      line("Adresse e-mail",row.email);
      if (Number.isInteger(p.license_years) && p.license_years >= 0 && p.license_years <= 99) {
        line("Permis de conduire",p.license_years === 0 ? "Moins d’un an" : p.license_years + (p.license_years === 1 ? " an" : " ans"));
      }
      if(p.address&&typeof p.address==="object"){
        line("Adresse",p.address.street);line("Ville",p.address.city);line("Code postal",p.address.postal_code);
      }
      const currentContact=row.current_contact;
      if(currentContact&&typeof currentContact==='object'){
        line("Téléphone chauffeur actuel",currentContact.phone);
        line("Adresse actuelle",currentContact.address?.street);
        line("Ville actuelle",currentContact.address?.city);
        line("Code postal actuel",currentContact.address?.postal_code);
        if(Number.isInteger(currentContact.license_years)&&currentContact.license_years>=0&&currentContact.license_years<=99)
          line("Ancienneté du permis déclarée",currentContact.license_years===0?"Moins d’un an":currentContact.license_years+(currentContact.license_years===1?" an":" ans"));
        if(currentContact.additional_info)line("Informations complémentaires",currentContact.additional_info);
      }

      line("Missions choisies",format(row,"missions"));
      line("Jours disponibles",format(row,"days"));
      line("Moments disponibles",format(row,"periods"));
      line("Secteur de départ",typeof p.area==="string"?p.area:"");
      line("Astreinte",yesno(p.on_call));
      line("Intérêt pour la location vélo ou trottinette",yesno(p.mobility_interest));
      if(row.photo_reason)line("Motif du refus de la photo",row.photo_reason);
      panel.append(details);
      if(row.state==="active"){
        client.rpc("ovr_driver_approval_email_status",{p_user_id:row.user_id}).then(({data,error})=>{
          if(error||!data)return;
          if(data.sent===true){status.textContent="E-mail de validation envoyé.";return;}
          if(data.status==="not_queued")return;
          if(data.status==="manual_review"){status.textContent="Envoi à vérifier avant toute relance.";return;}
          status.textContent="L’envoi de l’e-mail de validation n’est pas encore confirmé.";
          const retry=button("Réessayer l’envoi");retry.addEventListener("click",()=>{retry.remove();void sendApproval(row,status,panel);});
          panel.append(retry);
        }).catch(()=>{});
      }
      const documents=window.OVRAdminDriverDocuments?.attach({client,row,onActivated:async()=>{render();await sendApproval(row,status,panel);},onChanged:render});
      if(row.photo_status){
        const img=node("img",null,"ovr-driver-portrait-large");img.alt="Portrait du chauffeur";img.referrerPolicy="no-referrer";img.hidden=true;
        panel.append(img);
        const approve=button("Valider la photo","button button-primary"),reject=button("Refuser la photo");
        if(canReview(row)){approve.disabled=true;reject.disabled=true;panel.append(approve,reject);}
        img.addEventListener("load",()=>{img.hidden=false;approve.disabled=false;reject.disabled=false;});
        img.addEventListener("error",()=>{status.textContent="Aperçu de la photo indisponible.";approve.disabled=true;reject.disabled=true;});
        const portrait=async()=>{
          try{const result=await client.storage.from("ovr-driver-portraits").createSignedUrl(row.user_id+"/portrait.jpg",120);
          if(result.error||!result.data?.signedUrl)throw new Error();
          img.src=result.data.signedUrl;}catch{status.textContent="Aperçu de la photo indisponible.";}
        };
        portrait();
        const decide=async accepted=>{
          if(accepted&&!window.confirm("Valider la photo de "+name(row)+" ? Le profil reste en attente jusqu’au contrôle des documents."))return;
          const reason=accepted?null:window.prompt("Motif à afficher au chauffeur (300 caractères maximum) :");
          if(!accepted && (!reason?.trim()||reason.trim().length>300))return;
          approve.disabled=true;reject.disabled=true;
          try{
            const r=await client.rpc("ovr_driver_admin_photo_review",{p_user_id:row.user_id,p_approved:accepted,p_reason:reason?.trim()??null});
            if(r.error||!r.data)throw new Error();
            row.state="pending";row.photo_status=accepted?"approved":"rejected";row.photo_reason=reason?.trim()||null;
            status.textContent=accepted?"Photo validée. Vérifiez les documents avant la validation définitive.":"Photo refusée. Le chauffeur pourra la remplacer.";
            approve.remove();reject.remove();render();documents?.updatePhoto();
          }catch{status.textContent="Décision non enregistrée.";approve.disabled=false;reject.disabled=false;}
        };
        approve.addEventListener("click",()=>decide(true));reject.addEventListener("click",()=>decide(false));
      }
      const opened=modal;
      panel.append(node("p",review?"Vérifiez la photo et chacun des documents avant de valider le profil.":"",null));
      if(documents)panel.append(documents.section);
      const feedback=review?null:feedbackSection(row,opened);
      if(feedback)panel.append(feedback.section);
      opened.append(panel);document.body.append(opened);
      opened.addEventListener("close",()=>{opened.remove();if(modal===opened)modal=null;});
      opened.showModal();
      feedback?.load();documents?.load();
    }
    let changingDriver=false;
    async function changeDriverState(row,action){
      const prompts={
        suspend:"Suspendre ce profil chauffeur ? Il ne recevra plus de demandes de course. Ses autres espaces restent inchangés.",
        reactivate:"Réactiver ce profil chauffeur ? Il pourra de nouveau recevoir des demandes de course.",
        archive:"Retirer définitivement le profil chauffeur de la liste ? L’historique et les autres espaces du compte sont conservés. Ce profil ne pourra plus être réactivé depuis le menu."
      };
      if(changingDriver||!Object.hasOwn(prompts,action)||!window.confirm(name(row)+" — "+prompts[action]))return;
      changingDriver=true;say("Enregistrement de l’action…");
      try{
        if(action==="reactivate"){
          const docs=await client.rpc("ovr_driver_admin_documents",{p_user_id:row.user_id});
          if(docs.error||!Array.isArray(docs.data)||docs.data.length!==5||(!docs.data.some(doc=>doc.founder_exempt===true)&&(docs.data.filter(doc=>doc.kind!=="driving_rights").length!==4||docs.data.some(doc=>doc.kind!=="driving_rights"&&(doc.kind==="honor_attestation"?doc.state!=="signed":doc.state!=="approved"))))){
            say("Réactivation bloquée : validez les quatre documents obligatoires du chauffeur dans son profil.");return;
          }
        }
        const {data,error}=await client.rpc("ovr_driver_admin_change_state",{p_user_id:row.user_id,p_action:action});
        if(error||data?.user_id!==row.user_id)throw new Error();
        if(data.state==="has_assignment"){say("Action bloquée : une course est en cours ou reste attribuée à ce chauffeur.");return;}
        if(data.state==="unavailable"){say("Ce profil a changé. Actualisez la liste avant de réessayer.");return;}
        if(action==="archive"){
          if(data.state!=="archived")throw new Error();
          rows=rows.filter(item=>item.user_id!==row.user_id);
        }else{
          const expected=action==="suspend"?"suspended":"active";
          if(data.state!==expected)throw new Error();
          row.state=expected;
        }
        render();say({suspend:"Profil chauffeur suspendu.",reactivate:"Profil chauffeur réactivé.",archive:"Profil retiré. Historique et autres espaces conservés."}[action]);
      }catch{say("Action non confirmée. Actualisez la liste et réessayez.");}
      finally{changingDriver=false;}
    }
    document.addEventListener("click",event=>{
      if(!event.target.closest?.(".ovr-driver-action-menu"))
        list.querySelectorAll("details.ovr-driver-action-menu[open]").forEach(menu=>{menu.open=false;});
    });
    function ratingStars(average){
      const stars=node('span',null,'ovr-driver-rating-stars');stars.setAttribute('aria-hidden','true');
      const rounded=Math.round(average*2)/2;
      for(let i=0;i<5;i++){
        const star=node('span','★','ovr-driver-rating-star');
        const fill=node('span','★','ovr-driver-rating-fill');
        fill.style.width=(Math.max(0,Math.min(1,rounded-i))*100)+'%';star.append(fill);stars.append(star);
      }
      return stars;
    }
    function showDriverRating(slot,result){
      const label=node('span','Note','ovr-driver-rating-label');
      slot.replaceChildren(label);
      if(!result||!Number.isInteger(result.count)||result.count<0){
        slot.append(node('span','— · Note indisponible','ovr-driver-rating-empty'));return;
      }
      if(result.count===0){slot.append(node('span','— · Aucun avis','ovr-driver-rating-empty'));return;}
      const average=Number(result.average);
      if(result.average===null||!Number.isFinite(average)||average<1||average>5){
        slot.append(node('span','— · Note indisponible','ovr-driver-rating-empty'));return;
      }
      const stars=ratingStars(average);
      const display=(Math.round(average*10)/10).toLocaleString('fr-FR',{minimumFractionDigits:1,maximumFractionDigits:1});
      const text=node('span',display+'/5 · '+result.count.toLocaleString('fr-FR')+(result.count===1?' avis':' avis'),'ovr-driver-rating-score');
      slot.append(stars,text);
    }
    function render(){
      const id=++renderId;if(!rows)return;
      const filtered=rows.filter(row=>{
        const p=row.onboarding_preferences||{}, selected=Array.isArray(p.periods)?p.periods:[];
        return (!day.value || (Array.isArray(p.days)&&p.days.includes(day.value))) &&
          (!moment.value || (moment.value==="daytime" ? selected.includes("morning")||selected.includes("afternoon") : selected.includes(moment.value))) &&
          (!filterStatus.value||state(row)===filterStatus.value);
      });
      list.replaceChildren();page=Math.min(page,Math.max(0,Math.ceil(filtered.length/limit)-1));
      prev.hidden=page===0;next.hidden=(page+1)*limit>=filtered.length;
      if(!filtered.length){say(rows.length?"Aucun chauffeur ne correspond à ces filtres.":"Aucun profil chauffeur.");return;}
      say(filtered.length===1?"1 chauffeur":filtered.length+" chauffeurs");
      const avatars=new Map(),ratings=new Map();
      for(const row of filtered.slice(page*limit,(page+1)*limit)){
        const item=node("article",null,"ovr-driver-row");
        const avatar=node("div",null,"ovr-driver-avatar");avatar.setAttribute("aria-hidden","true");
        const initials=[row.first_name,row.last_name].filter(Boolean).map(s=>s.trim().slice(0,1)).join("").toUpperCase()||"OVR";
        avatar.append(node("span",initials));
        if(row.photo_status){
          const img=node("img");img.alt="";img.referrerPolicy="no-referrer";img.hidden=true;
          img.addEventListener("load",()=>{img.hidden=false;});img.addEventListener("error",()=>{img.hidden=true;});
          avatar.append(img);avatars.set(row.user_id+"/portrait.jpg",img);
        }
        const identity=node("div",null,"ovr-driver-identity");
        const identityText=node("div",null,"ovr-driver-identity-text");
        identityText.append(node("strong",name(row)),node("small",row.email||""));
        const rating=node("div",null,"ovr-driver-rating");rating.setAttribute('aria-live','polite');
        rating.append(node('span','Note','ovr-driver-rating-label'),node('span','Chargement…','ovr-driver-rating-empty'));
        ratings.set(row.user_id,rating);identity.append(identityText,rating);
        const status=node("span",stateName(row),"ovr-driver-badge ovr-driver-badge-"+state(row));
        const actions=node("details",null,"ovr-driver-actions ovr-driver-action-menu");
        const summary=node("summary","Actions","ovr-driver-actions-toggle");
        summary.setAttribute("aria-label","Actions pour "+name(row));
        const options=node("div",null,"ovr-driver-action-options");
        const option=(text,handler,tone="")=>{
          const control=button(text,"ovr-driver-action"+(tone?" "+tone:""));
          control.addEventListener("click",()=>{actions.open=false;summary.focus();void handler();});
          options.append(control);
        };
        option("Ouvrir le profil",()=>open(row));
        if(row.state==="pending") option("Valider",()=>open(row,{review:true}));
        if(row.state==="active"&&row.photo_status==="approved")
          option("Suspendre",()=>changeDriverState(row,"suspend"));
        if(row.state==="suspended"&&row.photo_status==="approved")
          option("Réactiver",()=>changeDriverState(row,"reactivate"));
        const followup=window.OVRAdminFollowup;
        if(followup){
          const target={scope:"driver",userId:row.user_id,label:name(row),readOnly:!["pending","active"].includes(row.state)};
          if(target.readOnly) option("Historique des demandes",()=>followup.open(target));
          else {
            option("Demander des informations",()=>followup.open(target));
            option("Demander un document",()=>followup.open({...target,requireDocument:true}));
          }
        }
        option("Supprimer le profil chauffeur",()=>changeDriverState(row,"archive"),"is-danger");
        actions.append(summary,options);
        actions.addEventListener("toggle",()=>{if(actions.open)list.querySelectorAll("details.ovr-driver-action-menu[open]").forEach(menu=>{if(menu!==actions)menu.open=false;});});
        actions.addEventListener("keydown",event=>{if(event.key==="Escape"&&actions.open){event.preventDefault();actions.open=false;summary.focus();}});
        item.append(avatar,identity,status,actions);list.append(item);
      }
      if(ratings.size)client.rpc("ovr_admin_driver_rating_summary",{p_driver_ids:[...ratings.keys()]}).then(({data,error})=>{
        if(id!==renderId)return;
        const summaries=new Map(!error&&Array.isArray(data)?data.map(item=>[item.driver_id,item]):[]);
        for(const [driverId,slot] of ratings)if(slot.isConnected)showDriverRating(slot,summaries.get(driverId));
      }).catch(()=>{if(id===renderId)for(const slot of ratings.values())if(slot.isConnected)showDriverRating(slot,null);});
      if(avatars.size)client.storage.from("ovr-driver-portraits").createSignedUrls([...avatars.keys()],120).then(({data,error})=>{
        if(id!==renderId||error||!Array.isArray(data))return;
        for(const row of data){const img=avatars.get(row.path);if(img&&row.signedUrl&&!row.error)img.src=row.signedUrl;}
      }).catch(()=>{});
    }
    client.auth.onAuthStateChange((event)=>{
      if(event==='SIGNED_OUT'){++renderId;modal?.close();list.querySelectorAll('.ovr-driver-rating').forEach(slot=>slot.remove());}
    });
    for(const filter of [day,moment,filterStatus])filter.addEventListener("change",()=>{page=0;render();});
    prev.addEventListener("click",()=>{page=Math.max(0,page-1);render();});
    next.addEventListener("click",()=>{page++;render();});
    refresh.addEventListener("click",async()=>{
      say("Chargement…");refresh.disabled=true;
      try{const {data,error}=await client.rpc("ovr_driver_admin_profile_list");
        if(error||!Array.isArray(data))throw new Error();rows=data;page=0;render();
      }catch{say("Impossible de charger les profils.");}finally{refresh.disabled=false;}
    });
  })();
  let openAdminWorkspace=()=>{};
  function setupAdminNavigation() {
    if (workspace.dataset.navigationReady) return;
    workspace.dataset.navigationReady = "true";
    const universes = {
      myovr:{name:"myOVR", description:"Comptes particuliers, réservations, encaissements et tarifs des trajets.", pages:[
        ["overview-myovr","Tableau de bord",[]],["bookings","Réservations",["#admin-booking-list"]],["complaints","Réclamations",[]],["customers","Comptes myOVR",["#admin-customer-list"]],
        ["finances","Finances",["#admin-financial-stats"]],["myovr-pricing","Tarifs des trajets",["#admin-route-tariffs"]]
      ]},
      club:{name:"OVR Club",description:"Demandes événementielles, entreprises et tarifs professionnels.",pages:[
        ["overview-club","Tableau de bord",[]],["requests","Demandes et événements",["#admin-request-list"]],["businesses","Entreprises",["#business-list","#admin-professional-onboarding-list"]],
        ["club-pricing","Tarifs professionnels",["#admin-ovrclub-tariffs"]]
      ]},
      drivers:{name:"OVR Chauffeur",description:"Profils, disponibilités et invitations des chauffeurs.",pages:[
        ["overview-drivers","Tableau de bord",[]],["driver-profiles","Profils",["#ovr-driver-review-list"]],["driver-invitations","Invitations",["#ovr-driver-invite-admin"]]
      ]},
      shared:{name:"Accès et notifications",description:"Réglages communs aux trois univers.",pages:[
        ["notifications","Notifications",["#admin-notification-list"]],["security","Accès et rôles",["#admin-role-list"]],
        ["stats","Vue d’ensemble",["#admin-account-stats"]],["chat-verbatims","Verbatims du chat",[]]
      ]}
    };
    const E=(tag,cls,label)=>{
      const el=document.createElement(tag);if(cls)el.className=cls;if(label)el.textContent=label;return el;
    };
    const button=(cls,label)=>{const b=E("button",cls,label);b.type="button";return b;};
    const shell=E("div","admin-universe-shell");
    const toolbar=E("nav","admin-universe-nav");toolbar.setAttribute("aria-label","Navigation OVR Admin");
    const landing=E("section","admin-universe-landing");landing.setAttribute("aria-labelledby","admin-universe-home-title");
    const homeTitle=E("h2","", "Choisissez votre univers");homeTitle.id="admin-universe-home-title";homeTitle.tabIndex=-1;
    const grid=E("div","admin-universe-grid");
    const content=E("div","admin-section-content"),subnav=E("nav","admin-universe-subnav");
    subnav.setAttribute("aria-label","Rubriques de l’univers");
    const heading=E("h2","admin-universe-heading");heading.tabIndex=-1;
    const activeArea=E("section","admin-universe-area");activeArea.hidden=true;
    activeArea.append(heading,subnav,content);
    landing.append(homeTitle,grid);
    const home=button("admin-nav-item","Accueil des univers");
    home.addEventListener("click",()=>openAdminWorkspace("home"));toolbar.append(home);
    const pages=new Map(), overviews=new Map(), navButtons=new Map([["home",home]]);
    for(const [key,universe] of Object.entries(universes)){
      const nav=button("admin-nav-item",universe.name);nav.dataset.adminUniverseNav=key;
      toolbar.append(nav);navButtons.set(key,nav);
      nav.addEventListener("click",()=>openAdminWorkspace(key));
      if(key!=="shared"){
        const card=button("admin-universe-card");card.dataset.adminUniverse=key;
        card.append(E("span","admin-universe-kicker","Univers"),E("strong","",universe.name),E("span","admin-universe-description",universe.description),E("span","admin-universe-enter","Ouvrir l’univers →"));
        card.addEventListener("click",()=>openAdminWorkspace(key));grid.append(card);
      }
      for(const [id,,selectors] of universe.pages){
        const pane=E("div","admin-universe-pane");pane.id="admin-page-"+id;pane.hidden=true;
        for(const selector of selectors){
          const section=workspace.querySelector(selector)?.closest(".portal-card");
          if(section){pane.append(section);section.hidden=false;}
        }
        if(id.startsWith("overview-"))overviews.set(id,window.ovrAdminOverview?.mount(pane,key,client));
        if(id==="chat-verbatims")overviews.set(id,window.ovrAdminChatVerbatims?.mount(pane,workspace,client));
        pages.set(id,pane);content.append(pane);
      }
    }
    const originalLogout=workspace.querySelector("#admin-sign-out");
    if(originalLogout)originalLogout.hidden=true;
    const logout=button("admin-nav-item admin-nav-logout","Déconnexion");
    logout.addEventListener("click",()=>{void confirmAdminSignout(logout);});toolbar.append(logout);
    let activeUniverse, activePage;
    openAdminWorkspace=(key,page,focus=true)=>{
      if(key!=="home"&&!Object.hasOwn(universes,key))key="home";
      const universe=universes[key];
      const nextPage=universe?(universe.pages.some(([id])=>id===page)?page:universe.pages[0][0]):null;
      const changed=activeUniverse!==key||activePage!==nextPage;
      activeUniverse=key;activePage=nextPage;
      landing.hidden=Boolean(universe);activeArea.hidden=!universe;
      for(const [id,node] of navButtons)node.setAttribute("aria-current",id===key?"page":"false");
      for(const [id,pane] of pages)pane.hidden=id!==nextPage;
      subnav.replaceChildren();subnav.hidden=!universe||universe.pages.length<2;
      if(universe){
        heading.textContent=key==="shared"?universe.name:"Univers "+universe.name;
        for(const [id,label] of universe.pages){
          const item=button("admin-nav-item",label);item.dataset.adminSection=id;
          if(id==="complaints")item.classList.add("admin-claim-nav");
          item.setAttribute("aria-current",id===nextPage?"page":"false");
          item.setAttribute("aria-controls","admin-page-"+id);
          item.addEventListener("click",()=>openAdminWorkspace(key,id));subnav.append(item);
        }
      }
      if(changed&&overviews.has(nextPage))void overviews.get(nextPage)?.();
      window.OVRAdminComplaints?.decorateNavigation();
      if(changed&&nextPage==="complaints")window.OVRAdminComplaints?.onOpen(client);
      if(changed&&nextPage==="driver-profiles")document.getElementById("ovr-driver-review-refresh")?.click();
      if(focus)(universe?heading:homeTitle).focus();
    };
    shell.append(toolbar,landing,activeArea);workspace.append(shell);
    window.OVRAdminComplaints?.mountWorkspace(client,shell,pages.get("complaints"),()=>openAdminWorkspace("myovr","complaints"));
    openAdminWorkspace("home",undefined,false);
  }
  const businessStatuses = { pending: "En attente", approved: "Validé", rejected: "Refusé", suspended: "Suspendu", needs_information: "Complément demandé (ancien suivi)" };
  const requestStatuses = { submitted: "Transmise", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" };
  function statusSelect(current, values, attr, id) { return `<select class="admin-status-select" aria-label="Modifier le statut" data-${attr}="${txt(id)}">${Object.entries(values).map(([key, name]) => `<option value="${key}" ${key === current ? "selected" : ""}>${name}</option>`).join("")}</select>`; }
  const bookingLabels = { pending_payment: "Course non transmise · remboursement", pending_validation: "En attente de validation", under_review: "En cours d’étude", accepted: "Acceptée", refused: "Refusée", in_progress: "En cours", completed: "Terminée", cancelled: "Annulée" };

  function renderDriverResponses(panel, bookingId) {
    panel.querySelector("[data-driver-response-panel]")?.remove();
    const block = document.createElement("section");
    block.dataset.driverResponsePanel = "";
    block.className = "portal-card";
    const title = document.createElement("h3");
    title.textContent = "Réponses des chauffeurs";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const rows = document.createElement("ul");
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "button button-secondary";
    refresh.textContent = "Actualiser les réponses";
    async function read() {
      refresh.disabled = true;
      status.textContent = "Chargement…";
      try {
        const { data, error } = await client.rpc("ovr_admin_myovr_driver_responses", { p_booking_id: bookingId });
        if (error || !Array.isArray(data)) throw error || new Error("invalid response");
        rows.replaceChildren();
        for (const response of data) {
          const line = document.createElement("li");
          const name = [response.first_name, response.last_name].filter(Boolean).join(" ") || "Chauffeur";
          const action = response.assigned_by_admin ? "Attribuée par OVR Admin" : response.state === "accepted" ? "A accepté" : "A refusé";
          const time = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" }).format(new Date(response.decided_at));
          line.textContent = name + " · " + action + " · " + time + (response.driver_active ? "" : " · Profil non actif");
          rows.append(line);
        }
        status.textContent = data.length ? "" : "Aucune réponse chauffeur pour l’instant.";
      } catch {
        status.textContent = "Les réponses chauffeur n’ont pas pu être chargées.";
      } finally {
        refresh.disabled = false;
      }
    }
    refresh.addEventListener("click", read);
    block.append(title, status, rows, refresh);
    panel.append(block);
    void read();
  }

  async function openBookingFromLink() {
    const params = new URLSearchParams(location.search);
    const id = params.get("booking_id");
    if (!id) { document.getElementById("admin-customer-booking-action")?.remove(); return; }
    let panel = document.getElementById("admin-customer-booking-action");
    if (!panel) {
      panel = document.createElement("section"); panel.id = "admin-customer-booking-action"; panel.className = "portal-card admin-booking-action"; panel.hidden = true;
      panel.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> RÉSERVATION MY OVR</p><h2>Traitement sécurisé d’une demande</h2></div><button type="button" class="button button-secondary" data-close-booking-detail>Fermer le détail</button></div><p class="portal-copy" data-booking-action-notice>Chargement de la demande…</p><dl class="admin-booking-details" data-booking-action-details></dl><label class="admin-booking-reason-wrap" data-booking-reason-wrap hidden><span data-booking-reason-label>Motif obligatoire du refus</span><textarea data-booking-reason rows="3" maxlength="2000"></textarea></label><div class="myovr-booking-actions admin-booking-actions"><button class="button button-secondary" type="button" data-booking-admin-action="under_review">Étudier la demande</button><button class="button button-primary" type="button" data-booking-admin-action="accepted">Accepter</button><button class="button button-danger" type="button" data-booking-admin-action="refused">Refuser</button><button class="button button-danger" type="button" data-booking-admin-action="cancelled">Annuler la course</button></div>';
      (workspace.querySelector("#admin-page-bookings")||workspace).prepend(panel);
    }
    openAdminWorkspace("myovr","bookings",false);
    panel = panel.cloneNode(true);
    document.getElementById("admin-customer-booking-action").replaceWith(panel);
    const noticeNode = panel.querySelector("[data-booking-action-notice]");
    const detailsNode = panel.querySelector("[data-booking-action-details]");
    const closeBookingDetail = () => {
      panel.remove();
      const clean = new URL(location.href); clean.searchParams.delete("booking_action"); clean.searchParams.delete("booking_id"); history.replaceState({}, "", clean);
    };
    panel.querySelector("[data-close-booking-detail]")?.addEventListener("click", closeBookingDetail);
    try {
      const { data: row, error } = await client.from("customer_bookings").select("id,reservation_number,service_type,status,origin_label,destination_label,distance_meters,duration_seconds,estimated_price_cents,pickup_at,created_at,updated_at,decline_reason,vehicle_snapshot,allow_foldable_transport,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info,payment_method,payment_status,amount_paid_cents,payment_received_at,payment_reference,cash_booking_fixed").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!row) throw new Error("Réservation introuvable ou accès refusé.");
      panel.hidden = false;
      window.OVRAdminTripInspection?.attach(client,panel,row.id);
      const decisionChoices = new Map(quickBookingChoices(row.status));
      const showDecisionActions = decisionChoices.size > 0;
      const decisionPanel = panel.querySelector(".admin-booking-actions");
      if (decisionPanel) {
        decisionPanel.hidden = !showDecisionActions;
        decisionPanel.querySelectorAll("[data-booking-admin-action]").forEach(button => {
          const label=decisionChoices.get(button.dataset.bookingAdminAction);
          button.hidden=!label;
          button.disabled=!label||button.dataset.bookingAdminAction==="accepted";
          if(label)button.textContent=label;
        });
      }
      noticeNode.textContent = `${row.reservation_number} · statut actuel : ${bookingLabels[row.status] || row.status}.${showDecisionActions ? " Choisissez une action, puis confirmez-la." : ""}`;
      const attribution = document.createElement("section");
      attribution.className = "admin-booking-driver-attribution";
      const attributionHeading = document.createElement("h3");
      attributionHeading.textContent="Attribution du chauffeur";
      const attributionStatus = document.createElement("div");
      attributionStatus.setAttribute("role","status");
      attribution.append(attributionHeading,attributionStatus);
      noticeNode.after(attribution);
      const acceptButton=panel.querySelector('[data-booking-admin-action="accepted"]');
      const detailAssignment=window.OVRAdminDriverAssignment?.mountInline(attributionStatus,row,valid=>{
        if(acceptButton)acceptButton.disabled=!valid||!decisionChoices.has("accepted");
      },()=>{
        renderDriverResponses(panel,row.id);
        void loadData();
      },false);
      if(!detailAssignment)attributionStatus.textContent="Attribution indisponible. Actualisez la page.";
      const vehicle = row.vehicle_snapshot || {};
      const values = [
        ["Client", [row.customer_first_name, row.customer_last_name].filter(Boolean).join(" ") || "Non renseigné"], ["Téléphone", row.customer_phone], ["E-mail", row.customer_email],
        ["ADRESSE DE PRISE EN CHARGE", row.origin_label], ["ADRESSE DE DESTINATION", row.destination_label], ["Date et heure", new Date(row.pickup_at).toLocaleString("fr-FR")],
        ["Distance / durée", `${(row.distance_meters / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km · ${Math.ceil(row.duration_seconds / 60)} min`],
        ["Tarif estimé", row.estimated_price_cents == null ? "À confirmer" : `${(row.estimated_price_cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`],
        ["Service", row.service_type === "personal_return" ? "Retour avec le véhicule du client" : "Conduite du véhicule sans passager"],
        ["Véhicule", [vehicle.make, vehicle.model, vehicle.year, vehicle.color].filter(Boolean).join(" · ") || vehicle.label || "Non renseigné"],
        ["Boîte", vehicle.transmission === "manual" ? "Manuelle" : vehicle.transmission === "automatic" ? "Automatique" : "Non renseignée"],
        ["Préférence voiturier", ({ man: "Homme", woman: "Femme", no_preference: "Sans préférence" })[row.preferred_valet] || row.preferred_valet],
        ["Transport pliable autorisé", row.allow_foldable_transport ? "Oui" : "Non"], ["Informations complémentaires", row.additional_info || "Aucune"],
        ["Statut de la course", bookingLabels[row.status] || row.status], ["Moyen de paiement", row.payment_method === "card_on_site" ? "Carte bancaire sur place" : row.payment_method === "cash_on_site" ? "Espèces sur place" : row.payment_method === "card_online" ? "Carte en ligne via Stripe" : "Non renseigné"], ["Statut du paiement", ({due_on_site:"À régler sur place",paid_card_on_site:"Réglé par carte",paid_cash_on_site:"Réglé en espèces",partially_paid:"Partiellement réglé",failed:"Échec",authorized:"Autorisation seule",cancelled:"Annulé",refunded:"Remboursé",checkout_open:"Paiement Stripe en cours",paid_online:"Payé en ligne",refund_review:"Remboursement à examiner dans Stripe",refund_partial:"Remboursement partiel"})[row.payment_status] || "Non renseigné"], ["Montant encaissé / restant", `${(Number(row.amount_paid_cents||0)/100).toLocaleString("fr-FR",{minimumFractionDigits:2})} € / ${(Math.max(0,Number(row.estimated_price_cents||0)-Number(row.amount_paid_cents||0))/100).toLocaleString("fr-FR",{minimumFractionDigits:2})} €`], ["Règlement enregistré le", row.payment_received_at ? new Date(row.payment_received_at).toLocaleString("fr-FR") : "—"], ["Référence de transaction", row.payment_reference || "—"], ["Motif de refus", row.decline_reason || "—"],
      ];
      detailsNode.replaceChildren();
      values.forEach(([label, value]) => { const dt = document.createElement("dt"); dt.textContent = label; const dd = document.createElement("dd"); dd.textContent = value; detailsNode.append(dt, dd); });
      if (row.status === "cancelled") {
        const dt = document.createElement("dt"); dt.textContent = "Motif d’annulation";
        const dd = document.createElement("dd"); dd.textContent = "Chargement…";
        detailsNode.append(dt, dd);
        try {
          const { data: history, error: historyError } = await client.from("customer_booking_status_history")
            .select("reason").eq("booking_id", row.id).eq("status","cancelled").order("created_at",{ascending:false}).limit(1).maybeSingle();
          dd.textContent = historyError ? "Motif indisponible. Actualisez la page." : history?.reason || "Non renseigné";
        } catch { dd.textContent = "Motif indisponible. Actualisez la page."; }
      }
      if (row.payment_method === "card_online") {
        const dt = document.createElement("dt"); dt.textContent = "Paiement Stripe";
        const dd = document.createElement("dd");
        const intent = row.payment_reference || "";
        if (/^pi_[A-Za-z0-9]+$/.test(intent)) {
          const link = document.createElement("a");
          link.href = "https://dashboard.stripe.com/payments/" + intent;
          link.target = "_blank"; link.rel = "noopener noreferrer";
          link.textContent = "Voir le paiement dans Stripe"; dd.append(link);
        } else {
          dd.textContent = "Ne pas encaisser sur place tant que la session Stripe est ouverte.";
        }
        detailsNode.append(dt,dd);
      }
      if(row.cash_booking_fixed===true&&row.payment_method==="cash_on_site"&&["accepted","in_progress","completed"].includes(row.status)){
        const due=Math.max(0,Number(row.estimated_price_cents||0)-Number(row.amount_paid_cents||0));
        if(due>0){
          const make=(tag,text,style)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(style)n.className=style;return n;};
          const area=make("section",null,"admin-booking-driver-attribution"),label=make("h3","Encaissement en espèces"),info=make("p","À encaisser : "+money(due)+". Enregistrez uniquement les espèces effectivement reçues."),button=make("button","Confirmer l’encaissement de "+money(due),"button button-primary");button.type="button";area.append(label,info,button);detailsNode.after(area);
          button.addEventListener("click",async()=>{if(button.disabled||!window.confirm("Confirmez-vous avoir effectivement reçu "+money(due)+" en espèces pour cette réservation ?"))return;button.disabled=true;
            const r=await client.rpc("admin_record_customer_booking_payment",{p_booking_id:row.id,p_amount_cents:due,p_payment_method:"cash_on_site",p_reference:"Encaissement en espèces confirmé par OVR Admin"});
            if(r.error){info.textContent="L’encaissement n’a pas pu être enregistré. Actualisez le dossier avant de réessayer.";button.disabled=false;return;}
            info.textContent="Encaissement enregistré.";await loadData().catch(()=>{});panel.remove();await openBookingFromLink();
          });
        }
      }
      renderDriverResponses(panel, row.id);
      if(row.status==="completed")void window.OVRAdminComplaints?.attachDetail(client,panel,row.id);
      const reasonWrap = panel.querySelector("[data-booking-reason-wrap]");
      const reasonInput = panel.querySelector("[data-booking-reason]");
      const reasonLabel = panel.querySelector("[data-booking-reason-label]");
      let activeReasonAction = null;
      function showReasonFor(status) {
        const required = status === "refused" || status === "cancelled";
        if (activeReasonAction !== status) reasonInput.value = "";
        activeReasonAction = required ? status : null;
        reasonWrap.hidden = !required;
        reasonLabel.textContent = status === "cancelled" ? "Justification obligatoire de l’annulation" : "Motif obligatoire du refus";
        reasonInput.required = required;
        reasonInput.minLength = 3;
        return required;
      }
      panel.querySelectorAll("[data-booking-admin-action]").forEach((button) => button.addEventListener("click", async () => {
        const status = button.dataset.bookingAdminAction;
        if(!decisionChoices.has(status)||button.disabled)return;
        if(status==="accepted"&&!(await detailAssignment?.verify())){
          noticeNode.textContent="Attribuez un chauffeur actif et validé avant d’accepter.";
          return;
        }
        const requiresReason = showReasonFor(status);
        const reason = requiresReason ? reasonInput.value.trim() : "";
        if (requiresReason && reason.length < 3) { noticeNode.textContent = status === "cancelled" ? "Saisissez la justification de l’annulation avant de continuer." : "Saisissez le motif du refus avant de continuer."; reasonInput.focus(); return; }
        const confirmation = status === "accepted" ? "Confirmer l’acceptation et envoyer l’e-mail au client ?" : status === "refused" ? "Confirmer le refus et envoyer son motif au client ?" : status === "cancelled" ? cancellationConfirmation(row) : (row.status === "accepted" ? "Repasser la demande en cours d’étude et en informer le client ?" : "Passer la demande en cours d’étude et prévenir le client ?");
        if (!window.confirm(confirmation)) return;
        panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.disabled = true; });
        try {
          const { data: result, error: actionError } = await client.functions.invoke("admin-update-myovr-booking", { body: { bookingId: row.id, status, reason } });
          if (actionError) throw actionError;
          noticeNode.textContent = result.emailSent ? `${row.reservation_number} : ${bookingLabels[result.status]}. E-mail transmis au fournisseur.` : `${row.reservation_number} : statut enregistré. L’e-mail n’a pas été envoyé : ${result.emailError || "relance nécessaire"}`;
          panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.hidden = true; });
          row.status=result.status;
          const clean = new URL(location.href); clean.searchParams.delete("booking_action"); history.replaceState({}, "", clean);
          const outcome=noticeNode.textContent;
          try { await loadData(); panel.remove(); await openBookingFromLink(); }
          catch { /* The decision was already saved; leave the result readable. */ }
          message(outcome,!result.emailSent);
        } catch (actionError) { noticeNode.textContent = actionError.message || "La demande n’a pas pu être traitée."; panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.disabled = item.dataset.bookingAdminAction==="accepted"&&!detailAssignment?.confirmed(); }); void detailAssignment?.verify(); }
      }));
      const intent = params.get("booking_action");
      if (intent && decisionChoices.has(intent)) {
        panel.querySelector(`[data-booking-admin-action="${intent}"]`)?.classList.add("is-email-action");
        if (intent === "refused" || intent === "cancelled") showReasonFor(intent);
      }
    } catch {
      closeBookingDetail();
      message("Impossible d’ouvrir cette réservation. Sélectionnez une demande dans la liste.", true);
    }
  }

  function cancellationConfirmation(booking) {
    return "Confirmer l’annulation de la course " + booking.reservation_number + " ? Le client recevra un e-mail." +
      (booking.payment_method === "card_online" && booking.payment_status === "paid_online" ? "\nLe règlement passera en remboursement à examiner dans Stripe (aucun remboursement automatique)." : "");
  }
  function quickBookingChoices(status) {
    if (status === "pending_validation") return [["accepted", "Accepter"], ["under_review", "En cours d’étude"], ["refused", "Refuser"]];
    if (status === "under_review") return [["accepted", "Accepter"], ["refused", "Refuser"]];
    if (status === "accepted") return [["under_review", "Repasser en cours d’étude"], ["cancelled", "Annuler la course"]];
    return [];
  }
  function quickBookingActions(booking) {
    const choices = quickBookingChoices(booking.status);
    if (!choices.length) {
      const decisions = { accepted: "Acceptée", under_review: "En cours d’étude", refused: "Refusée" };
      return decisions[booking.status] ? `<strong>${decisions[booking.status]}</strong>` : '<span class="admin-quick-booking-muted">—</span>';
    }
    return `<select class="admin-status-select" data-quick-booking-id="${txt(booking.id)}" aria-label="Actions pour la réservation ${txt(booking.reservation_number)}"><option value="">Choisir une action</option>${choices.map(([value, label]) => `<option value="${value}"${value==="accepted"?" disabled":""}>${label}</option>`).join("")}</select>`;
  }
  let marketingSuppressionSequence=0;
  let marketingSuppressionOffset=0;
  async function loadMarketingUnsubscribes(notificationList, requestedOffset=marketingSuppressionOffset){
    let panel=document.getElementById("admin-marketing-unsubscribes");
    if(!panel){
      panel=document.createElement("section");panel.id="admin-marketing-unsubscribes";
      panel.style.cssText="margin-top:24px;padding-top:20px;border-top:1px solid #dcd0e8";
      panel.innerHTML='<div class="portal-card-heading"><div><p class="eyebrow"><span></span> ACTUALITÉS OVR</p><h2>Adresses désinscrites</h2></div><button class="button button-secondary" type="button" id="admin-unsubscribe-refresh">Actualiser</button></div><p id="admin-unsubscribe-summary" role="status">Chargement…</p><p>Vérifiez cette liste avant tout envoi d’actualités. Ces adresses ne doivent plus recevoir de messages commerciaux OVR.</p><ul class="admin-notifications" id="admin-unsubscribe-items"></ul><div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"><button class="button button-secondary" id="admin-unsubscribe-prev" type="button" disabled>Précédent</button><button class="button button-secondary" id="admin-unsubscribe-next" type="button" disabled>Suivant</button></div>';
      notificationList.insertAdjacentElement("afterend",panel);
      panel.querySelector("#admin-unsubscribe-refresh").addEventListener("click",()=>loadMarketingUnsubscribes(notificationList,0));
      panel.querySelector("#admin-unsubscribe-prev").addEventListener("click",()=>loadMarketingUnsubscribes(notificationList,Math.max(0,marketingSuppressionOffset-100)));
      panel.querySelector("#admin-unsubscribe-next").addEventListener("click",()=>loadMarketingUnsubscribes(notificationList,marketingSuppressionOffset+100));
    }
    const sequence=++marketingSuppressionSequence, summary=panel.querySelector("#admin-unsubscribe-summary"),list=panel.querySelector("#admin-unsubscribe-items");
    const previous=panel.querySelector("#admin-unsubscribe-prev"),next=panel.querySelector("#admin-unsubscribe-next");
    previous.disabled=true;next.disabled=true;
    try{
      const {data,error}=await client.rpc("ovr_admin_marketing_unsubscribes",{p_offset:requestedOffset,p_limit:100});
      if(sequence!==marketingSuppressionSequence)return;
      if(error||!data||!Array.isArray(data.items))throw new Error("unavailable");
      marketingSuppressionOffset=requestedOffset;
      const total=Number(data.total)||0;
      summary.textContent=total+" adresse"+(total>1?"s":"")+" désinscrite"+(total>1?"s":"")+(total>100?" · "+(requestedOffset+1)+" à "+Math.min(requestedOffset+data.items.length,total):"");
      list.innerHTML=data.items.length?data.items.map(item=>`<li><strong>${txt(item.email)}</strong><small>${new Date(item.unsubscribed_at).toLocaleString("fr-FR")}</small></li>`).join(""):"<li>Aucune adresse désinscrite.</li>";
      previous.disabled=requestedOffset===0;next.disabled=requestedOffset+100>=total;
    }catch{if(sequence===marketingSuppressionSequence){summary.textContent="Liste des désinscriptions indisponible : ne lancez pas d’envoi d’actualités avant de pouvoir la consulter.";list.replaceChildren();}}
  }
  async function loadData() {
    const currentAdminId = (await client.auth.getUser()).data.user?.id;
    const [{ data: businesses, error: businessError }, { data: requests, error: requestError }, { data: roles, error: rolesError }, { data: profiles, error: profilesError }, { data: notifications, error: notificationsError }, quoteResult, tariffVersionResult, tariffItemResult] = await Promise.all([
      client.from("businesses").select("id,owner_id,name,legal_name,siret,phone,address,status,created_at,owner:profiles!businesses_owner_id_fkey(id,email,first_name,last_name,phone)").order("created_at", { ascending: false }),
      client.from("event_requests").select("id,business_id,request_type,event_name,event_type,event_date,start_time,end_time,venue,participant_count,potential_clients,potential_drivers,additional_info,contact_name,contact_email,contact_phone,status,created_at,service_codes,requested_driver_count,funding_model,funding_config,ride_counts,quote_note,businesses(name),admin_request_notes(note)").neq("status","draft").order("created_at", { ascending: false }),
      client.from("user_roles").select("user_id,role"),
      client.from("profiles").select("id,email,first_name,last_name,phone,account_status,created_at").order("created_at", { ascending: false }),
      client.from("admin_notifications").select("id,notification_type,account_type,payload,created_at,read_at").order("created_at", { ascending: false }).limit(25),
      client.from("professional_quotes").select("id,request_id,business_id,quote_number,quote_kind,status,fixed_ht_cents,variable_ht_cents,company_variable_ht_cents,subtotal_ht_cents,snapshot,created_at").order("created_at", { ascending: false }),
      client.from("ovrclub_tariff_versions").select("id,version_number,effective_from,note,created_at").lte("effective_from", new Date().toISOString().slice(0,10)).order("effective_from", { ascending: false }).limit(20),
      client.from("ovrclub_tariff_items").select("version_id,tariff_key,category,amount_ht_cents,label,min_value,max_value,unit"),
    ]);
    const bookingResult = await client.from("customer_bookings").select("id,reservation_number,customer_first_name,customer_last_name,customer_email,customer_phone,origin_label,destination_label,pickup_at,distance_meters,duration_seconds,estimated_price_cents,service_type,vehicle_snapshot,preferred_valet,additional_info,status,payment_method,payment_status,amount_paid_cents,payment_received_at,payment_reference,created_at").order("created_at", { ascending: false }).limit(500);
    if (bookingResult.error) throw bookingResult.error;
    const bookings = bookingResult.data || [];
    if (businessError) throw businessError; if (requestError) throw requestError; if (rolesError) throw rolesError; if (profilesError) throw profilesError; if (notificationsError) throw notificationsError;
    const quoteRows = quoteResult.error ? [] : (quoteResult.data || []);
    if (quoteResult.error && !["42P01", "PGRST205"].includes(quoteResult.error.code)) throw quoteResult.error;
    const tariffVersions = tariffVersionResult.error ? [] : (tariffVersionResult.data || []);
    const tariffItems = tariffItemResult.error ? [] : (tariffItemResult.data || []);
    for (const result of [tariffVersionResult, tariffItemResult]) if (result.error && !["42P01", "PGRST205"].includes(result.error.code)) throw result.error;
    const { data: reviewHistory, error: reviewHistoryError } = await client.from("business_status_history").select("business_id,previous_status,action,reason,admin_id,created_at").order("created_at", { ascending: false }).limit(500);
    if (reviewHistoryError) throw reviewHistoryError;
    const [documentRequestResult, reviewDocumentResult] = await Promise.all([
      client.from("business_document_requests").select("id,business_id,owner_id,reason,status,created_at,submitted_at,reviewed_at").order("created_at", { ascending: false }),
      client.from("business_review_documents").select("id,request_id,business_id,owner_id,storage_path,original_name,content_type,file_size,uploaded_at").order("uploaded_at", { ascending: false }),
    ]);
    const documentRequests = documentRequestResult.error ? [] : (documentRequestResult.data || []);
    const reviewDocuments = reviewDocumentResult.error ? [] : (reviewDocumentResult.data || []);
    for (const result of [documentRequestResult, reviewDocumentResult]) if (result.error && !["42P01", "PGRST205"].includes(result.error.code)) throw result.error;
    const [qualificationResult, securityResult] = await Promise.all([
      client.from("professional_onboarding").select("user_id,business_id,questionnaire_version,current_step,answers,company_info_confirmed,status,completed_at,created_at,updated_at").order("updated_at", { ascending: false }),
      client.from("professional_security_settings").select("user_id,mfa_required"),
    ]);
    const routeTariffResult = await client.from("ovr_route_tariff_bands").select("band_key,label,min_seconds,max_seconds,amount_cents,active").eq("active", true).order("min_seconds");
    const qualificationRows = qualificationResult.error ? [] : (qualificationResult.data || []);
    const reviewHistoryByBusiness = new Map();
    (reviewHistory || []).forEach((item) => { const entries = reviewHistoryByBusiness.get(item.business_id) || []; entries.push(item); reviewHistoryByBusiness.set(item.business_id, entries); });
    const securityRows = securityResult.error ? [] : (securityResult.data || []);
    if (qualificationResult.error && !["42P01", "PGRST205"].includes(qualificationResult.error.code)) console.error("[OVR Admin] Professional qualifications unavailable", qualificationResult.error);
    if (securityResult.error && !["42P01", "PGRST205"].includes(securityResult.error.code)) console.error("[OVR Admin] Professional security status unavailable", securityResult.error);
    if (routeTariffResult.error && !["42P01", "PGRST205"].includes(routeTariffResult.error.code)) throw routeTariffResult.error;
    const roleById = new Map(roles.map((item) => [item.user_id, item.role]));
    const customers = profiles.filter((item) => roleById.get(item.id) === "customer");
    const professionals = profiles.filter((item) => roleById.get(item.id) === "professional");
    const pending = businesses.filter((item) => item.status === "pending").length;
    const suspendedCount = profiles.filter((item) => item.account_status === "suspended").length + businesses.filter((item) => item.status === "suspended").length;
    const stats = document.getElementById("admin-account-stats");
    if (stats) stats.innerHTML = [["Particuliers", customers.length], ["Professionnels", professionals.length], ["Nouveaux inscrits", profiles.filter((item) => Date.now() - new Date(item.created_at).getTime() < 7 * 86400000).length], ["Comptes actifs", Math.max(0, profiles.length - suspendedCount)], ["Suspendus", suspendedCount], ["Pros en attente", pending]].map(([label, count]) => `<article class="admin-stat"><small>${label}</small><strong>${count}</strong></article>`).join("");
    const paidRows = bookings.filter((b) => Number(b.amount_paid_cents || 0) > 0);
    const totalDue = bookings.reduce((n, b) => n + Number(b.estimated_price_cents || 0), 0);
    const totalPaid = bookings.reduce((n, b) => n + Number(b.amount_paid_cents || 0), 0);
    const finStats = document.getElementById("admin-financial-stats");
    if (finStats) finStats.innerHTML = [["Courses payées", paidRows.filter((b) => Number(b.amount_paid_cents) >= Number(b.estimated_price_cents || 0)).length], ["Courses non soldées", bookings.filter((b) => Number(b.amount_paid_cents || 0) < Number(b.estimated_price_cents || 0)).length], ["Montant encaissé", money(totalPaid)], ["Reste à encaisser", money(Math.max(0, totalDue - totalPaid))], ["Carte sur place", money(paidRows.filter((b) => b.payment_status === "paid_card_on_site" || b.payment_method === "card_on_site").reduce((n,b) => n + Number(b.amount_paid_cents || 0), 0))], ["Espèces", money(paidRows.filter((b) => b.payment_status === "paid_cash_on_site" || b.payment_method === "cash_on_site").reduce((n,b) => n + Number(b.amount_paid_cents || 0), 0))]].map(([label,value]) => `<article class="admin-stat"><small>${txt(label)}</small><strong>${txt(value)}</strong></article>`).join("");
    const bookingList = document.getElementById("admin-booking-list");
    if (bookingList) {
      const filterStatus = document.getElementById("admin-booking-status-filter")?.value || "all";
      const filterPay = document.getElementById("admin-booking-payment-filter")?.value || "all";
      const filterMethod = document.getElementById("admin-booking-method-filter")?.value || "all";
      const matchingBookings = bookings.filter((b) => (filterStatus === "all" || b.status === filterStatus) && (filterPay === "all" || b.payment_status === filterPay) && (filterMethod === "all" || b.payment_method === filterMethod));
      const paymentLabels = { due_on_site: "À régler sur place", paid_card_on_site: "Réglé par carte", paid_cash_on_site: "Réglé en espèces", partially_paid: "Paiement partiel", failed: "Échec", authorized: "Autorisation seule", cancelled: "Annulé", refunded: "Remboursé", checkout_open: "Paiement Stripe en cours", paid_online: "Payé en ligne", refund_review: "Remboursement à examiner dans Stripe", refund_partial: "Remboursement partiel" };
      bookingList.innerHTML = matchingBookings.length ? matchingBookings.map((b) => `<tr role="row"><td role="cell" data-booking-label="Réservation"><strong>${txt(b.reservation_number)}</strong><small>${new Date(b.created_at).toLocaleString("fr-FR")}</small></td><td role="cell" data-booking-label="Client"><strong>${txt([b.customer_first_name,b.customer_last_name].filter(Boolean).join(" "))}</strong><small>${txt(b.customer_phone)} · ${txt(b.customer_email)}</small></td><td role="cell" data-booking-label="Trajet" class="admin-booking-route-cell"><strong>Départ</strong> ${txt(b.origin_label)}<br><strong>Destination</strong> ${txt(b.destination_label)}<small>${new Date(b.pickup_at).toLocaleString("fr-FR",{timeZone:"Europe/Paris"})}</small></td><td role="cell" data-booking-label="Distance / durée">${Math.ceil(Number(b.duration_seconds||0)/60)} min · ${(Number(b.distance_meters||0)/1000).toLocaleString("fr-FR",{maximumFractionDigits:1})} km</td><td role="cell" data-booking-label="Véhicule">${txt(b.vehicle_snapshot?.make)} ${txt(b.vehicle_snapshot?.model)}<small>${txt(b.vehicle_snapshot?.transmission)}</small></td><td role="cell" data-booking-label="Montants et paiement"><strong>${money(b.estimated_price_cents)}</strong><small>Reçu ${money(b.amount_paid_cents)} · Solde ${money(Math.max(0,Number(b.estimated_price_cents||0)-Number(b.amount_paid_cents||0)))}</small><span class="status-badge payment-${txt(b.payment_status)}">${txt(paymentLabels[b.payment_status]||b.payment_status||"À régler sur place")}</span><small>${txt(b.payment_method === "card_online" ? "Carte bancaire en ligne" : b.payment_method === "card_on_site" ? "Carte sur place" : b.payment_method === "cash_on_site" ? "Espèces sur place" : "Moyen non renseigné")}${b.payment_received_at ? " · " + new Date(b.payment_received_at).toLocaleString("fr-FR") : ""}${b.payment_reference ? " · Réf. " + txt(b.payment_reference) : ""}</small></td><td role="cell" data-booking-label="Statut course">${txt(bookingLabels[b.status]||b.status)}</td><td role="cell" data-booking-label="Attribution chauffeur" class="admin-driver-attribution-cell" data-assign-driver-booking="${txt(b.id)}">—</td><td role="cell" data-booking-label="Actions" class="admin-quick-booking-cell">${quickBookingActions(b)}</td><td role="cell" class="admin-open-booking-cell"><a class="button button-secondary" href="?booking_id=${encodeURIComponent(b.id)}">Ouvrir</a></td></tr>`).join("") : '<tr><td colspan="10">Aucune réservation correspondant aux filtres.</td></tr>';
      const assignments=new Map();
      bookingList.querySelectorAll("[data-assign-driver-booking]").forEach(cell=>{
        const booking=matchingBookings.find(item=>item.id===cell.dataset.assignDriverBooking);
        if(!booking||!window.OVRAdminDriverAssignment?.isAvailable(booking))return;
        const accept=cell.closest("tr")?.querySelector('[data-quick-booking-id] option[value="accepted"]');
        const control=window.OVRAdminDriverAssignment.mountInline(cell,booking,valid=>{if(accept)accept.disabled=!valid;});
        assignments.set(booking.id,control);
      });
      bookingList.querySelectorAll("[data-quick-booking-id]").forEach((select) => select.addEventListener("change", async (event) => {
        const control = event.currentTarget;
        const booking = matchingBookings.find((item) => item.id === control.dataset.quickBookingId);
        const status = control.value;
        control.value = "";
        if (!booking || !quickBookingChoices(booking.status).some(([option]) => option === status)) return;
        if(status==="accepted"&&!(await assignments.get(booking.id)?.verify())){
          message("Attribuez un chauffeur actif et validé avant d’accepter.",true);return;
        }
        let reason = "";
        if (status === "refused" || status === "cancelled") {
          const supplied = window.prompt((status === "cancelled" ? "Justification obligatoire de l’annulation de " : "Motif du refus de ") + booking.reservation_number + (status === "cancelled" ? " (visible dans l’historique de réservation) :" : " (communiqué au client) :"));
          if (supplied === null) return;
          reason = supplied.trim();
          if (reason.length < 3) { message(status === "cancelled" ? "Saisissez une justification d’annulation avant de continuer." : "Saisissez un motif de refus avant de continuer.", true); return; }
          if (status === "cancelled" && reason.length > 2000) { message("Le motif ne peut pas dépasser 2 000 caractères.", true); return; }
        }
        const label = quickBookingChoices(booking.status).find(([option]) => option === status)?.[1];
        if (!window.confirm(status === "cancelled" ? cancellationConfirmation(booking) : label + " · " + booking.reservation_number + " ? Le changement sera communiqué au client.")) return;
        control.disabled = true;
        try {
          const { data: result, error: actionError } = await client.functions.invoke("admin-update-myovr-booking", { body: { bookingId: booking.id, status, reason } });
          if (actionError || !result?.changed) {
            const info = actionError?.context && typeof actionError.context.json === "function" ? await actionError.context.json().catch(() => null) : null;
            message(info?.error || info?.message || "La modification n’a pas été confirmée. Actualisez la liste avant de réessayer.", true);
            return;
          }
          const notification = result.emailSent ? "E-mail transmis au fournisseur." : "E-mail non envoyé.";
          try { await loadData(); } catch { message((bookingLabels[result.status] || result.status) + " enregistré. Actualisez la liste. " + notification, !result.emailSent); return; }
          message((bookingLabels[result.status] || result.status) + " enregistré. " + notification, !result.emailSent);
        } catch { message("Résultat non confirmé. Actualisez la liste avant de réessayer.", true); }
        finally { control.disabled = false; }
      }));
    }
    const customerList = document.getElementById("admin-customer-list");
    if (customerList) customerList.innerHTML = customers.length ? customers.map((customer) => `<tr><td><strong>${txt([customer.first_name, customer.last_name].filter(Boolean).join(" ") || "Particulier")}</strong></td><td><a href="mailto:${txt(customer.email)}">${txt(customer.email)}</a><small>${txt(customer.phone)}</small></td><td>${new Date(customer.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${customer.account_status === "suspended" ? "status-suspended" : "status-approved"}">${customer.account_status === "suspended" ? "Suspendu" : "Actif"}</span></td><td><select class="admin-status-select" aria-label="Actions du compte particulier" data-customer-id="${txt(customer.id)}"><option value="active" ${customer.account_status !== "suspended" ? "selected" : ""}>Réactiver</option><option value="suspended" ${customer.account_status === "suspended" ? "selected" : ""}>Suspendre</option><option value="delete">Supprimer</option></select></td></tr>`).join("") : '<tr><td colspan="5">Aucun compte particulier.</td></tr>';
  if (customerList) customerList.querySelectorAll("[data-customer-id]").forEach((select) => select.addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const target = customers.find((customer) => customer.id === control.dataset.customerId);
    if (!target) return;
    const previous = target.account_status === "suspended" ? "suspended" : "active";
    const action = control.value;
    if (action === "delete") {
      control.value = previous;
      const name = [target.first_name, target.last_name].filter(Boolean).join(" ") || "Compte particulier";
      const confirmation = window.prompt("Supprimer définitivement le compte de " + name + " (" + (target.email || "sans e-mail") + ") ?\nCette action est irréversible. Les comptes liés à une réservation ne peuvent pas être supprimés ici.\nSaisissez SUPPRIMER pour confirmer.");
      if (confirmation?.trim() !== "SUPPRIMER") return;
      control.disabled = true;
      try {
        const { data, error } = await client.functions.invoke("admin-delete-ovr-customer", { body: { targetUserId: target.id, confirmation: confirmation.trim() } });
        const failure = error?.context && typeof error.context.json === "function" ? await error.context.json().catch(() => null) : null;
        if (error || data?.deleted !== true) { message(failure?.code === "linked_records" ? "Ce compte est lié à des réservations ou à d’autres données à conserver. Il n’a pas été supprimé." : "Le compte n’a pas été supprimé. Vérifiez la session administrateur ou réessayez.", true); return; }
        message("Compte particulier supprimé.", false);
        await loadData();
      } catch {
        message("La suppression n’a pas été confirmée. Actualisez la liste avant de réessayer.", true);
      } finally { control.disabled = false; }
      return;
    }
    const { error } = await client.rpc("admin_set_customer_status", { target_user_id: target.id, new_status: action });
    if (error) { control.value = previous; message(error.message, true); return; }
    message("Statut du compte particulier mis à jour.", false);
    await loadData();
  }));
    customerList?.querySelectorAll("[data-customer-id]").forEach(select=>{
      const customer=customers.find(row=>row.id===select.dataset.customerId);
      if(!customer)return;
      const button=window.OVRAdminFollowup?.button({scope:"personal",userId:customer.id,
        label:[customer.first_name,customer.last_name].filter(Boolean).join(" ")||"Compte myOVR",readOnly:customer.account_status!=="active"});
      if(button)select.after(button);
    });
    const notificationList = document.getElementById("admin-notification-list");
    if (notificationList) notificationList.innerHTML = notifications.length ? notifications.map((item) => item.notification_type === "marketing_unsubscribe" ? `<li><strong>Désinscription aux actualités OVR</strong><span>${txt(item.payload.email)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}</small></li>` : item.notification_type === "customer_complaint" ? `<li class="admin-claim-notification"><strong>PRIORITÉ HAUTE · Réclamation reçue · ${txt(item.payload.reservation_number)}</strong><small>${new Date(item.created_at).toLocaleString("fr-FR")}</small><a class="button button-secondary" href="?booking_id=${encodeURIComponent(item.payload.booking_id || "")}">Ouvrir la réclamation</a></li>` : item.notification_type === "customer_booking" ? `<li><strong>Nouvelle réservation · ${txt(item.payload.reservation_number)}</strong><span>${txt(item.payload.origin)} → ${txt(item.payload.destination)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")} · ${txt(item.payload.pickup_at ? new Date(item.payload.pickup_at).toLocaleString("fr-FR") : "")}</small><a class="button button-secondary" href="administration.html?booking_id=${encodeURIComponent(item.payload.booking_id || "")}&booking_action=under_review">Ouvrir et traiter</a></li>` : `<li><strong>${item.account_type === "professional" ? "Inscription professionnelle" : "Inscription particulière"}</strong><span>${txt([item.payload.first_name, item.payload.last_name].filter(Boolean).join(" "))} · ${txt(item.payload.email)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}${item.payload.business_name ? " · " + txt(item.payload.business_name) + " · SIRET " + txt(item.payload.siret) : ""}</small></li>`).join("") : "<li>Aucune notification.</li>";
    if (notificationList) void loadMarketingUnsubscribes(notificationList);
    void window.OVRAdminComplaints?.refresh(client);
    const roleList = document.getElementById("admin-role-list");
    if (roleList) roleList.innerHTML = profiles.filter((item) => roleById.has(item.id)).map((item) => { const current = roleById.get(item.id); const name = [item.first_name,item.last_name].filter(Boolean).join(" ") || item.email; return `<tr><td>${txt(name)}</td><td>${txt(item.email)}</td><td>${txt(current)}</td><td><select class="admin-status-select" data-role-user="${txt(item.id)}" ${item.id === currentAdminId ? "disabled" : ""}><option value="customer" ${current === "customer" ? "selected" : ""}>Particulier</option><option value="professional" ${current === "professional" ? "selected" : ""}>Professionnel</option><option value="admin" ${current === "admin" ? "selected" : ""}>Administrateur</option></select></td></tr>`; }).join("");
    if (roleList) document.querySelectorAll("[data-role-user]").forEach((select) => select.addEventListener("change", async (event) => { const { error } = await client.rpc("admin_set_user_role", { target_user_id: event.currentTarget.dataset.roleUser, new_role: event.currentTarget.value }); if (error) { message(error.message, true); return; } message("Rôle du compte mis à jour.", false); await loadData(); }));
    const businessReviewerById = new Map(profiles.map((profile) => [profile.id, profile]));
    document.getElementById("business-list").innerHTML = businesses.length ? businesses.map((business) => {
      const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
      const ownerName = owner ? [owner.first_name, owner.last_name].filter(Boolean).join(" ") : "";
      const history = reviewHistoryByBusiness.get(business.id) || [];
      const historyMarkup = history.length ? `<details class="admin-details"><summary>Historique des décisions (${history.length})</summary><ol>${history.map((item) => { const reviewer = businessReviewerById.get(item.admin_id); const reviewerName = [reviewer?.first_name, reviewer?.last_name].filter(Boolean).join(" ") || reviewer?.email || "Administrateur OVR"; return `<li><strong>${txt(businessStatuses[item.action] || (item.action === "needs_information" ? "Informations demandées" : item.action))}</strong><small>${new Date(item.created_at).toLocaleString("fr-FR")} · ${txt(reviewerName)}</small>${item.reason ? `<p>${txt(item.reason)}</p>` : ""}</li>`; }).join("")}</ol></details>` : "<small>Aucune décision enregistrée.</small>";
      return `<tr data-admin-business="${txt(business.id)}"><td><strong>${txt(business.name)}</strong><small>${txt(ownerName)}${business.legal_name ? " · " + txt(business.legal_name) : ""}</small><small>SIRET ${txt(business.siret || "À vérifier")}</small></td><td><a href="mailto:${txt(owner?.email)}">${txt(owner?.email)}</a><small>${txt(owner?.phone || business.phone)}</small></td><td>${new Date(business.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${"status-" + business.status}">${businessStatuses[business.status] || business.status}</span></td><td>${historyMarkup}${statusSelect(business.status, {...Object.fromEntries(Object.entries(businessStatuses).filter(([key])=>key!=="needs_information"||business.status===key)),followup:"Demander des informations"}, "business-id", business.id)}<label class="admin-business-reason" data-business-reason-wrap="${txt(business.id)}" hidden>Motif obligatoire<textarea data-business-reason="${txt(business.id)}" rows="2" maxlength="1200" placeholder="Indiquez le motif communiqué à l’entreprise."></textarea></label><button class="button button-secondary" data-confirm-business="${txt(business.id)}" type="button" hidden>Confirmer la décision</button></td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucun compte professionnel pour le moment.</td></tr>';
    void window.OVRClubDeleteAdmin?.render({client,businesses,reload:loadData});
    document.querySelectorAll("#business-list tr[data-admin-business]").forEach((row) => {
      const companyRequests = documentRequests.filter((request) => request.business_id === row.dataset.adminBusiness);
      if (!companyRequests.length) return;
      const details = document.createElement("details"); details.className = "admin-details";
      const summary = document.createElement("summary"); summary.textContent = `Documents demandés et transmis (${companyRequests.length})`; details.append(summary);
      companyRequests.forEach((request) => {
        const block = document.createElement("section"); const heading = document.createElement("strong");
        heading.textContent = request.status === "submitted" ? "Document transmis · à examiner" : request.status === "reviewed" ? "Document examiné" : request.status === "cancelled" ? "Demande clôturée" : "En attente du document"; block.append(heading);
        const reason = document.createElement("p"); reason.textContent = request.reason; block.append(reason);
        reviewDocuments.filter((file) => file.request_id === request.id).forEach((file) => {
          const button = document.createElement("button"); button.type = "button"; button.className = "button button-secondary"; button.dataset.adminReviewDocument = file.id; button.textContent = `Ouvrir ${file.original_name}`;
          const meta = document.createElement("small"); meta.textContent = `Reçu le ${new Date(file.uploaded_at).toLocaleString("fr-FR")} · ${Math.ceil(file.file_size / 1024)} Ko`; block.append(button, meta);
        });
        details.append(block);
      });
      row.lastElementChild.prepend(details);
    });
    document.querySelectorAll("[data-admin-review-document]").forEach((button) => button.addEventListener("click", async () => {
      const file = reviewDocuments.find((item) => item.id === button.dataset.adminReviewDocument); if (!file) return;
      button.disabled = true; const documentTab = window.open("about:blank", "_blank"); if (documentTab) documentTab.opener = null;
      try { const { data, error } = await client.storage.from("ovr-business-review").createSignedUrl(file.storage_path, 300); if (error || !data?.signedUrl) throw error || new Error("Unavailable"); if (documentTab) documentTab.location = data.signedUrl; else { const link = document.createElement("a"); link.className = "button button-secondary"; link.href = data.signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = `Ouvrir ${file.original_name}`; button.replaceWith(link); } }
      catch (error) { documentTab?.close(); console.error("[OVR Admin] Private document could not be opened", error); message("Le document n’a pas pu être ouvert. Réessayez.", true); }
      finally { button.disabled = false; }
    }));
    const qualificationList = document.getElementById("admin-professional-onboarding-list");
    if (qualificationList) {
      const businessByOwner = new Map(businesses.map((item) => [item.owner_id, item]));
      const profileById = new Map(profiles.map((item) => [item.id, item]));
      const mfaByUser = new Map(securityRows.map((item) => [item.user_id, Boolean(item.mfa_required)]));
      const answerLabels = { sector: "Secteur d’activité", workforce: "Effectif", monthly_events: "Événements par mois", event_types: "Types d’événements", services: "Prestations souhaitées", event_attendance: "Participants habituels", service_areas: "Zones géographiques", usage_frequency: "Fréquence d’utilisation", current_provider: "Prestataire actuel", use_cases: "Cadre d’utilisation", monthly_budget: "Budget mensuel", start_timing: "Échéance de démarrage", advisor_contact: "Accompagnement souhaité", special_needs: "Besoins particuliers", company_correction_request: "Correction professionnelle demandée" };
      const answerText = (value) => Array.isArray(value) ? value.join(" · ") : String(value || "—");
      const detailHtml = (answers) => Object.entries(answerLabels).filter(([key]) => answers?.[key]).map(([key, label]) => `<div><dt>${label}</dt><dd>${txt(answerText(answers[key]))}</dd></div>`).join("");
      qualificationList.innerHTML = qualificationRows.length ? qualificationRows.map((row) => {
        const business = businesses.find((item) => item.id === row.business_id) || businessByOwner.get(row.user_id);
        const owner = profileById.get(row.user_id);
        const name = [owner?.first_name, owner?.last_name].filter(Boolean).join(" ") || "Représentant à renseigner";
        const answers = row.answers || {};
        const advisor = String(answers.advisor_contact || "");
        return `<tr data-qualification-search="${txt([business?.name,business?.legal_name,name,owner?.email,answers.sector,answers.services,answers.service_areas,answers.monthly_budget,advisor].join(" ").toLowerCase())}" data-advisor="${advisor.startsWith("Oui") ? "yes" : advisor ? "no" : "unset"}"><td><strong>${txt(business?.legal_name || business?.name || "Entreprise à renseigner")}</strong><small>${txt(name)} · ${txt(owner?.email || "E-mail indisponible")}</small><small>SIRET ${txt(business?.siret || "À renseigner")}</small></td><td>${txt(answers.sector || "—")}<small>${txt(answers.workforce || "Effectif non renseigné")}</small><small>${txt(answers.service_areas || "Zone non renseignée")}</small></td><td>${txt(answerText(answers.services))}<small>${txt(answers.usage_frequency || "Fréquence non renseignée")}</small><small>${txt(answers.monthly_budget || "Budget non renseigné")}</small></td><td>${txt(answers.start_timing || "Échéance non renseignée")}<small>${txt(answers.advisor_contact || "Souhait de contact non renseigné")}</small><small>2FA : ${mfaByUser.get(row.user_id) ? "Activée" : "Non activée"}</small></td><td><span class="status-badge ${row.status === "completed" ? "status-approved" : "status-pending"}">${row.status === "completed" ? "Parcours terminé" : "En cours · étape " + Number(row.current_step || 0)}</span><small>Version ${txt(row.questionnaire_version)}</small><details class="admin-details"><summary>Réponses complètes</summary><dl class="admin-qualification-details">${detailHtml(answers) || "<div><dt>Réponses</dt><dd>Aucune réponse enregistrée.</dd></div>"}</dl><p>Informations professionnelles : ${row.company_info_confirmed ? "vérifiées par le représentant" : "à confirmer"}. Validation administrative : ${businessStatuses[business?.status] || "non renseignée"}.</p></details></td></tr>`;
      }).join("") : '<tr><td colspan="5">Aucun parcours de bienvenue enregistré depuis son activation.</td></tr>';
      const search = document.getElementById("admin-professional-onboarding-search")?.value.toLowerCase() || "";
      const advisorFilter = document.getElementById("admin-professional-advisor-filter")?.value || "all";
      qualificationList.querySelectorAll("tr[data-qualification-search]").forEach((row) => { row.hidden = !row.dataset.qualificationSearch.includes(search) || (advisorFilter !== "all" && row.dataset.advisor !== advisorFilter); });
    }
    document.getElementById("admin-request-list").innerHTML = requests.length ? requests.map((row) => {
      const business = Array.isArray(row.businesses) ? row.businesses[0] : row.businesses;
      const privateNote = Array.isArray(row.admin_request_notes) ? row.admin_request_notes[0]?.note : row.admin_request_notes?.note;
      const quote = quoteRows.find((item) => item.request_id === row.id);
      const services = (row.service_codes || []).map((code) => ({ customer_drive:"Raccompagnement clients",employee_drive:"Raccompagnement collaborateurs",vehicle_move:"Déplacement de véhicule",shuttle:"Navette",van:"Van",valet_staff:"Voituriers",key_vestiaire:"Vestiaire de clés",custom:"Prestation personnalisée" }[code] || code)).join(" · ");
      const euros = (cents) => (Number(cents || 0) / 100).toLocaleString("fr-FR", { style:"currency", currency:"EUR" });
      const quoteMarkup = quote ? `<h4>Estimation ${txt(quote.quote_number)}</h4><p>${quote.quote_kind === "custom_quote_required" ? "Devis personnalisé à chiffrer" : "Estimation HT préliminaire"} · Forfait ${euros(quote.fixed_ht_cents)} · Courses estimées ${euros(quote.variable_ht_cents)} · Part entreprise ${euros(quote.company_variable_ht_cents)} · Total entreprise ${euros(quote.subtotal_ht_cents)} HT</p><p>Financement : ${txt(row.funding_model)}. TVA à confirmer ; aucun paiement n’est demandé.</p>` : "<p>Aucun devis associé.</p>";
      return `<tr><td><strong>${txt(business?.name || "Entreprise")}</strong><small>${txt(row.event_name)} · ${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</small><small>${txt(row.contact_name)} · <a href="mailto:${txt(row.contact_email)}">${txt(row.contact_email)}</a> · ${txt(row.contact_phone)}</small></td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")} · ${txt(String(row.start_time).slice(0, 5))}${row.end_time ? "–" + txt(String(row.end_time).slice(0, 5)) : ""}<small>${txt(row.venue)}</small></td><td>${row.participant_count} participants<small>${row.potential_clients} clients OVR · ${row.potential_drivers} chauffeurs</small></td><td><span class="status-badge status-${row.status}">${requestStatuses[row.status] || row.status}</span></td><td>${statusSelect(row.status, requestStatuses, "request-id", row.id)}<details class="admin-details"><summary>Détails & devis</summary><p>${txt(row.additional_info) || "Pas d’information complémentaire."}</p><p>Prestations : ${txt(services || "Non renseignées")} · ${txt(String(row.requested_driver_count || "—"))} voituriers · prise en charge ${txt(row.funding_model || "—")}</p>${quoteMarkup}<label>Note interne OVR<textarea data-note="${txt(row.id)}" rows="2">${txt(privateNote)}</textarea></label><button class="button button-secondary" type="button" data-save-note="${txt(row.id)}">Enregistrer la note</button></details></td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucune demande transmise.</td></tr>';
    const tariffHost = document.getElementById("admin-ovrclub-tariffs");
    if (tariffHost) {
      const activeVersion = tariffVersions[0];
      const activeItems = tariffItems.filter((item) => item.version_id === activeVersion?.id);
      const tariffLabels = { staff_2:"2 voituriers · 4 h",staff_3:"3 voituriers · 4 h",staff_4:"4 voituriers · 4 h",staff_5:"5 voituriers · 4 h",ride_lt15:"Moins de 15 min",ride_15_19:"15 à moins de 20 min",ride_20_29:"20 à moins de 30 min",ride_30_40:"30 à 40 min incluses",ride_gt40:"Plus de 40 min" };
      const tariffField = (key) => { const item = activeItems.find((entry) => entry.tariff_key === key); return `<label>${tariffLabels[key]} (€ HT)<input type="number" min="0" step="0.01" required data-tariff-key="${key}" value="${item ? (item.amount_ht_cents / 100).toFixed(2) : ""}"></label>`; };
      tariffHost.innerHTML = `<p>Version active : ${activeVersion ? `v${activeVersion.version_number}, depuis le ${new Date(activeVersion.effective_from + "T12:00:00").toLocaleDateString("fr-FR")}` : "non disponible"}. Les versions précédentes restent conservées et les devis existants ne sont pas recalculés.</p><form id="admin-ovrclub-tariff-form" class="portal-form"><div class="admin-tariff-fields">${["staff_2","staff_3","staff_4","staff_5","ride_lt15","ride_15_19","ride_20_29","ride_30_40","ride_gt40"].map(tariffField).join("")}</div><div class="portal-two-fields"><label>Date d’effet<input type="date" name="effective_date" required min="${new Date().toISOString().slice(0,10)}" value="${new Date().toISOString().slice(0,10)}"></label><label>Motif de la modification<input name="version_note" maxlength="500" required></label></div><button class="button button-secondary" type="submit">Créer une nouvelle version tarifaire</button><p class="portal-copy">Les navettes, vans, vestiaire de clés et prestations personnalisées restent sur devis. Aucun tarif complémentaire n’est inventé.</p></form><ol>${tariffVersions.map((version) => `<li>Version ${version.version_number} · effet ${new Date(version.effective_from + "T12:00:00").toLocaleDateString("fr-FR")} · ${txt(version.note)}</li>`).join("")}</ol>`;
      document.getElementById("admin-ovrclub-tariff-form")?.addEventListener("submit", async (event) => {
        event.preventDefault(); const form = event.currentTarget; const values = Object.fromEntries(new FormData(form));
        const keys = ["staff_2","staff_3","staff_4","staff_5"], rides = ["ride_lt15","ride_15_19","ride_20_29","ride_30_40","ride_gt40"];
        const packageRates = keys.map((key) => ({ key, amount_ht_cents: Math.round(Number(form.querySelector(`[data-tariff-key="${key}"]`).value) * 100) }));
        const rideRates = rides.map((key) => ({ key, amount_ht_cents: Math.round(Number(form.querySelector(`[data-tariff-key="${key}"]`).value) * 100) }));
        const { error: saveError } = await client.rpc("admin_create_ovrclub_tariff_version", { effective_date: values.effective_date, package_rates: packageRates, ride_rates: rideRates, version_note: values.version_note });
        if (saveError) { message("La nouvelle grille n’a pas été enregistrée. Vérifiez la date, les montants et vos droits.", true); console.error("[OVR Admin] Tariff version rejected", saveError); return; }
        message("Nouvelle version de la grille tarifaire OVR Club enregistrée.", false); await loadData();
      });
    }
    const routeTariffHost = document.getElementById("admin-route-tariffs");
    if (routeTariffHost) {
      const bands = routeTariffResult.data || [];
      routeTariffHost.innerHTML = bands.length ? `<form class="portal-form admin-route-tariff-form"><p class="portal-copy">Tarifs du simulateur public et de l’estimation myOVR, par durée de trajet.</p><div class="admin-route-tariff-grid">${bands.map((band) => `<label>${txt(band.label)}<input type="number" min="0" step="0.01" required data-route-tariff="${txt(band.band_key)}" value="${(band.amount_cents / 100).toFixed(2)}" aria-label="Tarif ${txt(band.label)} en euros"></label>`).join("")}</div><label>Motif de la modification<textarea name="reason" required minlength="3" maxlength="1000" rows="2"></textarea></label><button class="button button-primary" type="submit">Publier la nouvelle grille</button><p class="admin-route-tariff-feedback" role="status" aria-live="polite"></p></form>` : '<p>La grille de trajet n’est pas encore configurée.</p>';
      routeTariffHost.querySelector("form")?.addEventListener("submit", async (event) => {
        event.preventDefault(); const form = event.currentTarget; const submit = form.querySelector("button[type=submit]"); const feedback = form.querySelector("[role=status]");
        const rates = Object.fromEntries([...form.querySelectorAll("[data-route-tariff]")].map((input) => [input.dataset.routeTariff, Math.round(Number(input.value) * 100)]));
        if (Object.values(rates).some((amount) => !Number.isInteger(amount) || amount < 0)) { feedback.textContent = "Vérifiez les montants renseignés."; return; }
        submit.disabled = true;
        try { const { error } = await client.rpc("admin_update_ovr_route_tariffs", { requested_rates: rates, change_reason: form.elements.reason.value.trim() }); if (error) throw error; feedback.textContent = "Nouvelle grille publiée. Les prochains trajets utiliseront ces tarifs."; await loadData(); }
        catch (error) { console.error("[OVR Admin] Route tariff update failed", error); feedback.textContent = "La grille n’a pas pu être mise à jour. Réessayez."; }
        finally { submit.disabled = false; }
      });
    }
    const applyBusinessDecision = async (id, next, reason) => {
      if(!["pending","approved","rejected","suspended"].includes(next))return;
      const { error } = await client.rpc("admin_review_business", { target_business_id: id, requested_action: next, decision_reason: reason });
      if (error) { console.error("[OVR Admin] Business review action failed", error); message("La décision n’a pas été enregistrée. Vérifiez vos droits et réessayez.", true); return; }
      const { data: emailResult, error: emailError } = await client.functions.invoke("notify-business-status", { body: { businessId: id, action: next, reason } });
      const emailMessage = emailError || emailResult?.emailSent === false ? " La notification est enregistrée dans OVR Club, mais l’e-mail n’a pas été confirmé comme accepté." : " Notification transmise par e-mail.";
      message("Statut du compte mis à jour." + emailMessage, false);
      await loadData();
    };
    document.querySelectorAll("[data-business-id]").forEach((select) => select.addEventListener("change", (event) => {
      const id = event.currentTarget.dataset.businessId; const next = event.currentTarget.value;
      const reasonRequired = ["rejected", "suspended"].includes(next);
      const reasonWrap = document.querySelector(`[data-business-reason-wrap="${CSS.escape(id)}"]`);
      const confirmButton = document.querySelector(`[data-confirm-business="${CSS.escape(id)}"]`);
      if(next==="followup"){
        const business=businesses.find(row=>row.id===id);
        event.currentTarget.value=business?.status||"pending";
        if(reasonWrap)reasonWrap.hidden=true;
        if(confirmButton)confirmButton.hidden=true;
        if(business)window.OVRAdminFollowup?.open({scope:"professional",userId:business.owner_id,businessId:id,label:business.name,readOnly:["rejected","suspended"].includes(business.status)});
        return;
      }
      if(next==="needs_information")return;
      if (reasonWrap) reasonWrap.hidden = !reasonRequired;
      if (confirmButton) confirmButton.hidden = !reasonRequired;
      if (reasonRequired) { document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.focus(); return; }
      applyBusinessDecision(id, next, "");
    }));
    document.querySelectorAll("[data-confirm-business]").forEach((button) => button.addEventListener("click", () => {
      const id = button.dataset.confirmBusiness;
      const next = document.querySelector(`[data-business-id="${CSS.escape(id)}"]`)?.value || "";
      const reason = document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.value.trim() || "";
      if (reason.length < 3) { message("Indiquez un motif d’au moins trois caractères avant de confirmer.", true); document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.focus(); return; }
      button.disabled = true;
      applyBusinessDecision(id, next, reason).finally(() => { button.disabled = false; });
    }));
    document.querySelectorAll("[data-request-id]").forEach((select) => select.addEventListener("change", async (event) => {
      const id = event.currentTarget.dataset.requestId; const row = requests.find((item) => item.id === id); const note = document.querySelector(`[data-note="${CSS.escape(id)}"]`)?.value || "";
      const { error } = await client.rpc("admin_set_request_status", { target_request_id: id, new_status: event.currentTarget.value, note });
      if (error) { message(error.message, true); return; } message("État de la demande mis à jour pour « " + row.event_name + " ».", false); await loadData();
    }));
    document.querySelectorAll("[data-save-note]").forEach((button) => button.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.saveNote;
      const select = document.querySelector(`[data-request-id="${CSS.escape(id)}"]`);
      const note = document.querySelector(`[data-note="${CSS.escape(id)}"]`)?.value || "";
      const { error } = await client.rpc("admin_set_request_status", { target_request_id: id, new_status: select?.value || "submitted", note });
      if (error) { message(error.message, true); return; } message("Note interne enregistrée.", false); await loadData();
    }));

  }

  async function renderSession(session) {
    const sequence = ++renderSequence;
    if (mfaGate) mfaGate.hidden = true;
    if (!session?.user) { stopAttention(); if (adminIdleTimer) clearTimeout(adminIdleTimer); authPanel.hidden = false; workspace.hidden = true; message(window.ovrSupabaseSetupError || "Connectez-vous avec le compte administrateur OVR.", !!window.ovrSupabaseSetupError); return; }
    if (String(session.user.email || "").toLowerCase() !== ADMIN_EMAIL) {
      stopAttention();
      await client.auth.signOut({ scope: "local" });
      authPanel.hidden = false; workspace.hidden = true; message("Ce compte n’est pas autorisé à accéder à OVR Admin.", true); return;
    }
    const { data: role, error } = await client.from("user_roles").select("role").eq("user_id", session.user.id).maybeSingle();
    if (sequence !== renderSequence) return;
    if (error || role?.role !== "admin") { stopAttention(); await client.auth.signOut({ scope: "local" }); authPanel.hidden = false; workspace.hidden = true; message("Ce compte n’est pas autorisé à accéder à OVR Admin.", true); return; }
    const emailVerified = await window.OVREmailMfa?.isVerified(client);
    if (sequence !== renderSequence) return;
    if (!emailVerified) {
      stopAttention();
      authPanel.hidden = true; workspace.hidden = true; mfaGate.hidden = false;
      if (emailMfaPendingSession !== session.access_token) {
        emailMfaPendingSession = session.access_token;
        await window.OVREmailMfa.show(mfaGate, client, "admin", async () => {
          emailMfaPendingSession = "";
          const { data } = await client.auth.getSession();
          await renderSession(data.session);
        });
      }
      return;
    }
    emailMfaPendingSession = "";
    authPanel.hidden = true; workspace.hidden = false;
    message("", false);
    resetAdminIdleTimer();
    if (!document.documentElement.dataset.adminIdleBound) {
      document.documentElement.dataset.adminIdleBound = "true";
      ["pointerdown", "keydown", "touchstart", "wheel", "scroll"].forEach((eventName) => document.addEventListener(eventName, () => { if (!workspace.hidden) resetAdminIdleTimer(); }, { passive: true }));
    }
    if (!notificationChannel) notificationChannel = client.channel("ovr-admin-registration-notifications").on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_notifications" }, (event) => { if(event.new?.notification_type==="customer_complaint")void window.OVRAdminComplaints?.refresh(client); return loadData().catch((error) => message(error.message, true)); }).subscribe();
    if (!document.getElementById("admin-account-stats")) {
      const overview = document.createElement("section"); overview.className = "portal-card"; overview.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> VUE D’ENSEMBLE</p><h2>Comptes OVR</h2></div><button class="button button-secondary" id="admin-push-optin" type="button">Activer les notifications</button></div><div class="admin-stats-grid" id="admin-account-stats"></div>';
      workspace.prepend(overview);
      const customerSection = document.createElement("section"); customerSection.className = "portal-card"; customerSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> ESPACE PERSONNEL</p><h2>Comptes particuliers</h2></div></div><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Nom</th><th>Coordonnées</th><th>Inscription</th><th>Statut</th><th>Actions</th></tr></thead><tbody id="admin-customer-list"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>';
      const customerSearch = document.createElement("input"); customerSearch.id = "admin-customer-search"; customerSearch.type = "search"; customerSearch.placeholder = "Rechercher un nom, e-mail ou téléphone"; customerSearch.setAttribute("aria-label", "Rechercher un compte particulier"); customerSearch.className = "admin-search"; customerSearch.addEventListener("input", () => document.querySelectorAll("#admin-customer-list tr").forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(customerSearch.value.toLowerCase()); })); customerSection.querySelector(".portal-card-heading").after(customerSearch);
      workspace.prepend(customerSection);
      const bookingSection = document.createElement("section"); bookingSection.className = "portal-card"; bookingSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> RÉSERVATIONS MYOVR</p><h2>Suivi des demandes et règlements</h2></div></div><div class="admin-booking-filters"><label>Course<select id="admin-booking-status-filter"><option value="all">Tous les statuts</option><option value="pending_validation">En attente</option><option value="under_review">À l’étude</option><option value="accepted">Acceptée</option><option value="refused">Refusée</option><option value="in_progress">En cours</option><option value="completed">Terminée</option><option value="cancelled">Annulée</option></select></label><label>Paiement<select id="admin-booking-payment-filter"><option value="all">Tous</option><option value="due_on_site">À régler</option><option value="partially_paid">Partiel</option><option value="paid_card_on_site">Réglé par carte</option><option value="paid_cash_on_site">Réglé en espèces</option><option value="failed">Échec</option><option value="cancelled">Annulé</option><option value="checkout_open">Paiement Stripe en cours</option><option value="paid_online">Payé en ligne</option><option value="refund_review">Remboursement à examiner</option><option value="refund_partial">Remboursement partiel</option><option value="refunded">Remboursé</option></select></label><label>Moyen<select id="admin-booking-method-filter"><option value="all">Tous</option><option value="card_on_site">Carte bancaire sur place</option><option value="cash_on_site">Espèces sur place</option><option value="card_online">Carte en ligne via Stripe</option></select></label></div><div class="portal-table-wrap"><table role="table" class="portal-table admin-bookings-table"><thead role="rowgroup"><tr role="row"><th>Réservation</th><th>Client et coordonnées</th><th>Adresses et horaire</th><th>Distance / durée</th><th>Véhicule</th><th>Montants et paiement</th><th>Statut course</th><th>Attribution chauffeur</th><th>Actions</th><th>Détail</th></tr></thead><tbody role="rowgroup" id="admin-booking-list"><tr><td colspan="10">Chargement…</td></tr></tbody></table></div>';
      workspace.append(bookingSection);
      const financeSection = document.createElement("section"); financeSection.className = "portal-card"; financeSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> FINANCES MYOVR</p><h2>Encaissements sur place</h2></div></div><p class="portal-copy">Les paiements en ligne restent indisponibles. Une course acceptée n’est pas considérée comme payée.</p><div class="admin-stats-grid" id="admin-financial-stats"><article class="admin-stat">Chargement…</article></div>';
      workspace.append(financeSection);
      ["admin-booking-status-filter", "admin-booking-payment-filter", "admin-booking-method-filter"].forEach((id) => document.getElementById(id).addEventListener("change", () => loadData().catch((error) => message(error.message, true))));
      const notificationSection = document.createElement("section"); notificationSection.className = "portal-card"; notificationSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> NOTIFICATIONS</p><h2>Notifications OVR</h2></div></div><ul class="admin-notifications" id="admin-notification-list"><li>Chargement…</li></ul>';
      workspace.prepend(notificationSection);
      const rolesSection = document.createElement("section"); rolesSection.className = "portal-card"; rolesSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> SÉCURITÉ</p><h2>Rôles administrateur</h2></div></div><p class="portal-copy">La modification est validée côté serveur. Un compte ne peut pas se promouvoir lui-même.</p><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Compte</th><th>E-mail</th><th>Rôle actuel</th><th>Gestion</th></tr></thead><tbody id="admin-role-list"></tbody></table></div>';
      workspace.prepend(rolesSection);
      const qualificationSection = document.createElement("section"); qualificationSection.className = "portal-card"; qualificationSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> OVR CLUB</p><h2>Qualification des entreprises</h2></div></div><p class="portal-copy">Réponses transmises par les représentants. Les secrets MFA ne sont jamais affichés.</p><div class="admin-qualification-filters"><label>Recherche<input id="admin-professional-onboarding-search" type="search" placeholder="Entreprise, besoin, zone, budget…"></label><label>Souhait de contact<select id="admin-professional-advisor-filter"><option value="all">Tous</option><option value="yes">Souhaite être accompagné</option><option value="no">Ne souhaite pas être accompagné</option></select></label></div><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Entreprise / représentant</th><th>Secteur / effectif / zone</th><th>Besoins / budget</th><th>Échéance / contact / sécurité</th><th>Parcours et réponses</th></tr></thead><tbody id="admin-professional-onboarding-list"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>';
      workspace.append(qualificationSection);
      const tariffSection = document.createElement("section"); tariffSection.className = "portal-card"; tariffSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> OVR CLUB</p><h2>Grille tarifaire professionnelle</h2></div></div><p class="portal-copy">Les changements créent une nouvelle version datée ; ils ne changent pas les devis déjà enregistrés. Les prestations non tarifées restent à chiffrer par OVR.</p><div id="admin-ovrclub-tariffs"><p>Chargement de la grille…</p></div>';
      workspace.append(tariffSection);
      const myovrTariffs = document.createElement("section");myovrTariffs.className="portal-card";
      myovrTariffs.innerHTML='<div class="portal-card-heading"><div><p class="eyebrow"><span></span> MYOVR</p><h2>Tarification des trajets myOVR</h2></div></div><div id="admin-route-tariffs"><p>Chargement de la grille…</p></div>';
      workspace.append(myovrTariffs);
      const applyQualificationFilters = () => {
        const search = document.getElementById("admin-professional-onboarding-search").value.toLowerCase();
        const advisor = document.getElementById("admin-professional-advisor-filter").value;
        document.querySelectorAll("#admin-professional-onboarding-list tr[data-qualification-search]").forEach((row) => { row.hidden = !row.dataset.qualificationSearch.includes(search) || (advisor !== "all" && row.dataset.advisor !== advisor); });
      };
      document.getElementById("admin-professional-onboarding-search").addEventListener("input", applyQualificationFilters);
      document.getElementById("admin-professional-advisor-filter").addEventListener("change", applyQualificationFilters);
    }
    setupAdminNavigation();
    if (!adminAttention) adminAttention = window.OVRAdminAttention?.mount({client,workspace,openSection:(key,page)=>openAdminWorkspace(key,page),refreshData:()=>loadData().catch(error=>message(error.message,true))});
    try { await loadData(); await openBookingFromLink(); } catch (loadError) { message(loadError.message || "Impossible de lire les données administrateur.", true); }
  }
  if (!client) { authPanel.hidden = false; message(window.ovrSupabaseSetupError, true); return; }
  client.auth.getSession().then(({ data, error }) => error ? message(error.message, true) : renderSession(data.session));
  client.auth.onAuthStateChange((_event, session) => {
    if (_event === "SIGNED_OUT") {stopAttention();window.OVRConfirmLogout?.dismiss();}
    if (_event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0);
  });
  document.getElementById("admin-login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
    if (!data.email || !data.password) return loginMessage("Veuillez compléter tous les champs obligatoires.");
    if (String(data.email).trim().toLowerCase() !== ADMIN_EMAIL) return loginMessage("Adresse e-mail ou mot de passe incorrect.");
    const button = form.querySelector('[type="submit"]'); button.disabled = true;
    try { const { error } = await client.auth.signInWithPassword({ email: data.email.trim(), password: data.password }); if (error) loginMessage(authFeedback?.normalize(error, "Adresse e-mail ou mot de passe incorrect.")); else { loginMessage(""); form.elements.password.value = ""; } }
    catch (error) { console.error("[OVR Admin] Sign-in failed", error); loginMessage("La connexion est temporairement indisponible. Veuillez réessayer dans quelques instants."); }
    finally { button.disabled = false; }
  });
  document.getElementById("admin-forgot-password").addEventListener("click", async (event) => {
    const resetButton = event.currentTarget;
    const email = document.querySelector('#admin-login-form [name="email"]').value.trim().toLowerCase();
    if (email !== ADMIN_EMAIL) return loginMessage("Saisissez l’adresse e-mail autorisée pour demander un lien de réinitialisation.");
    resetButton.disabled = true;
    try {
      sessionStorage.setItem("ovr-password-recovery-space", "admin");
      const { error } = await client.auth.resetPasswordForEmail(ADMIN_EMAIL, { redirectTo: "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=admin" });
      if (error) throw error;
      loginMessage("Si cette adresse est enregistrée, un e-mail de réinitialisation va lui être envoyé.", false);
    } catch (error) { console.error("[OVR Admin] Password reset request failed", error); loginMessage("La demande de réinitialisation est temporairement indisponible. Veuillez réessayer dans quelques instants."); }
    finally { resetButton.disabled = false; }
  });
  document.querySelector(".admin-password-toggle")?.addEventListener("click", (event) => {
    const button = event.currentTarget; const input = button.closest(".admin-password-field").querySelector("input");
    const shown = input.type === "password"; input.type = shown ? "text" : "password";
    button.setAttribute("aria-pressed", String(shown)); button.setAttribute("aria-label", shown ? "Masquer le mot de passe" : "Afficher le mot de passe");
    input.focus({ preventScroll: true });
  });
  document.getElementById("admin-refresh").addEventListener("click", () => loadData().catch((error) => message(error.message, true)));
  document.addEventListener("click", async (event) => {
    if (!event.target.matches("#admin-push-optin")) return;
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.PushManager) return message("Les notifications push ne sont pas prises en charge par ce navigateur.", true);
    if (!window.OVR_VAPID_PUBLIC_KEY) return message("La clé publique VAPID n’est pas encore définie dans la variable Netlify OVR_VAPID_PUBLIC_KEY.", true);
    const permission = await Notification.requestPermission(); if (permission !== "granted") return message("Autorisation de notification non accordée.", true);
    try { const registration = await navigator.serviceWorker.register("/service-worker.js"); const existing = await registration.pushManager.getSubscription(); const encoded = window.OVR_VAPID_PUBLIC_KEY.replace(/-/g,"+").replace(/_/g,"/"); const padded = encoded + "=".repeat((4 - encoded.length % 4) % 4); const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(padded), c => c.charCodeAt(0)) }); const user = (await client.auth.getUser()).data.user; const { error } = await client.from("web_push_subscriptions").upsert({ user_id: user.id, endpoint: subscription.endpoint, subscription: subscription.toJSON(), disabled_at: null }, { onConflict: "endpoint" }); if (error) throw error; message("Notifications push activées sur cet appareil.", false); }
    catch (error) { message("Activation push impossible : " + error.message, true); }
  });
  document.getElementById("admin-sign-out").addEventListener("click", event => {void confirmAdminSignout(event.currentTarget);});
  async function confirmAdminSignout(button) {
    if(button.disabled||!await (window.OVRConfirmLogout?.ask({scope:"admin",trigger:button}) ?? window.confirm("Confirmer la déconnexion d’OVR Admin ?")))return;
    button.disabled=true;
    try { const { error } = await client.auth.signOut(); if (error) message(error.message, true); }
    catch { message("La déconnexion n’a pas abouti. Réessayez.", true); }
    finally { button.disabled=false; }
  }
})();


