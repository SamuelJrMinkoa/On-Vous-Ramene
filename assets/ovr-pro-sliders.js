(() => {
  for (const block of document.querySelectorAll('[data-ovr-counts]')) {
    const total=block.querySelector('[name=attendees]'), riders=block.querySelector('[name=riders]');
    const t=block.querySelector('[data-ovr-attendees-for]'), r=block.querySelector('[data-ovr-riders-for]');
    if(!total||!riders||!t||!r)continue;
    function sync(){
      const a=total.valueAsNumber, max=Math.min(100,a);
      riders.max=String(max);
      if(riders.valueAsNumber>max)riders.value=String(max);
      t.value=total.value;r.value=riders.value;
    }
    block.addEventListener('input',sync);sync();
  }
})();