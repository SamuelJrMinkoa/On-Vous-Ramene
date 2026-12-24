(function (root) {
  "use strict";
  const W=595.28,H=841.89;
  const dark="0.13 0.12 0.10", gold="0.77 0.59 0.23", muted="0.31 0.30 0.28", white="1 1 1", pale="0.97 0.95 0.90";
  const CP={0x20ac:128,0x2018:145,0x2019:146,0x201c:147,0x201d:148,0x2013:150,0x2014:151,0x0152:140,0x0153:156,0x2022:149,0x2026:133};
  const text = value => String(value ?? "").replace(/[\u00a0\u202f]/g," ").replace(/[\u0000-\u001f]/g,c=>c==="\n"?"\n":" ");
  const hex = value=>Array.from(text(value),c=>{const n=c.codePointAt(0);return (n<256?n:CP[n]||63).toString(16).padStart(2,"0");}).join("");
  const money = cents=>new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"}).format(cents/100);
  function mobilisationAmounts(htCents){
    const vatRate=20;
    const vatCents=Math.round(htCents*vatRate/100);
    return {htCents,vatRate,vatCents,ttcCents:htCents+vatCents};
  }

  const number = value=>new Intl.NumberFormat("fr-FR").format(value);
  const date = value=>{ if(!value)return "";const m=String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[3]+"/"+m[2]+"/"+m[1]:""; };
  const time = value=>text(value).match(/^\d{2}:\d{2}/)?.[0]||"";
  const services = {customer_drive:"Raccompagnement des clients ou collaborateurs dans leur propre voiture",employee_drive:"Raccompagnement des collaborateurs dans leur propre voiture",vehicle_move:"Déplacement de véhicules sans passager",shuttle:"Navettes d’entreprise",van:"Transport en van",valet_staff:"Mise à disposition de voituriers",key_vestiaire:"Service de vestiaire de clés",custom:"Prestation personnalisée"};
  const events={corporate_party:"Soirée d’entreprise",seminar:"Séminaire",business_event:"Événement d’entreprise",private_party:"Événement privé",commercial_event:"Salon professionnel",other:"Autre"};
  function ascii(value){return Uint8Array.from(value,c=>c.charCodeAt(0)&255);}
  function pdfOf(pages,logo,photos){
    const objs = [null,null,"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
    function stream(header,body){return [ascii(header+" /Length "+body.length+" >>\nstream\n"),body,ascii("\nendstream")];}
    function addImage(name, img){if(!img?.bytes?.length)return "";objs.push(stream(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,img.bytes));return `/${name} ${objs.length} 0 R`;}
    const logoRef=addImage("Logo",logo);
    const photoRefs=photos.map((img,i)=>addImage("Scene"+(i+1),img)).filter(Boolean);
    const kids=[];
    for(const [index, lines] of pages.entries()){
      const images=[logoRef,...(index===2?photoRefs:[])].filter(Boolean).join(" ");
      objs.push(stream("<<",ascii(lines.join("\n"))));const payload=objs.length;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> ${images?`/XObject << ${images} >>`:""} >> /Contents ${payload} 0 R >>`);
      kids.push(objs.length+" 0 R");
    }
    objs[0]="<< /Type /Catalog /Pages 2 0 R /Lang (fr-FR) >>";
    objs[1]=`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] >>`;
    const parts=[ascii("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")], offsets=[0];
    let length=parts[0].length;
    const push=bytes=>{parts.push(bytes);length+=bytes.length;};
    objs.forEach((value,i)=>{
      offsets.push(length);push(ascii((i+1)+" 0 obj\n"));
      for(const b of typeof value==="string"?[ascii(value)]:value)push(b);
      push(ascii("\nendobj\n"));
    });
    const xref=length;
    push(ascii("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n"));
    const out=new Uint8Array(length);let off=0;for(const b of parts){out.set(b,off);off+=b.length;}return out;
  }
  function create(quote,request={},business={},logo,photos=[],bank) {
    if(!quote || quote.quote_kind!=="preliminary_estimate" || !Number.isInteger(quote.fixed_ht_cents) || quote.fixed_ht_cents<=0) throw new Error("Un devis chiffré est nécessaire.");
    const snap=quote.snapshot || {}, config=request.funding_config || {};
    const drivers=Number(request.requested_driver_count || snap.driver_count || 0);
    if(!Number.isInteger(drivers)||drivers<2||drivers>13) throw new Error("Nombre de voituriers manquant.");
    const model=request.funding_model || snap.funding_model;
    const pct=model==="full"?100:model==="drivers_only"?0:Math.min(100,Math.max(0,Number(config.percent)||0));
    const bands=Object.values(request.ride_counts || {}).map(Number);
    const specified=bands.reduce((a,b)=>a+(Number.isInteger(b)&&b>0?b:0),0);
    const audience=Number(request.potential_clients);
    const amounts=mobilisationAmounts(quote.fixed_ht_cents);
    const mobilisationVatRate=amounts.vatRate;
    const total=money(amounts.htCents);
    const vat=money(amounts.vatCents);
    const totalTtc=money(amounts.ttcCents);
    const pages=[];
    let page=[];
    const Y=v=>H-v;
    function box(x,top,w,h,color){page.push(`${color} rg ${x} ${Y(top+h)} ${w} ${h} re f`);}
    function line(x,top,s,size=10,bold=false,color=dark){page.push(`BT ${color} rg /${bold?"F2":"F1"} ${size} Tf 1 0 0 1 ${x} ${Y(top)} Tm <${hex(s)}> Tj ET`);}
    function wrapped(s,max=90){
      return text(s).split("\n").flatMap(row=>{const out=[];let current="";for(const word of row.split(/\s+/)){
        const words=word.match(new RegExp(".{1,"+max+"}","g"))||[];
        for(const part of words){if(current&&current.length+part.length+1>max){out.push(current);current="";}current+=(current?" ":"")+part;}
      }return [...out,current];});
    }
    const charcoal="0.23137 0.23137 0.23137";
    const lightGrey="0.855 0.855 0.855";
    const softGrey="0.96 0.96 0.955";
    const greenTint="0.79 0.86 0.70";
    const lilacTint="0.86 0.82 0.9";
    function stroke(x1,t1,x2,t2,color=dark,width=1) {
      page.push(`${color} RG ${width} w ${x1} ${Y(t1)} m ${x2} ${Y(t2)} l S`);
    }
    function circle(x,t,r,color=dark,fill=false){
      const py=Y(t),k=r*.55228475;
      page.push(`${color} ${fill?"rg":"RG"} 1 w ${x+r} ${py} m ${x+r} ${py+k} ${x+k} ${py+r} ${x} ${py+r} c ${x-k} ${py+r} ${x-r} ${py+k} ${x-r} ${py} c ${x-r} ${py-k} ${x-k} ${py-r} ${x} ${py-r} c ${x+k} ${py-r} ${x+r} ${py-k} ${x+r} ${py} c ${fill?"f":"S"}`);
    }
    function right(x,top,s,size=10,bold=false,color=dark){
      const units=[...text(s)].reduce((acc,c)=>acc+(/[ ilI.,:!']/u.test(c)?.29:/[MW@%]/u.test(c)?.84:/[A-Z0-9]/u.test(c)?.64:.51),0);
      line(x-units*size,top,s,size,bold,color);
    }
    function col(x,top,value,{size=9.6,leading=13,max=43,limit=9,bold=false,color=dark}={}) {
      const l=wrapped(value,max);
      if(l.length>limit){l.length=limit;l[limit-1]=l[limit-1].slice(0,max-2)+"…";}
      l.forEach((v,i)=>line(x,top+i*leading,v,size,bold,color));
      return top+l.length*leading;
    }
    function header(n){
      box(0,0,230,157,charcoal);
      if(logo?.bytes?.length){
        const w=184,h=w*logo.h/logo.w;
        page.push(`q ${w} 0 0 ${h} 23 ${Y(78+h/2)} cm /Logo Do Q`);
      } else {
        line(25,81,"OVR CLUB",34,true,white);
        line(27,103,"ON VOUS RAMÈNE",9,true,white);
      }
      const meta=[["Réf. devis",text(quote.quote_number||"À attribuer")],["Émis le",date(quote.created_at)||"À préciser"],["Page",n+" sur 3"]];
      const cols=[266,442,518];
      for(const [i,[k,v]] of meta.entries()){
        if(i)stroke(cols[i]-9,0,cols[i]-9,28,charcoal,1.3);
        line(cols[i],12,k,8,false,muted); line(cols[i],23,v,8.5,true,muted);
      }
      box(574,0,21,28,charcoal);
      right(557,79,"DEVIS",30,true,charcoal);
      right(557,101,"N° "+text(quote.quote_number||"À attribuer"),11,false,muted);
      right(557,140,date(quote.created_at)||"Date à préciser",13,true);
    }
    function endPage(){
      box(0,825,W,16,charcoal);
      pages.push(page);page=[];
    }
    const contactLine=[request.contact_name,request.contact_email,request.contact_phone].filter(Boolean).join(" · ");
    const exactEventType=text(request.additional_info).split("\n").find(x=>x.startsWith("Type d’événement :"))?.split(":").slice(1).join(":").trim();
    const eventType=exactEventType||events[request.event_type]||"Non précisé";
    const requestType=request.request_type==="prebooking"?"Pré-réservation":"Demande de prestation";
    const breakdown = {ride_lt15:"moins de 15 min",ride_15_19:"15 à 19 min",ride_20_29:"20 à 29 min",ride_30_40:"30 à 40 min",ride_gt40:"plus de 40 min"};
    const requestedBands=Object.entries(request.ride_counts||{}).filter(([key,n])=>breakdown[key]&&Number(n)>0).map(([key,n])=>`${n} × ${breakdown[key]}`).join(" ; ");

    const eventLine=[date(request.event_date),[time(request.start_time),time(request.end_time)].filter(Boolean).join(" à "),request.venue].filter(Boolean).join(" · ");
    const range=text(request.additional_info).split("\n").find(x=>x.startsWith("Participants attendus :"));
    const extra=text(request.additional_info).split("\n").filter(x=>!x.startsWith("Participants attendus :")&&!x.startsWith("Type d’événement :")).join(" ").trim();
    const listed=(request.service_codes || snap.service_codes || []).map(x=>services[x]).filter(Boolean);
    const audienceLine=specified?"Courses estimées : "+number(specified):Number.isFinite(audience)?"Bénéficiaires prévus : "+number(audience):"Volume de courses à préciser";
    header(1);
    line(18,183,"Nous contacter",15,true);
    col(18,204,"Une question sur ce devis ou votre événement ?",{max:29,limit:2});
    line(18,251,"onvousramene.com",9,true);
    col(18,269,"contact@onvousramene.fr",{max:31,limit:1,bold:true});
    line(242,183,"De :",10);
    line(242,200,"OVR CLUB · ON VOUS RAMÈNE",9.6,true);
    line(242,221,"34 rue du Clos Four",9.6);
    line(242,237,"63100 Clermont-Ferrand",9.6);
    line(242,253,"06 38 02 18 38",9.6);
    line(443,183,"À :",10);
    let at=col(443,200,business.legal_name||business.name||"Entreprise à préciser",{max:22,limit:2,bold:true});
    if(business.address)at=col(443,at,business.address,{max:23,limit:3,size:8.7,leading:11});
    if(business.siret)at=col(443,at,"SIRET : "+business.siret,{max:23,limit:1,size:8.7,leading:11});
    if(contactLine)col(443,at,"Responsable : "+contactLine,{max:23,limit:5,size:8.7,leading:11});
    line(18,339,"Quel est le total du forfait ?",17,true);
    line(242,339,"Que comprend votre devis ?",17,true);
    box(18,365,193,96,lightGrey);
    line(27,396,total,25,true);
    line(27,420,"FORFAIT HORS TAXES",9,true);
    line(27,442,"Courses non comprises",9,false,muted);
    box(18,466,95,62,greenTint);box(115,466,96,62,lilacTint);
    line(26,486,"EMPLOYEUR",10,true);line(123,486,"SALARIÉ / CLIENT",9,true);
    line(26,511,pct+" % des courses",10,true);line(123,511,(100-pct)+" % des courses",10,true);
    line(18,555,"Votre événement",11,true);
    col(18,575,request.event_name||"Nom à préciser",{max:29,limit:2,bold:true});
    col(18,604,"Type : "+eventType,{max:31,limit:2,size:9,bold:true});
    col(18,633,eventLine||"Date et lieu à préciser",{max:30,limit:3,leading:12,size:9});
    col(18,670,range|| (request.participant_count!=null?"Participants attendus : "+number(request.participant_count):""),{max:30,limit:2,size:8.7});
    col(18,698,audienceLine,{max:30,limit:2,size:8.7,bold:true});
    box(242,364,333,32,charcoal);
    line(253,384,"Désignation",9.2,true,white);
    line(456,384,"Quantité",9,true,white);right(565,384,"Montant HT",9,true,white);
    line(246,413,"FORFAIT DE MOBILISATION",11,true);
    line(246,432,drivers+" voituriers · 4 heures",11,true);
    line(471,414,"1",9.5);right(570,414,total,10.5,true);
    line(246,456,"Prestations demandées",9.5,true);
    let pos=471;
    for(const entry of listed.slice(0,4))pos=col(246,pos,"• "+entry,{max:59,limit:2,size:8.8,leading:10.5});
    const inclusTop=Math.max(510,pos+4);
    line(246,inclusTop,"Inclus dans le forfait de mobilisation",10,true);
    col(246,inclusTop+14,"• Chauffeurs professionnels en tenue soignée.",{max:62,limit:1,size:9});
    col(246,inclusTop+27,"• Mise à disposition des voituriers pendant 4 heures.",{max:62,limit:2,size:9,leading:11});
    if((request.service_codes || snap.service_codes || []).includes("key_vestiaire"))
      col(246,inclusTop+52,"• Vestiaire de clés sur place : collecte des clés avant l’événement.",{max:61,limit:2,size:8.8,leading:10.5});
    stroke(321,625,570,625,charcoal,.45);
    line(368,646,"Sous-total HT",10,false,muted);right(569,646,total,11);
    line(368,665,"Courses exclues du total",9,false,muted);
    line(368,687,"TVA à "+mobilisationVatRate+" %",10,false,muted);right(569,687,vat,11);
    box(360,697,215,34,charcoal);
    line(369,719,"TOTAL TTC",10,true,white);right(565,719,totalTtc,14,true,white);
    line(21,755,"IMPORTANT",10,true);
    col(21,772,"Ce devis couvre uniquement la mise à disposition des voituriers pendant 4 heures. Les courses ne sont pas incluses. Si l’employeur en prend une part, elle sera facturée séparément après l’événement, sur la base des courses effectivement réalisées.",{max:104,limit:4,size:8.7,leading:11});
    endPage();

    header(2);
    line(44,219,"Modalités de la prestation",14,true);
    col(44,245,"Le forfait couvre quatre heures de mise à disposition de chauffeurs professionnels. Son montant ne varie pas selon le nombre ou la durée des raccompagnements. Les courses sont décomptées séparément.",{max:48,limit:6,leading:15,size:10.4,color:muted});
    col(44,321,"Si la date, le lieu ou le nombre de voituriers change, contactez OVR. Les modalités de modification et d’annulation sont précisées lors de la confirmation de la prestation.",{max:48,limit:6,leading:15,size:10.1,color:muted});
    if(requestedBands)
      col(350,645,"Courses prévues : "+requestedBands,{max:44,limit:3,size:8.6,leading:10});
    if(extra){
      line(44,395,"Précisions transmises",10,true);
      col(44,414,extra,{max:51,limit:3,size:9,leading:12});
    }
    box(32,508,282,145,softGrey);
    line(44,531,"Prise en charge des courses",13,true);
    line(44,553,"Employeur : "+pct+" %",10,true);
    line(164,553,"Salarié / client : "+(100-pct)+" %",10,true);
    col(44,575,pct>0
      ? "Les courses ne sont pas comprises dans ce devis. Après l’événement, l’employeur recevra une facture séparée pour sa part des courses effectivement réalisées."
      : "Les courses ne sont pas comprises dans ce devis. L’employeur ne prend aucune part : aucune course ne lui sera facturée.",{max:51,limit:5,leading:14,size:9.6});
    const qr=["11111110011101100010001111111", "10000010000110100100101000001", "10111010011100101001001011101", "10111010101101001100101011101", "10111010101010101111101011101", "10000010011001001000001000001", "11111110101010101010101111111", "00000000010010111001100000000", "11000111011011100111000011000", "01001000101000010111110110110", "11001011110111010100100100000", "00100101001100110000110101000", "01010010011000010001101100001", "10101001111011011011111110011", "10111111011000010000010001100", "11001000101010001001010110101", "00110110111011111101000101100", "11111001010001011001111110111", "11110110100010010011011101001", "10001100010100101000101100000", "10010011111111100100111110111", "00000000111011111000100011000", "11111110111011111011101011100", "10000010110000001011100010010", "10111010000010011001111111000", "10111010010101011011010001101", "10111010011001111011111111110", "10000010101000111000001101101", "11111110100011110101000100100"];
    const cell=5,w=cell*(qr.length+8),qx=363,qt=195;
    box(qx,qt,w,w,white);
    for(let i=0;i<qr.length;i++)for(let j=0;j<qr[i].length;j++)if(qr[i][j]==="1")box(qx+(j+4)*cell,qt+(i+4)*cell,cell+.01,cell+.01,dark);
    line(377,403,"Accéder à OVR Club",12,true);
    col(366,423,"Ce QR code ouvre l’espace OVR Club.",{max:31,limit:3,size:9});
    line(368,491,"Vos options d’accompagnement",12,true);
    for(const [i,name] of ["Retour accompagné","Navettes","Vestiaire de clés"].entries()){
      const x=370+i*65;
      circle(x+13,526,12,charcoal,true);line(x+9,530,String(i+1),9,true,white);
      col(x,551,name,{max:13,limit:2,size:8.2,leading:10,bold:true});
    }
    col(368,596,"Les prestations spécifiques et les évènements de grande capacité sont étudiés sur devis.",{max:34,limit:4,size:9});
    if(bank?.holder && bank?.iban && bank?.bic){
      box(32,681,533,115,softGrey);
      line(44,701,"Coordonnées bancaires",13,true);
      line(44,721,"Titulaire du compte : "+text(bank.holder),9.2,true);
      line(44,740,"IBAN : "+text(bank.iban),9.6);
      line(325,740,"BIC : "+text(bank.bic),9.6);
      if(bank.bank)line(44,758,"Banque : "+text(bank.bank),9.4);
    }else{
      box(15,704,565,92,softGrey);
      box(174,718,66,21,gold);line(179,733,"OVR CLUB",9,true,white);
      line(174,755,"Une demande particulière pour votre événement ?",13,true);
      line(174,775,"Indiquez-la dans votre espace OVR Club.",10,false,muted);
    }

    endPage();

    header(3);
    line(43,178,"Comment organiser votre événement avec OVR Club ?",13,true);
    function step(n,t,side,title,description){
      const x=side==="r"?318:70, im=side==="r"?105:352, ring=side==="r"?299:335;
      const w=170,h=94,top=t-15;
      if(photos[n-1]?.bytes?.length)page.push(`q ${w} 0 0 ${h} ${im} ${Y(top+h)} cm /Scene${n} Do Q`);
      circle(ring,t+1,12,charcoal);line(ring-3.1,t+5,String(n),11,true);
      col(x,t+8,title,{max:34,limit:2,bold:true,size:12.1,leading:14});
      stroke(side==="r"?305:322,t+26,side==="r"?305:322,t+63,charcoal,.65);
      col(x,t+34,description,{max:42,limit:5,size:9.5,leading:13});
    }
    step(1,205,"r","Vérifiez votre forfait","Consultez le nombre de voituriers, le forfait de 4 heures et le montant hors courses. Confirmez le devis dans OVR Club.");
    step(2,309,"l","Partagez le lien","Copiez le lien de l’événement et transmettez-le aux salariés concernés. Il devient utilisable après l’envoi final de votre demande.");
    step(3,419,"r","Relisez et envoyez","Ajoutez vos demandes particulières et vérifiez le récapitulatif. Vous recevrez une réponse de nos équipes dans les 24 heures.");
    step(4,529,"l","Les salariés préparent leur retour","Chaque salarié indique sa participation et prépare son trajet depuis le lieu de l’événement. Sa course reste distincte du forfait de l’entreprise.");
    box(15,681,260,116,softGrey);
    line(26,705,"Une question sur votre devis ?",12,true);
    col(26,728,"Écrivez à contact@onvousramene.fr. Indiquez la référence du devis pour retrouver votre demande.",{max:42,limit:4,size:9,leading:13});
    line(360,700,"Prestations sur mesure",13,true);
    col(360,725,"Votre prestation s’adapte à votre événement.",{max:36,limit:2,size:9});
    col(359,791,"Retrouvez vos demandes dans OVR Club.",{max:40,limit:1,size:8.8});
    endPage();
    return pdfOf(pages,logo,photos);
  }
  let logoCache;
  function loadLogo(){
    if(!logoCache)logoCache=new Promise(resolve=>{
      const img=new Image();
      const timer=setTimeout(()=>resolve(null),1800);
      img.onload=()=>{
        clearTimeout(timer);
        try{
          const cv=document.createElement("canvas");cv.width=560;cv.height=145;
          const ctx=cv.getContext("2d");ctx.fillStyle="#3b3b3b";ctx.fillRect(0,0,560,145);ctx.drawImage(img,0,0,560,145);
          resolve({w:560,h:145,bytes:Uint8Array.from(atob(cv.toDataURL("image/jpeg",.88).split(",")[1]),c=>c.charCodeAt(0))});
        }catch{resolve(null);}
      };
      img.onerror=()=>{clearTimeout(timer);resolve(null);};
      img.src="/assets/ovrclub_logo_entreprise-dark.png";
    });
    return logoCache;
  }
  let photoCache;
  function loadScenes(){
    if(!photoCache)photoCache=new Promise(resolve=>{
      const img=new Image(), timer=setTimeout(()=>resolve([]),3000);
      img.onload=()=>{
        clearTimeout(timer);
        try{
          const cellW=img.naturalWidth/2,cellH=img.naturalHeight/2;
          const images=Array.from({length:4},(_,i)=>{
            const w=440,h=243,cv=document.createElement("canvas");cv.width=w;cv.height=h;
            const ctx=cv.getContext("2d"),cropW=Math.min(cellW-6,(cellH-6)*w/h),cropH=cropW*h/w;
            const sx=(i%2+.5)*cellW-cropW/2, sy=(Math.floor(i/2)+.5)*cellH-cropH/2;
            ctx.drawImage(img,sx,sy,cropW,cropH,0,0,w,h);
            const fade=ctx.createLinearGradient(0,0,w,0);
            const stops=i%2===0?[[0,0],[.73,0],[1,1]]:[[0,1],[.27,0],[1,0]];
            stops.forEach(([at,opacity])=>fade.addColorStop(at,`rgba(255,255,255,${opacity})`));
            ctx.fillStyle=fade;ctx.fillRect(0,0,w,h);
            return {w,h,bytes:Uint8Array.from(atob(cv.toDataURL("image/jpeg",.89).split(",")[1]),c=>c.charCodeAt(0))};
          });
          resolve(images);
        }catch{resolve([]);}
      };
      img.onerror=()=>{clearTimeout(timer);resolve([]);};
      img.src="/assets/ovrclub-devis-scenes.jpg";
    });
    return photoCache;
  }
  async function download(quote,request,business,bank){
    const [logo,photos]=await Promise.all([loadLogo(),loadScenes()]);
    const bytes=create(quote,request,business,logo,photos,bank);
    const href=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
    const anchor=document.createElement("a");
    anchor.href=href;anchor.download="OVR-Club-Devis-"+String(quote.quote_number||"mobilisation").replace(/[^\w-]/g,"")+".pdf";
    document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(href),60000);
  }
  root.OVRClubQuotePDF=Object.freeze({create,download,mobilisationAmounts});
})(typeof window==="undefined"?globalThis:window);
