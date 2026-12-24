(() => {
  const panel=document.querySelector('[data-myovr-panel="payments"]');
  const dialog=panel?.querySelector('#myovr-add-payment-dialog');
  if(!dialog?.showModal)return;
  const opener=panel.querySelector('[data-myovr-add-payment]');
  const launch=dialog.querySelector('[data-myovr-launch-card-test]');
  const availability=dialog.querySelector('[data-myovr-card-test-availability]');
  const stripeTest=()=>panel.querySelector('button[data-myovr-stripe-test-card-add]');
  function sync(){
    const enabled=Boolean(stripeTest());
    launch.hidden=!enabled;
    availability.textContent=enabled
      ? 'Mode test uniquement. N’utilisez pas de vraie carte. Aucun débit réel.'
      : 'L’ajout de carte est indisponible sur ce compte.';
  }
  opener.addEventListener('click',()=>{if(!dialog.open){sync();dialog.showModal();}});
  launch.addEventListener('click',()=>{
    const button=stripeTest();
    if(!button||button.disabled){sync();return;}
    dialog.close();
    button.click();
  });
  const updates=new MutationObserver(records=>{
    if(dialog.open&&records.some(record=>!dialog.contains(record.target)))sync();
  });
  updates.observe(panel,{subtree:true,childList:true});
  dialog.addEventListener('close',()=>opener.focus());
})();
