Deno.serve(()=>Response.json({status:"disabled"},{status:410,headers:{"Cache-Control":"no-store"}}));
