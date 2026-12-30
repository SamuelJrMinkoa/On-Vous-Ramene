(() => {
  const format = new Intl.NumberFormat("fr-FR");
  const node = (tag, cls, value) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value !== undefined) el.textContent = value;
    return el;
  };
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const topicLabels = {
    booking:"Réservation", price:"Tarifs", "booking-status":"Suivi de réservation", payment:"Paiement",
    cancellation:"Annulation", "booking-delay":"Délai de réservation", service:"Fonctionnement du service",
    zone:"Zone desservie", invoice:"Facture", preferences:"Préférences", profile:"Profil myOVR",
    notifications:"Notifications", enterprise:"Professionnels", assistance:"Assistance",
    "driver-profile":"Profil chauffeur", "driver-change":"Changement de chauffeur",
    "driver-late":"Retard du chauffeur", "driver-recovery":"Retour du chauffeur", insurance:"Assurance",
    "pickup-location":"Lieu de prise en charge", "identity-check":"Vérification d’identité",
    "no-driver":"Disponibilité du chauffeur", "vehicle-incident":"Incident véhicule",
    "different-passenger":"Passager différent", keys:"Clés du véhicule",
    "borrowed-vehicle":"Véhicule emprunté", "extra-stop":"Arrêt supplémentaire",
    "extra-passengers":"Passagers supplémentaires", "parking-access":"Accès au stationnement",
    "vehicle-breakdown":"Panne du véhicule", "whatsapp-operator":"Assistance WhatsApp",
    "ovr-contact":"Contact OVR", events:"Événements", greeting:"Salutation", thanks:"Remerciement",
    "signin-required":"Connexion requise", "whatsapp-purpose":"Fonctionnement de WhatsApp",
    "safety-protocol":"Protocole de sécurité", "local-partnerships":"Partenariats locaux", "pickup-rendezvous":"Rendez-vous chauffeur", "business-partnership":"Collaboration professionnelle",
    unknown:"Non classée"
  };
  const safeRows = (rows, includeAnswered) => Array.isArray(rows) && rows.every(item =>
    typeof item.question === "string" && item.question.length > 0 && item.question.length <= 180 &&
    typeof item.topic === "string" && item.topic.length <= 100 && integer(item.count) && item.count > 0 &&
    (!includeAnswered || integer(item.answered) && item.answered <= item.count));
  function mount(pane, workspace, client) {
    if (!pane || !workspace || !client) return () => {};
    const section = node("section","portal-card admin-chat-verbatims");
    const header = node("header","chat-verbatims-header");
    const title = node("div","");
    title.append(node("p","chat-verbatims-kicker","ÉCOUTE CLIENT · QUOKKA OVR"),
      node("h3","","Verbatims du chat"),
      node("p","chat-verbatims-intro","Retrouvez les questions posées au quokka sur le site public et dans myOVR. Identifiez les besoins fréquents et les réponses à améliorer."));
    const controls = node("div","chat-verbatims-controls");
    const label = node("label","","Période");
    const select = node("select");
    for (const days of [7,30,90,180,366]) {
      const option = node("option","",days===366?"1 an (366 jours)":days+" derniers jours");
      option.value = String(days);
      select.append(option);
    }
    select.value = "30";
    label.append(select);
    const refresh = node("button","chat-verbatims-refresh","Actualiser"); refresh.type = "button";
    controls.append(label,refresh);
    header.append(title,controls);
    const notice = node("p","chat-verbatims-status"); notice.setAttribute("role","status"); notice.setAttribute("aria-live","polite");
    const content = node("div","chat-verbatims-content");
    const privacy = node("p","chat-verbatims-privacy","Questions reformulées ou anonymisées et regroupées par fréquence, sans coordonnées ni identité des visiteurs. Conservation des statistiques anonymes : 366 jours (au moins un an).");
    section.append(header,notice,content,privacy); pane.append(section);
    let version = 0;
    let active = !workspace.hidden && !pane.hidden;
    function clear() { ++version; content.replaceChildren(); notice.textContent = ""; refresh.disabled = false; }
    function metrics(data) {
      const block = node("dl","chat-verbatims-metrics");
      for (const [label,key,kind] of [["Questions recensées","total",""],["Avec réponse","answered","is-answered"],["Sans réponse","unanswered","is-unanswered"]]) {
        const metric = node("div","chat-verbatims-metric "+kind);
        metric.append(node("dt","",label),node("dd","",format.format(data[key]))); block.append(metric);
      }
      return block;
    }
    function list(heading, hint, rows, unanswered) {
      const group = node("section","chat-verbatims-group"+(unanswered?" is-unanswered":""));
      group.append(node("h4","",heading),node("p","chat-verbatims-hint",hint));
      if (!rows.length) {
        group.append(node("p","chat-verbatims-empty",unanswered?"Aucune question sans réponse recensée sur cette période.":"Aucune question recensée sur cette période."));
        return group;
      }
      const items = node("ol","chat-verbatims-list");
      for (const item of [...rows].sort((a,b)=>b.count-a.count || a.question.localeCompare(b.question,"fr"))) {
        const entry=node("li","chat-verbatims-entry");
        const phrase=node("div","chat-verbatims-phrase");
        // Canonical labels only: unexpected topics are not printed as raw values.
        const topic = Object.hasOwn(topicLabels,item.topic) ? topicLabels[item.topic] : "Autre question";
        phrase.append(node("span","chat-verbatims-topic",topic),node("p","",item.question));
        if (!unanswered) phrase.append(node("small","",format.format(item.answered)+" avec réponse"));
        const count=node("div","chat-verbatims-count");
        count.append(node("strong","",format.format(item.count)),node("span","",item.count===1?"occurrence":"occurrences"));
        entry.append(phrase,count); items.append(entry);
      }
      group.append(items);return group;
    }
    async function load() {
      if (workspace.hidden || pane.hidden) return;
      const request=++version;
      const days=Number(select.value);
      content.replaceChildren(); refresh.disabled=true;
      notice.textContent="Chargement des questions du chat…";
      try {
        const {data,error}=await client.rpc("ovr_admin_chat_verbatims",{p_days:days,p_limit:30});
        if (request!==version || workspace.hidden || pane.hidden) return;
        if(error || !data || data.days!==days || !integer(data.total) || !integer(data.answered) || !integer(data.unanswered) ||
          data.answered+data.unanswered!==data.total || !safeRows(data.frequent,true) || !safeRows(data.unanswered_questions,false)) throw new Error();
        const lists=node("div","chat-verbatims-groups");
        lists.append(list("Questions fréquentes","Les formulations les plus récurrentes, classées par nombre d’occurrences.",data.frequent,false),
          list("Questions sans réponse","Les questions pour lesquelles le quokka n’a pas fourni de réponse, à traiter en priorité.",data.unanswered_questions,true));
        content.append(metrics(data),lists); notice.textContent="";
      } catch {
        if(request===version && !workspace.hidden && !pane.hidden) {
          content.replaceChildren(); notice.textContent="Impossible de charger les verbatims. Veuillez réessayer.";
        }
      } finally { if(request===version) refresh.disabled=false; }
    }
    refresh.addEventListener("click",load); select.addEventListener("change",load);
    client.auth.onAuthStateChange(event=>{ if(event==="SIGNED_OUT") clear(); });
    // Clear protected analytics whenever the gated workspace or tab is hidden.
    const visibility=new MutationObserver(()=>{
      const now=!workspace.hidden && !pane.hidden;
      if(!now) clear();
      else if(!active && notice.textContent==="" && !content.childElementCount) void load();
      active=now;
    });
    visibility.observe(workspace,{attributes:true,attributeFilter:["hidden"]});
    visibility.observe(pane,{attributes:true,attributeFilter:["hidden"]});
    return load;
  }
  window.ovrAdminChatVerbatims={mount};
})();
