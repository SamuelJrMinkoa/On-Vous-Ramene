(() => {
 const query=new URLSearchParams(location.search);
 const read=name=>{const raw=query.get(name);return raw&&/^[1-9][0-9]{0,12}$/.test(raw)?Number(raw):NaN;};
 const result=window.OVRPublicEstimate.fromCounts(read('invites'),read('trajets'));if(!result)return;
 const {drivers,riders,htText,ttcText}=result;
 document.getElementById('pro-story-counts').textContent=drivers?`${riders} trajet${riders===1?'':'s'} prévu${riders===1?'':'s'} · ${drivers} chauffeurs estimés`:'Le nombre de chauffeurs sera confirmé dans votre devis.';
 const ht=document.getElementById('pro-story-ht'),ttc=document.getElementById('pro-story-ttc');ht.textContent=htText;ht.hidden=false;ttc.textContent=ttcText;ttc.hidden=!ttcText;
})();