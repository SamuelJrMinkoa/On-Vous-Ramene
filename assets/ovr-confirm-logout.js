(() => {
  "use strict";
  const labels={myovr:"myOVR",club:"OVR Club",driver:"votre espace chauffeur",admin:"OVR Admin"};
  let pending=null;
  function ask({scope,everywhere=false,remote=null,trigger=document.activeElement}={}){
    if(pending)return Promise.resolve(false);
    const space=Object.hasOwn(labels,scope)?labels[scope]:"votre espace OVR";
    const title=remote === "one" ? "Déconnecter cette session ?" : remote === "others" ? "Déconnecter toutes les autres sessions ?" : everywhere?"Se déconnecter de tous les appareils ?":"Confirmer la déconnexion ?";
    const detail=remote ? "Vous resterez connecté sur ce navigateur." : everywhere
      ?"Vous devrez vous reconnecter à "+space+" sur tous vos appareils."
      :"Vous allez quitter "+space+" sur cet appareil. Il faudra vous reconnecter pour y revenir.";
    const dialog=document.createElement("dialog");
    if(typeof dialog.showModal!=="function")return Promise.resolve(window.confirm(title+"\n\n"+detail));
    return new Promise(resolve=>{
      function make(tag,text,cls){const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;}
      let settled=false;
      const layout=make("div",null,"ovr-logout-confirm-content"),row=make("div",null,"ovr-logout-confirm-actions");
      const heading=make("h1",title);heading.id="ovr-logout-confirm-title";
      const explanation=make("p",detail);explanation.id="ovr-logout-confirm-description";
      const cancel=make("button","Annuler","ovr-logout-confirm-cancel");cancel.type="button";cancel.autofocus=true;
      const go=make("button",remote ? "Déconnecter" : everywhere?"Déconnecter tous les appareils":"Me déconnecter","ovr-logout-confirm-go");go.type="button";
      row.append(cancel,go);layout.append(make("p","ON VOUS RAMÈNE","ovr-logout-confirm-brand"),heading,explanation,row);
      dialog.setAttribute("aria-labelledby",heading.id);dialog.setAttribute("aria-describedby",explanation.id);
      dialog.className="ovr-logout-confirm";dialog.append(layout);
      const finish=result=>{
        if(settled)return;
        settled=true;pending=null;
        if(dialog.open)dialog.close();
        dialog.remove();
        if(!result&&trigger?.isConnected&&typeof trigger.focus==="function")trigger.focus({preventScroll:true});
        resolve(result);
      };
      cancel.addEventListener("click",()=>finish(false));
      go.addEventListener("click",()=>finish(true));
      dialog.addEventListener("cancel",event=>{event.preventDefault();finish(false);});
      dialog.addEventListener("close",()=>finish(false));
      pending=()=>finish(false);document.body.append(dialog);
      try{dialog.showModal();cancel.focus({preventScroll:true});}
      catch{finish(window.confirm(title+"\n\n"+detail));}
    });
  }
  const dismiss=()=>{pending?.();};
  window.addEventListener("myovr:signed-out",dismiss);
  window.OVRConfirmLogout=Object.freeze({ask,dismiss});
})();
