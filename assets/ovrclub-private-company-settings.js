(() => {
  const panel=document.querySelector('[data-club-panel="business"]');
  if(!panel)return;
  const forms=[...panel.querySelectorAll('[data-club-private-company-form]')];
  if(!forms.length)return;
  let context=null, version=0, loaded=false, loading=null;
  const saved=new WeakMap(), changed=new WeakSet();
  const inputs=form=>[...form.querySelectorAll('input[name],textarea[name]')];
  const note=(form,text)=>{form.querySelector('[role=status]').textContent=text;};
  const paint=(form,data)=>{saved.set(form,data||{});if(!changed.has(form))for(const f of inputs(form))f.value=data?.[f.name]??'';};
  const enable=(form,value)=>{form.querySelector('fieldset').disabled=!value;};
  function unopened(){return forms.every(form=>form.closest('[role=tabpanel]').hidden);}
  const questionnaireLabels={
    monthly_events:'Fréquence des événements',event_types:'Types d’événements',services:'Prestations recherchées',
    event_attendance:'Taille habituelle des événements',usage_frequency:'Fréquence d’utilisation souhaitée',
    current_provider:'Prestataire actuel',use_cases:'Besoins et usages',monthly_budget:'Budget mensuel indiqué',
    start_timing:'Date de démarrage envisagée',advisor_contact:'Accompagnement souhaité',special_needs:'Besoins particuliers',
    sector:'Secteur',workforce:'Effectif',service_areas:'Zones souhaitées',
  };
  function showQuestionnaire(values={}){
    const wrapper=panel.querySelector('[data-company-questionnaire]');
    const list=wrapper.querySelector('[data-company-questionnaire-list]');
    list.replaceChildren();
    for(const [key,label] of Object.entries(questionnaireLabels)){
      for(const field of key in values?[key,key+'_details']:[key+'_details']){
        const raw=values[field];
        const str=Array.isArray(raw)?raw.filter(value=>typeof value==='string'&&value.trim()).join(' · '):typeof raw==='string'?raw.trim():'';
        if(!str)continue;
        const row=document.createElement('div'), term=document.createElement('dt'), answer=document.createElement('dd');
        term.textContent=field===key?label:label+' : précisions';answer.textContent=str;row.append(term,answer);list.append(row);
      }
    }
    wrapper.hidden=!list.childElementCount;
  }
  function open(){
    if(!context?.business?.id||loaded||loading||panel.hidden||unopened())return;
    const generation=version;
    forms.forEach(form=>note(form,'Chargement des informations enregistrées…'));
    loading=(async()=>{
      try{
        const {data,error}=await context.client.rpc('ovrclub_get_private_company_settings');
        if(generation!==version)return;
        if(error||!data?.activity||!data?.tax)throw new Error();
        forms.forEach(form=>{paint(form,data[form.dataset.clubPrivateCompanyForm]);enable(form,true);note(form,'');});
        panel.querySelector('[data-activity-prefilled]').hidden=!data.activity_prefilled;
        showQuestionnaire(data.questionnaire||{});
        loaded=true;
      }catch{if(generation===version) forms.forEach(form=>note(form,'Informations indisponibles. Fermez puis rouvrez cet onglet pour réessayer.'));}
      finally{if(generation===version)loading=null;}
    })();
  }
  forms.forEach(form=>{
    form.addEventListener('input',()=>changed.add(form));
    form.querySelector('[data-reset-private-company]').addEventListener('click',()=>{
      changed.delete(form);paint(form,saved.get(form));note(form,'Modifications annulées.');
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(!context||form.querySelector('fieldset').disabled||!loaded||!form.reportValidity())return;
      const generation=version;
      const section=form.dataset.clubPrivateCompanyForm;
      const fields=Object.fromEntries(inputs(form).map(input=>[input.name,input.value.trim()]));
      enable(form,false);note(form,'Enregistrement…');
      try{
        const {data,error}=await context.client.rpc('ovrclub_save_private_company_settings',{p_section:section,p_data:fields});
        if(generation!==version)return;
        if(error||!data||typeof data!=='object')throw new Error();
        changed.delete(form);paint(form,data);note(form,'Informations enregistrées.');
        if(section==='activity')panel.querySelector('[data-activity-prefilled]').hidden=true;
      }catch{if(generation===version)note(form,'Enregistrement non confirmé. Vérifiez les informations et réessayez.');}
      finally{if(generation===version)enable(form,true);}
    });
  });
  window.OVRClubPrivateCompany=Object.freeze({
    hydrate(next){
      const different=context?.user?.id!==next.user.id||context?.business?.id!==next.business?.id;
      context=next;
      if(different){
        ++version;loaded=false;loading=null;
        panel.querySelector('[data-activity-prefilled]').hidden=true;
        showQuestionnaire();
        forms.forEach(form=>{
          changed.delete(form);paint(form,{});enable(form,false);
          note(form,next.business?.id?'':'Renseignez d’abord l’identité de votre entreprise.');
        });
      }
      open();
    },
    open,
  });
})();
