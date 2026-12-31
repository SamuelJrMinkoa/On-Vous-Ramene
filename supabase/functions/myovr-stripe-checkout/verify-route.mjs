export async function serverQuote({record,key,quote,request=fetch}) {
  const waypoint = (point) => {
    const [lon,lat] = Array.isArray(point?.coordinates) ? point.coordinates : [];
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon)>180 || Math.abs(lat)>90) return null;
    return lat+','+lon;
  };
  const origin=waypoint(record.origin_point),destination=waypoint(record.destination_point);
  if (!origin || !destination) return false;
  const url = new URL('https://api.geoapify.com/v1/routing');
  url.search = new URLSearchParams({waypoints:origin+'|'+destination,mode:'drive',format:'geojson',apiKey:key}).toString();
  const response = await request(url,{signal:AbortSignal.timeout(6000),redirect:'error'}).catch(()=>null);
  if(!response?.ok) return null;
  const props=(await response.json()).features?.[0]?.properties;
  if (!Number.isFinite(props?.time) || !Number.isFinite(props?.distance) || props.distance<=0 || props.time<=0) return null;
  const price=await quote(Math.ceil(props.time));
  return price?.eligible===true && price.estimated_price_cents===record.estimated_price_cents;
}
