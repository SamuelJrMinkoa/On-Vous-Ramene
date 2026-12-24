(function () {
  const panel = document.getElementById("club-finalization-panel");
  const list = document.getElementById("club-quotes-list");
  if (!panel || !list) return;
  const E = (tag,text,cls) => {const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const button = (text,main=false) => {const b=E("button",text,"button "+(!main&&/^Retour(?: |$)/.test(text)?"ovrclub-wizard-back":main?"button-gold":"button-secondary"));b.type="button";return b;};
  const label = { customer_drive:"Raccompagnement des clients ou collaborateurs dans leur propre voiture", employee_drive:"Raccompagnement des collaborateurs dans leur propre voiture", vehicle_move:"Déplacement de véhicules sans passager", shuttle:"Navettes d’entreprise", key_vestiaire:"Service de voiturier sur place avec vestiaire de clés", van:"Transport en van", valet_staff:"Mise à disposition de voituriers",custom:"Prestation personnalisée" };
  const displayDate = value => String(value||"").replace(/^(\d{4})-(\d{2})-(\d{2}).*/, "$3/$2/$1");
  const cash = n => new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"}).format(n/100);
  function open({client,quote,request={},business={},status}) {
    if (!quote?.id || !client) return;
    let notes="";
    let busy=false;
    list.hidden=true;
    panel.hidden=false;
    function frame(title,description){
      panel.replaceChildren();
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
    function leave(){panel.replaceChildren();panel.hidden=true;list.hidden=false;}
    function special(){
      frame("Avez-vous des demandes particulières ?","Ce champ est facultatif.");
      const box=E("textarea");
      box.id="club-special-requests";box.rows=4;box.maxLength=1500;box.value=notes;
      const title=E("label","Précisez votre demande");
      title.htmlFor=box.id;panel.append(title,box);
      const back=button("Retour au lien");back.addEventListener("click",leave);
      const skip=button("Non, passer au récapitulatif");
      const next=button("Voir le récapitulatif",true);
      skip.addEventListener("click",()=>{notes="";review();});
      next.addEventListener("click",()=>{notes=box.value.trim();review();});
      controls(back,skip,next);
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
        }catch{feedback.textContent="Votre demande n’a pas pu être confirmée. Réessayez sans ressaisir vos informations.";}
        finally{busy=false;back.disabled=submit.disabled=false;}
      });
    }
    function completed(){
      frame("Votre demande a bien été prise en compte");
      panel.append(E("p","Vous recevrez une réponse d’On Vous Ramène dans les 48 heures.","ovrclub-response-delay"));
      panel.append(E("p","Si nous avons besoin de précisions, notre équipe vous recontactera."));
      const done=button("Retour à Mes devis",true);
      done.addEventListener("click",leave);
      controls(done);
    }
    if(status?.finalized_at) completed(); else special();
  }
  window.OVRClubFinalization=Object.freeze({open});
})();
