(() => {
  "use strict";
  const by=id=>document.getElementById(id);
  const form=by("driver-photo-replacement-form"), status=by("driver-photo-replacement-status");
  const reason=by("driver-photo-replacement-reason"),reasonText=by("driver-photo-replacement-reason-text");
  const file=by("driver-photo-file"), camera=by("driver-photo-camera"), choose=by("driver-photo-choose"), take=by("driver-photo-take");
  const preview=by("driver-photo-replacement-preview"), reconnect=by("driver-photo-reconnect");
  const submit=form.querySelector('button[type="submit"]');
  const cfg=window.OVR_SUPABASE_CONFIG;
  if(!cfg?.url||!cfg?.anonKey||!window.supabase){status.textContent="Le service est temporairement indisponible.";return;}
  const client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{
    storageKey:"ovr-driver-"+new URL(cfg.url).hostname+"-auth",detectSessionInUrl:false
  }});
  let identity=null, photo=null, previewURL=null, pictureVersion=0, busy=false, stopped=false;
  const here="/tableau-de-bord-chauffeur", login="/espace-chauffeur";
  function showPreview(blob){
    if(previewURL)URL.revokeObjectURL(previewURL);
    previewURL=blob?URL.createObjectURL(blob):null;
    if(previewURL)preview.src=previewURL;else preview.removeAttribute("src");
    preview.hidden=!previewURL;
  }
  function stop(){
    stopped=true;identity=null;photo=null;++pictureVersion;showPreview(null);form.hidden=true;reason.hidden=true;reasonText.textContent="";
  }
  function needsLogin(){stop();reconnect.hidden=false;location.replace(login);}
  function isRejected(profile){return profile?.state==="pending"&&profile.photo_status==="rejected";}
  async function ownPictureState(){
    const result=await client.auth.getUser();
    if(result.error?.status===401||result.error?.name==="AuthSessionMissingError"||result.error?.code==="session_not_found"||(!result.error&&!result.data?.user))return {login:true};
    if(result.error)throw new Error("La session n’a pas pu être vérifiée. Réessayez.");
    const user=result.data.user;
    const profile=await client.rpc("ovr_driver_profile_self");
    if(profile.error?.code==="42501"||["secret_required","secret_setup"].includes(profile.data?.state))return {login:true};
    if(profile.error)throw new Error("Le dossier n’a pas pu être vérifié. Réessayez.");
    return {user,profile:profile.data};
  }
  function prepare(input){
    return new Promise((resolve,reject)=>{
      if(!input||!["image/jpeg","image/png","image/webp"].includes(input.type)||input.size>12000000){
        reject(new Error("Choisissez une image JPG, PNG ou WebP de moins de 12 Mo."));return;
      }
      const img=new Image(),source=URL.createObjectURL(input);
      img.onerror=()=>{URL.revokeObjectURL(source);reject(new Error("Cette image ne peut pas être ouverte."));};
      img.onload=()=>{
        URL.revokeObjectURL(source);
        try{
          const width=img.naturalWidth,height=img.naturalHeight;
          if(Math.min(width,height)<400)throw new Error("Choisissez une photo d’au moins 400 × 400 pixels.");
          if(Math.max(width,height)>10000)throw new Error("Cette image est trop grande.");
          const scale=Math.min(1,1000/Math.max(width,height)),c=document.createElement("canvas");
          c.width=Math.round(width*scale);c.height=Math.round(height*scale);
          const cx=c.getContext("2d");cx.fillStyle="#fff";cx.fillRect(0,0,c.width,c.height);cx.drawImage(img,0,0,c.width,c.height);
          c.toBlob(blob=>blob&&blob.size<=2097152?resolve(blob):reject(new Error("Cette image ne peut pas être préparée.")),"image/jpeg",.88);
        }catch(error){reject(error);}
      };
      img.src=source;
    });
  }
  async function chooseFile(input){
    const selected=input.files?.[0];
    input.value="";
    if(!selected||busy||stopped||!identity)return;
    const generation=++pictureVersion;
    photo=null;showPreview(null);submit.disabled=true;status.textContent="Préparation de la photo…";
    try{
      if(selected.size>12000000)throw Error("Choisissez une image de moins de 12 Mo.");
      const cropped=await window.OVRPortraitCrop.open(selected,{theme:"driver",min:400,max:10000});
      if(!cropped){status.textContent="Sélection annulée.";return;}
      const result=await prepare(cropped);
      if(stopped||generation!==pictureVersion)return;
      photo=result;showPreview(photo);submit.disabled=false;
      status.textContent="Photo prête à envoyer. OVR vérifiera votre portrait après réception.";
    }catch(error){if(!stopped&&generation===pictureVersion)status.textContent=error.message||"Choisissez une autre photo.";}
  }
  choose.onclick=()=>file.click();take.onclick=()=>camera.click();
  file.onchange=()=>void chooseFile(file);camera.onchange=()=>void chooseFile(camera);
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(busy||stopped||!photo||!identity)return;
    busy=true;choose.disabled=take.disabled=submit.disabled=true;status.textContent="Envoi de votre photo…";
    try{
      const current=await ownPictureState();
      if(stopped)return;
      if(current.login||current.user?.id!==identity){needsLogin();return;}
      if(!isRejected(current.profile)){stop();status.textContent="Ce dossier n’attend plus de photo de remplacement. Consultez votre tableau de bord.";return;}
      const upload=await client.storage.from("ovr-driver-portraits")
        .upload(identity+"/portrait.jpg",photo,{upsert:true,contentType:"image/jpeg",cacheControl:"60"});
      if(stopped)return;
      if(upload.error){status.textContent="La photo n’a pas pu être déposée. Réessayez.";return;}
      const result=await client.rpc("ovr_driver_submit_onboarding",{});
      if(stopped)return;
      if(result.error||result.data!==true){status.textContent="La transmission à OVR n’a pas été confirmée. Votre aperçu est conservé. Réessayez.";return;}
      stop();
      location.replace(here+"?photo=transmise");
    }catch(error){if(!stopped)status.textContent="La transmission n’a pas été confirmée. Réessayez.";}
    finally{busy=false;if(!stopped){choose.disabled=take.disabled=false;submit.disabled=!photo;}}
  });
  client.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT")needsLogin();});
  window.addEventListener("pagehide",()=>showPreview(null),{once:true});
  (async()=>{
    try{
      const current=await ownPictureState();
      if(stopped)return;
      if(current.login){needsLogin();return;}
      if(!isRejected(current.profile)){status.textContent="Ce dossier n’attend pas de photo de remplacement. Consultez votre tableau de bord.";return;}
      identity=current.user.id;
      const explanation=typeof current.profile.photo_reason==="string"?current.profile.photo_reason.trim():"";
      if(explanation){reasonText.textContent=explanation;reason.hidden=false;}
      form.hidden=false;status.textContent="";
    }catch(error){if(!stopped)status.textContent=error.message||"Votre dossier n’a pas pu être vérifié.";}
  })();
})();
