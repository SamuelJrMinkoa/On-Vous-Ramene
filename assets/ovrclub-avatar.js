(()=>{
 const form=document.getElementById("club-avatar-form");
 if(!form)return;
 const input=form.elements.avatar, submit=form.querySelector("[type=submit]");
 const photo=form.querySelector("img"),feedback=form.querySelector("[role=status]"),fallback=form.querySelector("[data-club-avatar-placeholder]");
 const mime=new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"]]);
 let context=null, inFlight=false, viewVersion=0, selectedCrop=null, cropVersion=0;
 const note=(message,error=false)=>{feedback.textContent=message;feedback.classList.toggle("is-error",error);};
 function preview(url){
  photo.hidden=true;photo.removeAttribute("src");fallback.hidden=false;
  if(url){
   photo.onload=()=>{photo.hidden=false;fallback.hidden=true;};
   photo.onerror=()=>{photo.hidden=true;fallback.hidden=false;};
   photo.src=url;
  }
 }
 function hydrate({client,user,profile,avatarUrl,refresh}){
  if(!user?.id||profile?.id!==user.id||profile.account_status!=="active"){
   context=null;++viewVersion;preview(null);input.disabled=true;submit.disabled=true;return;
  }
  const changed=context?.id!==user.id||context?.oldPath!==(profile.avatar_path||null);
  if(context?.id!==user.id){++viewVersion;selectedCrop=null;++cropVersion;form.reset();note("");}
  context={client,id:user.id,oldPath:profile.avatar_path||null,refresh};
  if(changed||!photo.getAttribute("src"))preview(avatarUrl);
  input.disabled=inFlight;
  submit.disabled=inFlight||!selectedCrop;
 }
 input.addEventListener("change",async()=>{
  note("");selectedCrop=null;submit.disabled=true;
  const file=input.files?.[0],version=++cropVersion,id=context?.id;if(!file||!id||inFlight)return;
  if(!mime.has(file.type)||file.size<1||file.size>3*1024*1024){note("Choisissez une image JPG, PNG ou WebP de 3 Mo maximum.",true);input.value="";return;}
  try{const crop=await window.OVRPortraitCrop.open(file,{theme:"club"});if(version!==cropVersion||context?.id!==id)return;if(crop){selectedCrop=crop;note("Cadrage prêt. Enregistrez votre photo.");}else input.value="";}
  catch(error){note(error.message||"Impossible de recadrer cette photo.",true);input.value="";}
  finally{if(version===cropVersion)submit.disabled=inFlight||!context||!selectedCrop;}
 });
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=selectedCrop, snapshot=context, version=viewVersion;
  if(!file||!snapshot||inFlight)return;
  if(!mime.has(file.type)||file.size<1||file.size>3*1024*1024){
   note("Choisissez une image JPG, PNG ou WebP de 3 Mo maximum.",true);return;
  }
  const {client,id,oldPath,refresh}=snapshot;
  inFlight=true;input.disabled=submit.disabled=true;note("Enregistrement de la photo…");
  try{
   const image=await createImageBitmap(file);
   const usable=image.width>0&&image.height>0;image.close();
   if(!usable)throw Error("bad_image");
   const newPath=id+"/"+crypto.randomUUID()+"."+mime.get(file.type);
   const bucket=client.storage.from("my-ovr-avatars");
   const {error:uploadError}=await bucket.upload(newPath,file,{contentType:file.type,upsert:false});
   if(uploadError)throw Error("upload_failed");
   let change=client.from("profiles").update({avatar_path:newPath}).eq("id",id);
   change=oldPath===null?change.is("avatar_path",null):change.eq("avatar_path",oldPath);
   const {data,error}=await change.select("avatar_path").maybeSingle();
   if(error)throw Error("save_unconfirmed");
   if(data?.avatar_path!==newPath){
    try{await bucket.remove([newPath]);}catch{}
    throw Error("not_saved");
   }
   if(version===viewVersion&&context?.id===id){
    const signed=await bucket.createSignedUrl(newPath,3600).catch(()=>null);
    if(version===viewVersion&&context?.id===id){
     preview(signed?.data?.signedUrl);context.oldPath=newPath;selectedCrop=null;form.reset();
     note("Photo de profil mise à jour.");
     try{await refresh();}catch{}
    }
   }
   if(oldPath&&oldPath.startsWith(id+"/")&&/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(oldPath.slice(id.length+1))){
    try{await bucket.remove([oldPath]);}catch{}
   }
  }catch{if(version===viewVersion)note("La photo n’a pas pu être enregistrée. Vérifiez le fichier et réessayez.",true);}
  finally{inFlight=false;input.disabled=!context;submit.disabled=!context||!selectedCrop;}
 });
 function mount(view){
  const id=view==="business"?"club-avatar-account-slot":view==="personal"?"club-avatar-personal-slot":null;
  const target=id&&document.getElementById(id);
  if(target&&form.parentElement!==target)target.append(form);
 }
 window.OVRClubAvatar=Object.freeze({hydrate,mount});
})();
