(() => {
  'use strict';
  function createDialog(title, caption, admin = false) {
    const dialog = document.createElement('dialog');
    dialog.className='ovrclub-delete-dialog';
    dialog.setAttribute('aria-labelledby','ovrclub-delete-title');
    dialog.innerHTML='<form class="ovrclub-delete-form"><h2 id="ovrclub-delete-title"></h2><p data-delete-description></p>'+
      (admin?'<label>Motif interne<textarea name="reason" minlength="3" maxlength="500" rows="2" required></textarea></label>':
      '<label>Motif<select name="reason" required><option value="">Sélectionner</option><option value="not_using">Je n’utilise plus le service</option><option value="price">Tarifs</option><option value="technical">Problème technique</option><option value="unsatisfied">Insatisfaction</option><option value="privacy">Confidentialité</option><option value="other">Autre raison</option><option value="no_answer">Je préfère ne pas répondre</option></select></label><button data-delete-send-code type="button">Envoyer un code de vérification</button><label>Code reçu par e-mail<input name="code" maxlength="8" pattern="[0-9]{8}" inputmode="numeric" autocomplete="one-time-code" required></label>')+
      '<label>Saisissez SUPPRIMER pour confirmer<input name="confirmation" pattern="SUPPRIMER" maxlength="9" autocomplete="off" required></label><p role="status" class="ovrclub-delete-feedback"></p>'+
      '<div class="ovrclub-delete-actions"><button type="button" data-delete-cancel>Annuler</button><button type="submit">Supprimer définitivement</button></div></form>';
    dialog.querySelector('h2').textContent=title;
    dialog.querySelector('[data-delete-description]').textContent=caption;
    const form=dialog.querySelector('form'), status=form.querySelector('[role=status]');
    function feedback(message,failed=false){status.textContent=message;status.classList.toggle('is-error',failed);}
    function busy(state){form.setAttribute('aria-busy',String(state));for(const el of form.elements)el.disabled=state;}
    dialog.addEventListener('cancel',e=>{if(form.getAttribute('aria-busy')==='true')e.preventDefault();});
    form.querySelector('[data-delete-cancel]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);dialog.showModal();
    return {dialog,form,feedback,busy};
  }
  async function invoke(client,body){
    const {data,error}=await client.functions.invoke('ovrclub-close-account',{body});
    if(error){
      let message;
      try {message=(await error.context?.json())?.error;} catch{}
      throw new Error(message || 'L’action n’a pas été confirmée. Réessayez.');
    }
    return data;
  }

  const selfButton=document.querySelector('[data-club-self-delete]');
  if(selfButton) {
    let context=null;
    selfButton.addEventListener('click',()=>{
      if(!context)return;
      const {client}=context;
      const {dialog,form,feedback,busy}=createDialog('Supprimer mon compte OVR Club ?',
        'Un code sera envoyé à votre adresse e-mail. Votre accès OVR Club sera supprimé, sans annuler les réservations existantes.');
      let challenge=null;
      form.querySelector('[data-delete-send-code]').addEventListener('click',async()=>{
        busy(true);feedback('Envoi du code…');
        try {
          const data=await invoke(client,{action:'request_code'});
          if(!data?.challenge)throw new Error('L’envoi du code n’a pas été confirmé.');
          challenge=data.challenge;busy(false);feedback('Code envoyé à votre adresse e-mail.');form.elements.code.focus();
        } catch(error){busy(false);feedback(error.message,true);}
      });
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        if(form.getAttribute('aria-busy')==='true')return;
        if(!challenge){feedback('Demandez d’abord votre code de vérification.',true);return;}
        const data=Object.fromEntries(new FormData(form));
        busy(true);feedback('Suppression du compte…');
        try {
          const result=await invoke(client,{...data,action:'delete',challenge});
          if(result?.deleted!==true)throw new Error('La suppression n’a pas été confirmée.');
          dialog.close();
          if(context?.onDeleted)context.onDeleted();
          else location.reload();
        } catch(error){busy(false);feedback(error.message,true);}
      });
    });
    window.OVRClubDelete=Object.freeze({hydrate(payload){
      context=payload?.client && payload?.business?.owner_id===payload?.user?.id ? payload : null;
      selfButton.disabled=!context;
    }});
  }

  let adminGeneration=0;
  window.OVRClubDeleteAdmin=Object.freeze({async render({client,businesses,reload}){
    const generation=++adminGeneration;
    const {data,error}=await client.rpc('ovrclub_admin_deleted_businesses');
    if(error || !Array.isArray(data) || generation!==adminGeneration)return;
    const deleted=new Set(data);
    for(const row of document.querySelectorAll('#business-list tr[data-admin-business]')){
      const business=businesses.find(b=>b.id===row.dataset.adminBusiness);
      if(!business)continue;
      if(deleted.has(business.id)) {
        const badge=row.cells[3]?.querySelector('.status-badge');
        if(badge){badge.textContent='Supprimé';badge.className='status-badge status-suspended';}
        row.querySelectorAll('[data-business-id],[data-business-reason-wrap],[data-confirm-business],[data-admin-club-delete]').forEach(el=>el.remove());
        continue;
      }
      if(row.querySelector("[data-admin-club-delete]"))continue;
      const button=document.createElement('button');
      button.type='button';button.className='ovrclub-delete-open';button.dataset.adminClubDelete='';button.textContent='Supprimer le compte OVR Club';
      row.cells[4]?.append(button);
      button.addEventListener('click',()=>{
        const {dialog,form,feedback,busy}=createDialog('Supprimer le compte OVR Club ?',
          business.name+' : cette action retire l’accès de l’entreprise sans annuler ses réservations existantes.',true);
        form.addEventListener('submit',async event=>{
          event.preventDefault();
          if(form.getAttribute('aria-busy')==='true')return;
          const fields=Object.fromEntries(new FormData(form));
          busy(true);feedback('Suppression du compte…');
          const {data: result,error:failure}=await client.rpc('ovrclub_admin_delete_account',{p_business:business.id,p_confirmation:fields.confirmation,p_reason:fields.reason}).catch(()=>({error:true,data:null}));
          if(failure||!['deleted','closed'].includes(result)){
            busy(false);feedback('La suppression n’a pas été confirmée. Vérifiez le motif et vos droits.',true);return;
          }
          feedback('Compte OVR Club supprimé.');
          await reload().catch(()=>{});
          dialog.close();
        });
      });
    }
  }});
})();
