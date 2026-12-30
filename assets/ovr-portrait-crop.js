(()=>{
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 let current=null;
 async function open(file,{min=1,max=12000,theme='myovr'}={}){
  if(current)return null;
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Choisissez une image JPG, PNG ou WebP.');
  const url=URL.createObjectURL(file),img=new Image();img.src=url;
  try{await img.decode()}catch{URL.revokeObjectURL(url);throw Error('Cette photo ne peut pas être ouverte.')}
  const w=img.naturalWidth,h=img.naturalHeight,small=Math.min(w,h);if(small<min||Math.max(w,h)>max){URL.revokeObjectURL(url);throw Error(min>1?'Choisissez une photo d’au moins '+min+' × '+min+' pixels, de dimensions raisonnables.':'Cette image est trop grande ou invalide.')}
  return new Promise(resolve=>{
   const d=el('dialog',null,'ovr-crop-dialog');current=d;d.dataset.theme=theme;d.setAttribute('aria-labelledby','ovr-crop-title');const box=el('div',null,'ovr-crop-inner'),title=el('h2','Cadrez votre photo de profil');title.id='ovr-crop-title';box.append(title,el('p','Déplacez votre photo dans le cercle, puis ajustez le zoom. Votre portrait apparaîtra comme dans cet aperçu.'));
   const canvas=el('canvas',null,'ovr-crop-canvas');canvas.width=canvas.height=600;canvas.setAttribute('aria-label','Aperçu circulaire de votre portrait');box.append(canvas);
   let z=1,x=.5,y=.5;
   const maxZoom=Math.min(3,small/Math.max(1,min));const slider=(label,min,max,step,value,cb)=>{const wrap=el('label',label,'ovr-crop-slider'),input=el('input');input.type='range';input.min=min;input.max=max;input.step=step;input.value=value;input.addEventListener('input',()=>{cb(Number(input.value));draw()});wrap.append(input);box.append(wrap);return input};
   const zoom=slider('Zoom',1,Math.max(1,maxZoom),.01,1,v=>z=v),horizontal=slider('Position horizontale',0,1,.005,.5,v=>x=v),vertical=slider('Position verticale',0,1,.005,.5,v=>y=v);
   function rect(){const side=small/z;return {side,sx:(w-side)*x,sy:(h-side)*y}}
   function paint(c){const ctx=c.getContext('2d'),r=rect();ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,r.sx,r.sy,r.side,r.side,0,0,c.width,c.height)}
   function draw(){paint(canvas)}
   let dragging=null;canvas.addEventListener('pointerdown',e=>{dragging={px:e.clientX,py:e.clientY,x,y};canvas.setPointerCapture(e.pointerId)});
   canvas.addEventListener('pointermove',e=>{if(!dragging)return;const r=rect(),px=canvas.getBoundingClientRect().width;x=w>r.side?Math.max(0,Math.min(1,dragging.x-(e.clientX-dragging.px)*r.side/px/(w-r.side))):.5;y=h>r.side?Math.max(0,Math.min(1,dragging.y-(e.clientY-dragging.py)*r.side/px/(h-r.side))):.5;horizontal.value=x;vertical.value=y;draw()});
   for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,()=>dragging=null);
   const actions=el('div',null,'ovr-crop-actions');const button=(txt,fn,cls)=>{const b=el('button',txt,cls);b.type='button';b.addEventListener('click',fn);actions.append(b);return b};let finished=false;
   const finish=blob=>{if(finished)return;finished=true;current=null;URL.revokeObjectURL(url);d.close();d.remove();resolve(blob)};
   button('Annuler',()=>finish(null),'ovr-crop-secondary');
   button('Recentrer',()=>{z=1;x=y=.5;zoom.value=1;horizontal.value=vertical.value=.5;draw()},'ovr-crop-secondary');
   const save=button('Valider le cadrage',()=>{save.disabled=true;const c=document.createElement('canvas'),side=rect().side;const output=Math.max(1,Math.min(900,Math.floor(side)));c.width=c.height=output;paint(c);c.toBlob(blob=>{if(!blob){save.disabled=false;return}finish(new File([blob],'portrait.jpg',{type:'image/jpeg'}))},'image/jpeg',.9)},'ovr-crop-primary');
   box.append(actions);d.append(box);document.body.append(d);d.addEventListener('cancel',e=>{e.preventDefault();finish(null)});draw();d.showModal();save.focus({preventScroll:true});
  });
 }
 window.OVRPortraitCrop=Object.freeze({open});
})();
