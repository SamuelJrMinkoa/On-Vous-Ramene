import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const allowed = new Set(["https://onvousramene.com","https://www.onvousramene.com"]);
const maxBody = 2810000;
Deno.serve(async (req:Request) => {
 const origin=req.headers.get("Origin")??"";
 const headers={
   ...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),
   "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type",
   "Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Cache-Control":"no-store","Content-Type":"application/json",
 };
 const send=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
 if(!allowed.has(origin))return send(403,{ok:false});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return send(405,{ok:false});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return send(503,{ok:false});
 try {
   if(parseInt(req.headers.get("Content-Length")||"0",10)>maxBody)return send(413,{ok:false});
   const reader=req.body?.getReader();
   if(!reader)return send(400,{ok:false});
   const decoder=new TextDecoder();
   let data="",size=0;
   while(true){
     const chunk=await reader.read();
     if(chunk.done)break;
     size+=chunk.value.byteLength;
     if(size>maxBody){await reader.cancel();return send(413,{ok:false});}
     data+=decoder.decode(chunk.value,{stream:true});
   }
   data+=decoder.decode();
   const body=JSON.parse(data);
   const fields=new Set(["email","code","firstName","lastName","preferences","question","answer","photoBase64"]);
   if(body===null||typeof body!=="object"||Object.keys(body).some(k=>!fields.has(k))||
      typeof body.email!=="string"||body.email.length>254||typeof body.code!=="string"||!/^[0-9A-Fa-f]{32}$/.test(body.code)||
      typeof body.firstName!=="string"||body.firstName.length>80||typeof body.lastName!=="string"||body.lastName.length>80||
      typeof body.question!=="string"||typeof body.answer!=="string"||new TextEncoder().encode(body.answer).length>64||
      typeof body.photoBase64!=="string"||body.photoBase64.length>2796204) return send(400,{ok:false});
   const server=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
   const {data:claim,error}=await server.rpc("ovr_driver_stage_signup",{
     p_email:body.email,p_code:body.code,p_first_name:body.firstName,p_last_name:body.lastName,
     p_preferences:body.preferences,p_question_id:body.question,p_answer:body.answer,p_photo_base64:body.photoBase64,
   });
   if(error)return send(503,{ok:false});
   if(typeof claim!=="string"||!/^[0-9a-f]{48}$/.test(claim))return send(409,{ok:false});
   return send(200,{ok:true,claim});
 }catch {return send(400,{ok:false});}
});
