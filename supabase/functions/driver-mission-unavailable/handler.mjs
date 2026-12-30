const allowedOrigins=new Set(["https://onvousramene.com","https://www.onvousramene.com"]);
const tokenPattern=/^[0-9a-f]{64}$/;
const utf8=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
function headers(origin){
 return {"Content-Type":"application/json","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Vary":"Origin",
   ...(allowedOrigins.has(origin)?{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization","Access-Control-Max-Age":"300"}:{})};
}
function json(origin,status,body){return new Response(JSON.stringify(body),{status,headers:headers(origin)});}
async function readToken(request){
 const reader=request.body?.getReader();if(!reader)return null;
 const decoder=new TextDecoder();let body="",size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>128){await reader.cancel();return null;}body+=decoder.decode(value,{stream:true});}
  const parsed=JSON.parse(body+decoder.decode());
  return parsed&&typeof parsed==="object"&&Object.keys(parsed).length===1&&typeof parsed.token==="string"&&tokenPattern.test(parsed.token)?parsed.token:null;
 }catch{return null;}
}
export function createUnavailableHandler({environment,makeServer}){
 return async request=>{
  const origin=request.headers.get("origin");
  if(request.method==="OPTIONS")return allowedOrigins.has(origin)?new Response(null,{status:204,headers:headers(origin)}):json(origin,403,{state:"unavailable"});
  // No GET/HEAD side effects. Email-link scanner/prefetch never invokes a write.
  if(request.method!=="POST")return json(origin,405,{state:"unavailable"});
  if(!allowedOrigins.has(origin))return json(origin,403,{state:"unavailable"});
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")||""))return json(origin,400,{state:"unavailable"});
  const token=await readToken(request);if(!token)return json(origin,400,{state:"unavailable"});
  const url=environment("SUPABASE_URL"),key=environment("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key)return json(origin,503,{state:"unavailable"});
  try{
   const digest=hex(await crypto.subtle.digest("SHA-256",utf8.encode(token)));
   const server=makeServer(url,key);
   const {data,error}=await server.rpc("ovr_driver_mission_offlink_consume",{p_digest:digest});
   if(error||!data||!["success","already_used","unavailable","rate_limited"].includes(data.state))return json(origin,503,{state:"unavailable"});
   return json(origin,data.state==="rate_limited"?429:200,{state:data.state});
  }catch{return json(origin,503,{state:"unavailable"});}
 };
}
