(() => {
  "use strict";
  const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  function mount(client) {
    const box = document.getElementById("driver-license-upload");
    if (!box || box.dataset.mounted || !client) return;
    box.dataset.mounted = "true";
    const button = box.querySelector("button"), status = box.querySelector("[role=status]");
    function render(state) {
      box.hidden = !["available", "requested", "submitted"].includes(state);
      button.hidden = state === "submitted";
      status.textContent = state === "submitted" ? "Permis transmis à OVR." : "";
    }
    async function check() {
      try {
        const {data,error}=await client.rpc("ovr_driver_license_onboarding",{p_begin:false});
        if (!error) render(data?.state);
      } catch {}
    }
    button.addEventListener("click",async () => {
      if (button.disabled) return;
      button.disabled=true;status.textContent="Ouverture du dépôt…";
      try {
        const {data,error}=await client.rpc("ovr_driver_license_onboarding",{p_begin:true});
        if(error)throw error;
        if(data?.state!=="requested"){render(data?.state);return;}
        if(!id.test(data.request_id)||!await window.OVRMemberFollowup?.openRequest(data.request_id))throw new Error("cannot-open");
        status.textContent="";
      } catch { status.textContent="Le dépôt ne s’est pas ouvert. Vérifiez votre connexion et réessayez."; }
      finally {button.disabled=false;}
    });
    window.addEventListener("ovr:driver-license-submitted",check);
    void check();
  }
  window.OVRDriverLicenseUpload=Object.freeze({mount});
})();
