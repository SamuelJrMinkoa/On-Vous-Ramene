(() => {
 const byId=id=>document.getElementById(id);
 const names={
  missions:{with_customer:"Raccompagner un client dans sa voiture",vehicle_only:"Conduire la voiture d’un client sans lui à bord"},
  days:{mon:"Lundi",tue:"Mardi",wed:"Mercredi",thu:"Jeudi",fri:"Vendredi",sat:"Samedi",sun:"Dimanche"},
  periods:{morning:"Matin",afternoon:"Après-midi",evening:"Soir",night:"Nuit"},
 };
 const labelPhoto={approved:"Validée par OVR",pending:"En attente de validation",rejected:"À remplacer"};
 const plain=v=>typeof v==="string"&&v.trim()?v.trim():"";
 const yn=v=>typeof v==="boolean"?(v?"Oui":"Non"):"";
 const join=(group,list)=>Array.isArray(list)?[...new Set(list.filter(v=>typeof v==="string"&&Object.hasOwn(names[group],v)).map(v=>names[group][v]))].join(" · "):"";
 const fullAddress=a=>[plain(a?.street),[plain(a?.postal_code),plain(a?.city)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
 const years=n=>Number.isInteger(n)&&n>=0&&n<=99?(n===0?"Moins d’un an":n===1?"1 an":n+" ans"):"";
 function place(id,value){const n=byId(id);if(n)n.textContent=value||"Non renseigné";}
 function attach(client,userId){
  const section=byId("driver-self-dossier"), retry=byId("driver-self-dossier-retry"), note=byId("driver-self-dossier-status");
  if(!section||!retry||!note||!client||!(/^[0-9a-f-]{36}$/i.test(userId||"")))return;
  let generation=0,stopped=false,pending=false;
  const pictures=[["driver-self-portrait","driver-self-portrait-fallback"],["driver-home-portrait","driver-home-portrait-fallback"],["driver-sidebar-portrait","driver-sidebar-portrait-fallback"]];
  function reset(){
   for(const [image,fallback] of pictures){const img=byId(image);if(img){img.hidden=true;img.removeAttribute("src");}const n=byId(fallback);if(n)n.hidden=false;}
  }
  const stop=()=>{stopped=true;generation++;reset(); section.hidden=true;place("driver-sidebar-name","Espace chauffeur");place("driver-home-name","Bienvenue dans votre espace chauffeur");const h=byId("driver-home-identity");if(h)h.hidden=true;};
  async function load(){
   if(stopped||pending)return;
   pending=true;const g=++generation,live=()=>!stopped&&g===generation;retry.hidden=true;note.textContent="Chargement de votre dossier…";section.hidden=false;
   try {
    const {data,error}=await client.rpc("ovr_driver_dossier_self");
    if(!live())return;
    if(error||!data)throw Error("unavailable");
    const fullName=[plain(data.first_name),plain(data.last_name)].filter(Boolean).join(" ");
    place("driver-self-name",fullName);
    place("driver-home-name",plain(data.first_name)?`Bonjour, ${plain(data.first_name)} !`:"Bienvenue dans votre espace chauffeur");
    place("driver-sidebar-name",fullName||"Espace chauffeur");
    place("driver-self-address",fullAddress(data.address));
    place("driver-self-license",years(data.license_years));
    place("driver-self-missions",join("missions",data.missions));
    place("driver-self-days",join("days",data.days));
    place("driver-self-periods",join("periods",data.periods));
    place("driver-self-oncall",yn(data.on_call));
    place("driver-self-area",plain(data.area));
    place("driver-self-mobility",yn(data.mobility_interest));
    place("driver-self-permit",data.permit_received===true?"Document reçu par OVR":"Aucun dépôt enregistré à l’inscription");
    place("driver-self-photo-status",Object.hasOwn(labelPhoto,data.photo_status)?labelPhoto[data.photo_status]:"");
    const home=byId("driver-home-identity");if(home)home.hidden=false;
    byId("driver-self-details").hidden=false;
    note.textContent="";
    reset();
    const initials=[plain(data.first_name).charAt(0),plain(data.last_name).charAt(0)].join("").toLocaleUpperCase("fr-FR")||"OVR";
    for(const [,fallback] of pictures)place(fallback,initials);
    if(data.portrait_available===true){
     try {
      const signed=await client.storage.from("ovr-driver-portraits").createSignedUrl(userId.toLowerCase()+"/portrait.jpg",120);
      if(!live())return;
      if(signed.error||typeof signed.data?.signedUrl!=="string"||!signed.data.signedUrl.startsWith("https://"))throw Error("photo");
      for(const [image,fallback] of pictures){
       const img=byId(image),empty=byId(fallback);if(!img||!empty)continue;
       img.onload=()=>{if(live()){img.hidden=false;empty.hidden=true;}};
       img.onerror=()=>{if(live()){img.hidden=true;empty.hidden=false;note.textContent="Votre photo n’a pas pu s’afficher.";retry.hidden=false;}};
       img.src=signed.data.signedUrl;
      }
     } catch {if(live()){note.textContent="Votre photo n’a pas pu s’afficher.";retry.hidden=false;}}
    }
   } catch { if(live()){note.textContent="Votre dossier n’a pas pu être chargé. Réessayez.";retry.hidden=false;} }
   finally { if(live())pending=false; }
  }
  retry.addEventListener("click",load);
  byId("driver-sidebar-account")?.addEventListener("click",()=>byId("driver-dash-profile-nav")?.click());
  byId("driver-home-profile")?.addEventListener("click",()=>byId("driver-dash-profile-nav")?.click());
  void load();return {stop};
 }
 window.OVRDriverSelfDossier=Object.freeze({attach});
})();
