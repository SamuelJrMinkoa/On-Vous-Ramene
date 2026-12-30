(()=>{
 const client=window.ovrSupabase;if(!client)return;
 const observed=new WeakSet();let queued=new Set(),busy=false,timer;
 const valid=id=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id||'');
 const pending=()=>{clearTimeout(timer);timer=setTimeout(flush,150)};
 async function flush(){
  if(busy)return;const cells=[...queued].filter(cell=>cell.isConnected);queued=new Set();if(!cells.length)return;busy=true;
  for(let i=0;i<cells.length;i+=50){
   const chunk=cells.slice(i,i+50);const ids=[...new Set(chunk.map(c=>c.dataset.assignDriverBooking).filter(valid))];if(!ids.length)continue;
   try{const {data,error}=await client.rpc('ovr_admin_myovr_favorite_driver_bookings',{p_booking_ids:ids});if(error||!Array.isArray(data))continue;
    for(const c of chunk){if(!c.isConnected)continue;const rows=data.filter(row=>row.booking_id===c.dataset.assignDriverBooking&&typeof row.first_name==='string'&&row.first_name.trim());
      c.querySelector('[data-ovr-preferred-driver-note]')?.remove();if(!rows.length)continue;
      const note=document.createElement('p');note.dataset.ovrPreferredDriverNote='';note.style.color='#f1d799';note.style.fontWeight='700';note.style.fontSize='.86rem';
      note.textContent='Préférences client (sans garantie) : '+rows.map(row=>row.first_name+(row.active===true?'':' · indisponible')).join(', ');c.append(note);
    }
   }catch{}
  }
  busy=false;if(queued.size)pending();
 }
 const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);queued.add(e.target)}if(queued.size)pending()}):null;
 function discover(){document.querySelectorAll('[data-assign-driver-booking]').forEach(c=>{if(observed.has(c))return;observed.add(c);if(observer)observer.observe(c);else if(c.getClientRects().length){queued.add(c);pending()}})}
 new MutationObserver(discover).observe(document.body,{childList:true,subtree:true});discover();
})();
