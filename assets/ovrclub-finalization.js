(function () {
  const panel = document.getElementById("club-finalization-panel");
  const list = document.getElementById("club-quotes-list");
  if (!panel || !list) return;
  const E = (tag,text,cls) => {const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const button = (text,main=false) => {const b=E("button",text,"button "+(!main&&/^Retour(?: |$)/.test(text)?"ovrclub-wizard-back":main?"button-gold":"button-secondary"));b.type="button";return b;};
  const label = { customer_drive:"Raccompagnement des clients ou collaborateurs dans leur propre voiture", employee_drive:"Raccompagnement des collaborateurs dans leur propre voiture", vehicle_move:"Déplacement de véhicules sans passager", shuttle:"Navettes d’entreprise", key_vestiaire:"Service de vestiaire de clés", van:"Transport en van", valet_staff:"Mise à disposition de voituriers",custom:"Prestation personnalisée" };
  const displayDate = value => String(value||"").replace(/^(\d{4})-(\d{2})-(\d{2}).*/, "$3/$2/$1");
  const cash = n => new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"}).format(n/100);
  function open({client,quote,request={},business={},status,showShare=false,returnFocus,onFinalized}) {
    if (!quote?.id || !client) return;
    let notes="";
    let busy=false;
    list.hidden=true;
    panel.hidden=false;
    let invitationUrl="";
    try{
      const url=new URL(status?.href||"",location.origin);
      if(status?.href && url.origin===location.origin && /^\/espace-personnel(?:\.html)?$/.test(url.pathname))invitationUrl=url.href;
    }catch{}

    function frame(title,description){
      panel.replaceChildren();panel.classList.remove("ovrclub-share-page","ovrclub-completed-page");
      const eyebrow=E("p","OVR CLUB · DEMANDE DE PRESTATION","myovr-eyebrow");
      const heading=E("h2",title);
      heading.tabIndex=-1;
      panel.append(eyebrow,heading);
      if(title.endsWith("?"))panel.append(E("p","On vous accompagne et on sécurise vos événements. C’est ça, l’esprit tranquille OVR Club.","ovrclub-wizard-slogan"));
      if(description)panel.append(E("p",description));
      heading.focus();
    }
    function controls(...items) {
      const row=E("div",null,"ovrclub-finalization-actions");
      row.append(...items);panel.append(row);
    }
    function leave(){panel.replaceChildren();panel.classList.remove("ovrclub-share-page","ovrclub-completed-page");panel.hidden=true;list.hidden=false;if(returnFocus?.isConnected)returnFocus.focus();}
    function share(){
      if(!invitationUrl){if(status?.finalized_at)completed();else special();return;}
      panel.replaceChildren();panel.classList.remove("ovrclub-completed-page");panel.classList.add("ovrclub-share-page");
      const content=E("div",null,"ovrclub-share-content");
      const heading=E("h2","Voici le lien à communiquer à vos salariés");
      heading.tabIndex=-1;
      const intro=E("p","Partagez ce lien avec votre équipe. Vos salariés pourront retrouver l’événement et préparer leur retour.");
      content.append(E("p","INVITATION À VOTRE ÉVÉNEMENT","ovrclub-wizard-kicker"),heading,
        E("p","On vous accompagne et on sécurise vos événements. C’est ça, l’esprit tranquille OVR Club.","ovrclub-wizard-slogan"),intro);
      const label=E("label","Lien d’invitation","ovrclub-share-label");
      const input=E("input");
      input.id="club-share-invitation";input.type="text";input.readOnly=true;input.value=invitationUrl;
      label.htmlFor=input.id;
      const row=E("div",null,"ovrclub-share-link");
      const copy=button("Copier le lien",true);
      row.append(input,copy);
      const feedback=E("p","","ovrclub-share-feedback");
      feedback.setAttribute("role","status");
      copy.addEventListener("click",async()=>{
        try{await navigator.clipboard.writeText(invitationUrl);feedback.textContent="Lien copié. Il ne reste plus qu’à le partager !";}
        catch{input.focus();input.select();feedback.textContent="Le lien est sélectionné. Copiez-le pour le partager.";}
      });
      const note=E("p",status?.finalized_at?"Le lien est actif.":"Le lien sera utilisable après l’envoi final de votre demande.","ovrclub-share-note");
      const back=button("Retour aux devis");back.addEventListener("click",leave);
      const proceed=button(status?.finalized_at?"Voir la confirmation":"Confirmer",true);proceed.addEventListener("click",status?.finalized_at?completed:special);
      const actions=E("div",null,"ovrclub-finalization-actions");actions.append(back,proceed);
      content.append(label,row,feedback,note,actions);
      const photo=E("div",null,"ovrclub-share-photo");
      photo.setAttribute("aria-hidden","true");
      panel.append(content,photo);heading.focus();
    }
    function special(){
      frame("Avez-vous des demandes particulières ?","Ce champ est facultatif.");
      const box=E("textarea");
      box.id="club-special-requests";box.rows=4;box.maxLength=1500;box.value=notes;
      const title=E("label","Précisez votre demande");
      title.htmlFor=box.id;panel.append(title,box);
      const next=button("Voir le récapitulatif",true);
      next.addEventListener("click",()=>{notes=box.value.trim();review();});
      controls(next);
    }
    function review(){
      frame("Récapitulatif de votre demande","Vérifiez les informations avant d’envoyer votre demande à On Vous Ramène.");
      const rows=E("dl",null,"ovrclub-finalization-recap");
      const value = (title,details) => {rows.append(E("dt",title),E("dd",details||"Non renseigné"));};
      value("Entreprise",business.legal_name||business.name);
      value("Événement",request.event_name);
      value("Date, horaires et lieu",[displayDate(request.event_date),[request.start_time?.slice(0,5),request.end_time?.slice(0,5)].filter(Boolean).join(" à "),request.venue].filter(Boolean).join(" · "));
      value("Point de contact",[request.contact_name,request.contact_email,request.contact_phone].filter(Boolean).join(" · "));
      value("Prestations demandées",(request.service_codes||quote.snapshot?.service_codes||[]).map(code=>label[code]).filter(Boolean).join(" · "));
      const count=request.requested_driver_count||quote.snapshot?.driver_count;
      const priced=quote.quote_kind==="preliminary_estimate" && quote.fixed_ht_cents>0;
      value("Forfait de mobilisation",[count&&count+" voituriers",priced?"4 heures":null,priced?cash(quote.fixed_ht_cents)+" HT, hors courses":"Sur devis"].filter(Boolean).join(" · "));
      if(request.potential_clients!=null)value("Utilisateurs OVR estimés",String(request.potential_clients));
      const split=request.funding_model==="full" ? "Courses prises en charge par l’entreprise"
        : request.funding_model==="drivers_only" ? "Courses à la charge du salarié ou du client"
        : "Prise en charge partielle ; part individuelle calculée après estimation du trajet";
      value("Répartition des courses",split);
      value("Demandes particulières",notes||"Aucune");
      panel.append(rows);
      const back=button("Retour");
      const submit=button("Confirmer et envoyer ma demande",true);
      back.addEventListener("click",special);
      const feedback=E("p");feedback.setAttribute("role","status");
      panel.append(feedback);
      controls(back,submit);
      submit.addEventListener("click",async()=>{
        if(busy)return;
        busy=true;back.disabled=submit.disabled=true;
        feedback.textContent="Envoi de votre demande…";
        try{
          const {data,error}=await client.rpc("ovrclub_finalize_event_request",{p_quote_id:quote.id,p_special_requests:notes});
          if(error||!data?.finalized_at)throw new Error();
          completed();
          if(onFinalized)Promise.resolve().then(onFinalized).catch(()=>{});
        }catch{feedback.textContent="Votre demande n’a pas pu être confirmée. Réessayez sans ressaisir vos informations.";}
        finally{busy=false;back.disabled=submit.disabled=false;}
      });
    }
    function completed(){
      frame("Votre demande a bien été prise en compte");
      panel.classList.add("ovrclub-completed-page");
      const content=E("div",null,"ovrclub-completed-content");
      content.append(...panel.children);
      content.append(E("p","Vous recevrez une réponse de nos équipes dans les 24 heures.","ovrclub-response-delay"));
      content.append(E("p","Si nous avons besoin de précisions, un chargé de clientèle vous contactera."));
      const done=button("Retour à Mes devis",true);
      done.addEventListener("click",leave);
      const row=E("div",null,"ovrclub-finalization-actions");row.append(done);content.append(row);
      const mascot=E("img",null,"ovrclub-completed-mascot");
      mascot.src="/assets/quokka-ovr-costume.png";mascot.alt="";
      panel.replaceChildren(content,mascot);
      content.querySelector("h2").focus();
    }
    if(showShare&&invitationUrl)share(); else if(status?.finalized_at)completed(); else special();
  }
  window.OVRClubFinalization=Object.freeze({open});
})();
