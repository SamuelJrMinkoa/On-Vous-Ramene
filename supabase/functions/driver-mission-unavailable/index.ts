import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createUnavailableHandler } from "./handler.mjs";
Deno.serve(createUnavailableHandler({
 environment:(name:string)=>Deno.env.get(name),
 makeServer:(url:string,key:string)=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}),
}));
