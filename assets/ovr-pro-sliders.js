(() => {
  for (const block of document.querySelectorAll('[data-ovr-counts]')) {
    const total=block.querySelector('[name=attendees]'), riders=block.querySelector('[name=riders]');
    const t=block.querySelector('[data-ovr-attendees-for]'), r=block.querySelector('[data-ovr-riders-for]');
    if(!total||!riders||!t||!r)continue;
    function sync(){
      const a=total.valueAsNumber, max=Math.min(100,a);
      riders.max=String(max);
      if(riders.valueAsNumber>max)riders.value=String(max);
      const syncLabel=(field,out)=>{
        out.value=field.value==='0'&&out.dataset.empty?out.dataset.empty:field.value;
        if(out.dataset.empty)field.setAttribute('aria-valuetext',out.value);
      };
      syncLabel(total,t);syncLabel(riders,r);
    }
    block.addEventListener('input',sync);sync();
  }
})();