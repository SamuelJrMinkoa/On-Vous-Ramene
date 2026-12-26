(() => {
  const labels = {
    myovr: ["Comptes myOVR", "Réservations", "Courses effectuées", "Réservations transmises ou en cours de traitement."],
    club: ["Entreprises OVR Club", "Demandes événementielles", "Demandes acceptées", "Demandes déposées, hors brouillons."],
    drivers: ["Comptes OVR Chauffeur", "Courses prises en charge", "Courses effectuées", "Courses effectivement acceptées par un chauffeur."]
  };
  const number = new Intl.NumberFormat("fr-FR");
  const create = (tag, css, text) => {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (text) node.textContent = text;
    return node;
  };
  function mount(pane, universe, client) {
    const label = labels[universe];
    if (!pane || !label) return () => {};
    const section = create("section","portal-card admin-overview");
    const title = create("h3","", "Tableau de bord");
    const header = create("div","admin-overview-header");
    const refresh = create("button","button button-secondary","Actualiser");
    refresh.type = "button";
    header.append(title,refresh);
    const notice = create("p","admin-overview-notice");
    notice.setAttribute("role","status");
    const content = create("div","");
    section.append(header,notice,content);
    pane.append(section);
    let pending = false;
    function block(heading, hint, data, fields) {
      const wrapper = create("div","admin-overview-group");
      wrapper.append(create("h4","",heading));
      if (hint) wrapper.append(create("p","",hint));
      const group = create("dl","admin-overview-grid");
      for (const [key,text] of fields) {
        if (!Object.hasOwn(data,key)) continue;
        const card = create("div","admin-overview-metric");
        const value = data[key];
        card.append(create("dt","",text),create("dd","",Number.isSafeInteger(value) && value>=0 ? number.format(value) : "—"));
        group.append(card);
      }
      wrapper.append(group);
      return wrapper;
    }
    async function load() {
      if (pending) return;
      pending = true;
      refresh.disabled = true;
      notice.textContent = "Chargement du tableau de bord…";
      try {
        const {data,error} = await client.rpc("ovr_admin_universe_overview",{p_universe:universe});
        if (error || !data?.accounts || !data.activity || !data.followups) throw new Error();
        content.replaceChildren(
          block(label[0],"",data.accounts,[["total","Total"],["active","Actifs"],["suspended","Suspendus"],["pending","À valider"]]),
          block(label[1],label[3],data.activity,[["total","Total"],["ongoing","En cours"],["completed",label[2]],["closed_other","Refusées ou annulées"]]),
          block("Demandes d’informations","Justificatifs et confirmations demandés depuis OVR Admin.",data.followups,[["total","Envoyées"],["ongoing","En attente de réponse"],["submitted","Réponses reçues"],["cancelled","Annulées"]])
        );
        notice.textContent = "";
      } catch {
        content.replaceChildren();
        notice.textContent = "Les chiffres du tableau de bord sont indisponibles. Réessayez.";
      } finally {
        pending = false;
        refresh.disabled = false;
      }
    }
    refresh.addEventListener("click",load);
    return load;
  }
  window.ovrAdminOverview = {mount};
})();
