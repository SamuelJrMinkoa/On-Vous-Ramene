export function waypoint(point){
 const c=point?.coordinates;
 return point?.type==='Point'&&Array.isArray(c)&&c.length===2&&c.every(Number.isFinite)&&Math.abs(c[0])<=180&&Math.abs(c[1])<=90?c:null;
}
export function inRing([x,y],ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [ax,ay]=ring[j],[bx,by]=ring[i];if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;}return inside;}
export function inCoverage(coords,rings){return !!coords&&coords[0]>=1.8&&coords[0]<=7.3&&coords[1]>=44&&coords[1]<=47&&inRing(coords,rings[0])&&!rings.slice(1).some(ring=>inRing(coords,ring));}
export async function verifyCashRoute({args,key,rings,quote,request=fetch}){
 const origin=waypoint(args.p_origin_point),destination=waypoint(args.p_destination_point);
 if(!inCoverage(origin,rings)||!inCoverage(destination,rings))return {error:'Nous ne couvrons pas encore ce secteur. Veuillez choisir deux adresses en Auvergne-Rhône-Alpes.'};
 const url=new URL('https://api.geoapify.com/v1/routing');
 url.search=new URLSearchParams({waypoints:origin.slice().reverse().join(',')+'|'+destination.slice().reverse().join(','),mode:'drive',format:'geojson',apiKey:key}).toString();
 let response;try{response=await request(url,{signal:AbortSignal.timeout(6000),redirect:'error'});}catch{return {error:'Impossible de vérifier le trajet. Réessayez.'}}
 if(!response?.ok)return {error:'Impossible de vérifier le trajet. Réessayez.'};
 let f;try{f=(await response.json()).features?.[0]}catch{return {error:'Impossible de vérifier le trajet. Réessayez.'}}
 const time=f?.properties?.time,distance=f?.properties?.distance;
 if(!Number.isFinite(time)||!Number.isFinite(distance)||time<=0||distance<=0||Math.ceil(time)>=3000||Math.round(distance)>300000)return {error:'Ce trajet n’est pas éligible. Vérifiez votre estimation.'};
 const paths=f.geometry?.type==='LineString'?[f.geometry.coordinates]:f.geometry?.type==='MultiLineString'?f.geometry.coordinates:[];
 const coords=paths.flat(1).filter(p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1]));
 if(coords.length<2)return {error:'L’itinéraire ne peut pas être vérifié.'};
 const actualDuration=Math.ceil(time),actualDistance=Math.round(distance);
 let actual,shown;try{[actual,shown]=await Promise.all([quote(actualDuration),quote(args.p_duration_seconds)])}catch{return {error:'Impossible de confirmer le tarif. Réessayez.'}}
 if(!actual?.eligible||!shown?.eligible||!Number.isInteger(actual.estimated_price_cents)||actual.estimated_price_cents<50||actual.estimated_price_cents!==shown.estimated_price_cents)return {error:'Le tarif a changé. Recalculez votre trajet avant de confirmer.'};
 return {verified:{...args,p_origin_point:{type:'Point',coordinates:origin},p_destination_point:{type:'Point',coordinates:destination},p_route_geometry:{type:'LineString',coordinates:coords},p_duration_seconds:actualDuration,p_distance_meters:actualDistance}};
}
