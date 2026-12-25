(() => {
 const form=document.querySelector('#pro-event-estimate'); if(!form)return;
 const output=document.querySelector('#pro-sim-output'), price=document.querySelector('#pro-sim-price'), ttc=document.querySelector('#pro-sim-ttc'), details=document.querySelector('#pro-sim-details');
 const {eventType,attendees,riders}=form.elements;
 const start=output.textContent, url='deroulement-evenement-ovr.html';
 form.addEventListener('input',()=>{riders.setCustomValidity('');price.hidden=true;ttc.hidden=true;price.textContent='';ttc.textContent='';output.textContent=start;details.href=url;});
 form.addEventListener('submit',event=>{
  event.preventDefault();riders.setCustomValidity('');
  const a=attendees.valueAsNumber,n=riders.valueAsNumber;
  if(n>a)riders.setCustomValidity('Le nombre de personnes à raccompagner ne peut pas dépasser le nombre de personnes présentes.');
  if(!form.reportValidity())return;
  const result=window.OVRPublicEstimate.fromCounts(a,n); if(!result)return;
  output.textContent=result.drivers?`${eventType.value} · ${n} trajet${n===1?'':'s'} prévu${n===1?'':'s'} · ${result.drivers} chauffeurs estimés`:'Ce volume nécessite une étude avec OVR pour dimensionner l’équipe.';
  price.textContent=result.htText;price.hidden=false;ttc.textContent=result.ttcText;ttc.hidden=!result.ttcText;
  details.href=url+'?'+new URLSearchParams({invites:String(a),trajets:String(n)}).toString();
 });
})();