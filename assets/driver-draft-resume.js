(() => {
 const running=new WeakMap();
 window.ovrResumeDriverRegistration=(client)=>{
   if(running.has(client))return running.get(client);
   const p=(async()=>{
     try{
       const u=await client.auth.getUser();
       if(u.error||!u.data?.user?.email_confirmed_at)return "none";
       // Do not fetch a draft for ordinary driver logins.
       if(!/^[0-9a-f]{48}$/.test(u.data.user.user_metadata?.ovr_driver_draft_claim||""))return "none";
       const photo=await client.rpc("ovr_driver_own_signup_draft_photo");
       if(photo.error)return "retryable";
       if(photo.data===null)return "none";
       if(typeof photo.data!=="string"||photo.data.length>2840000)return "retryable";
       const binary=atob(photo.data), bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));
       if(bytes.length>2097152)return "retryable";
       const blob=new Blob([bytes],{type:"image/jpeg"});
       const stored=await client.storage.from("ovr-driver-portraits").upload(u.data.user.id+"/portrait.jpg",blob,{
         upsert:true,contentType:"image/jpeg",cacheControl:"60"
       });
       if(stored.error)return "retryable";
       const done=await client.rpc("ovr_driver_finalize_signup_draft");
       if(done.error)return "retryable";
       return done.data===true?"completed":"retryable";
     }catch{return "retryable";}
   })().finally(()=>running.delete(client));
   running.set(client,p);
   return p;
 };
})();
