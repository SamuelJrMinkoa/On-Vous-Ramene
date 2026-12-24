(() => {
  const panel=document.querySelector('[data-club-panel="rates"]');
  if(!panel)return;
  const $=selector=>panel.querySelector(selector);
  const gridStatus=$('[data-club-rates-status]'), quoteStatus=$('[data-club-rate-quote-status]');
  const quoteList=$('[data-club-rate-quotes]'), groups=$('[data-club-rate-groups]');
  const tags={
    awaiting_ovr_review:'En attente d’étude',estimate_available:'Estimation disponible',issued:'Devis établi',
    accepted:'Devis accepté',declined:'Devis refusé',expired:'Devis expiré',superseded:'Devis remplacé',
  };
  const make=(tag,value)=>{const element=document.createElement(tag);element.textContent=value;return element;};
  const money=n=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(n/100)+' HT';
  const date=d=>{const [y,m,day]=(String(d||'').match(/^\d{4}-\d{2}-\d{2}/)?.[0]||'').split('-');return day?day+'/'+m+'/'+y:'';};
  function todayParis(){
    const parts=Object.fromEntries(new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(({type,value})=>[type,value]));
    return parts.year+'-'+parts.month+'-'+parts.day;
  }
  let ctx=null, stamp=0, inflight=false;
  async function renderGrid(client,current){
    try{
      const latest=await client.from('ovrclub_tariff_versions').select('id,version_number,effective_from')
        .lte('effective_from',todayParis()).order('effective_from',{ascending:false})
        .order('version_number',{ascending:false}).limit(1).maybeSingle();
      if(latest.error)throw new Error();
      if(current!==stamp)return;
      if(!latest.data?.id){gridStatus.textContent='Aucune grille applicable n’est disponible pour le moment.';return;}
      const rows=await client.from('ovrclub_tariff_items').select('category,label,min_value,max_value,amount_ht_cents')
        .eq('version_id',latest.data.id).order('min_value',{ascending:true}).order('max_value',{ascending:true});
      if(rows.error||!Array.isArray(rows.data))throw new Error();
      if(current!==stamp)return;
      let total=0;
      for(const [category,name] of [['staff_package','staff'],['ride_duration','rides']]){
        const list=$('[data-club-rate-'+name+']');
        const entries=rows.data.filter(row=>row.category===category&&typeof row.label==='string'&&row.label.trim()&&Number.isSafeInteger(row.amount_ht_cents)&&row.amount_ht_cents>=0);
        list.replaceChildren(...entries.map(row=>{const line=document.createElement('div');line.append(make('dt',row.label),make('dd',money(row.amount_ht_cents)));return line;}));
        $('[data-club-rate-'+name+'-wrap]').hidden=!entries.length;
        total+=entries.length;
      }
      groups.hidden=!total;
      gridStatus.textContent=total?(date(latest.data.effective_from)?'Grille applicable depuis le '+date(latest.data.effective_from)+'.':'Grille applicable.'):'Cette grille ne contient aucun tarif à afficher.';
    }catch{if(current===stamp)gridStatus.textContent='La grille n’a pas pu être chargée. Rouvrez cet écran pour réessayer.';}
  }
  async function renderQuotes(client,businessId,current){
    try{
      const result=await client.from('professional_quotes').select('business_id,quote_number,quote_kind,status,subtotal_ht_cents,created_at')
        .eq('business_id',businessId).order('created_at',{ascending:false}).limit(20);
      if(result.error||!Array.isArray(result.data))throw new Error();
      if(current!==stamp)return;
      const records=result.data.filter(row=>row.business_id===businessId&&typeof row.quote_number==='string'&&row.quote_number);
      quoteStatus.textContent=records.length?'':'Aucun devis disponible pour votre entreprise.';
      quoteList.replaceChildren(...records.map(row=>{
        const item=document.createElement('li');
        const left=document.createElement('div');
        left.append(make('strong',row.quote_number),make('div',[date(row.created_at),tags[row.status]||'Statut non renseigné'].filter(Boolean).join(' · ')));
        const amount=row.quote_kind==='custom_quote_required'?'Sur devis':Number.isSafeInteger(row.subtotal_ht_cents)&&row.subtotal_ht_cents>=0?money(row.subtotal_ht_cents):'Montant non renseigné';
        item.append(left,make('span',amount));return item;
      }));
    }catch{if(current===stamp)quoteStatus.textContent='Les devis n’ont pas pu être chargés. Rouvrez cet écran pour réessayer.';}
  }
  function open(){
    if(!ctx||panel.hidden||inflight)return;
    const {client,user,business}=ctx, current=++stamp;
    groups.hidden=true;quoteList.replaceChildren();
    if(!business?.id||business.owner_id!==user.id){
      quoteStatus.textContent='Renseignez votre entreprise pour consulter ses devis.';
      gridStatus.textContent='La grille est réservée aux comptes OVR Club validés.';return;
    }
    const jobs=[];
    quoteStatus.textContent='Chargement des devis…';
    jobs.push(renderQuotes(client,business.id,current));
    if(business.status==='approved'){
      gridStatus.textContent='Chargement de la grille…';jobs.push(renderGrid(client,current));
    }else gridStatus.textContent='La grille est réservée aux comptes OVR Club validés.';
    inflight=true;
    Promise.all(jobs).finally(()=>{if(current===stamp)inflight=false;});
  }
  window.OVRClubRates=Object.freeze({
    hydrate(next){
      const changed=ctx?.user?.id!==next.user.id||ctx?.business?.id!==next.business?.id||ctx?.business?.status!==next.business?.status;
      ctx=next;
      if(changed){++stamp;inflight=false;groups.hidden=true;quoteList.replaceChildren();open();}
    },
    open,
  });
})();
