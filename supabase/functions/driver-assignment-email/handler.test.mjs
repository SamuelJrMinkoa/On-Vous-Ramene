import assert from "node:assert/strict";
import test from "node:test";
import { createAssignmentHandler, renderAssignment } from "./handler.mjs";

const id="00000000-0000-4000-8000-000000000001", lease="00000000-0000-4000-8000-000000000002";
const avatar="00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.jpg";
const job={status:"claimed",lease_id:lease,recipient:"driver@example.test",reference:"OVR-EXAMPLE",
  pickup_at:"2026-12-26T19:00:00Z",customer_name:"Prénom & Nom",customer_phone:"06 12 34 56 78",
  origin:"10 rue du Départ",destination:"20 rue de l’Arrivée <test>",
  estimated_price_cents:4500,customer_email:"private@example.test"};
function fixture({record=job, result=new Response('{"id":"fake-mail"}',{status:200}), photo=null}={}) {
 const calls=[],messages=[];
 const handler=createAssignmentHandler({
   environment:(key)=>key==="OVR_BOOKING_WEBHOOK_SECRET"?"fixture-secret":"fixture-value",
   makeServer:()=>({
     rpc:async(name,args)=>{
       calls.push([name,args]);
       return {data:name.endsWith("_claim")?record:true};
     },
     storage:{from:bucket=>({download:async path=>{
       assert.equal(bucket,"my-ovr-avatars");assert.equal(path,avatar);
       return {data:photo};
     }})}
   }),
   send:async(url,options)=>{messages.push({url,headers:options.headers,body:JSON.parse(options.body)});return result;},
 });
 const send=(secret="fixture-secret",body={outbox_id:id})=>handler(new Request("https://fixture.test",{method:"POST",headers:{"x-ovr-booking-secret":secret},body:JSON.stringify(body)}));
 return {send,calls,messages};
}
test("renders only useful trip details, the Chauffeur theme, and a quokka fallback",()=>{
 const mail=renderAssignment(job);
 for(const value of ["Prénom & Nom","06 12 34 56 78","10 rue du Départ","20 rue de l’Arrivée","20:00","OVR-EXAMPLE"])assert.ok(mail.text.includes(value));
 assert.ok(mail.html.includes("Prénom &amp; Nom"));
 assert.ok(mail.html.includes("&lt;test&gt;"));
 assert.ok(mail.html.includes("#153d30"));
 assert.ok(mail.html.includes("border-radius:50%"));
 assert.ok(mail.html.includes("myovr-quokkas-duo.webp"));
 assert.doesNotMatch(mail.text+mail.html,/45,00|4500|private@example.test/);
});
test("authenticates before claiming and never sends an unclaimed job",async()=>{
 const f=fixture({record:{status:"ineligible"}});
 assert.equal((await f.send("wrong")).status,401);
 assert.equal((await f.send("fixture-secret",{outbox_id:"not-a-uuid"})).status,400);
 assert.equal(f.calls.length,0);
 assert.deepEqual(await (await f.send()).json(),{status:"ineligible"});
 assert.deepEqual(f.messages,[]);
});
test("sends only to the assigned recipient and embeds the stored customer photo",async()=>{
 const photo=new Blob([Uint8Array.from([255,216,255,224,0,1,2,3,4,5,255,217])]);
 const f=fixture({record:{...job,avatar_path:avatar},photo});
 assert.deepEqual(await (await f.send()).json(),{status:"sent"});
 const [{body,headers}]=f.messages;
 assert.deepEqual(body.to,["driver@example.test"]);
 assert.equal(headers["Idempotency-Key"],"ovr-driver-assignment/"+id);
 assert.deepEqual(body.attachments.map(x=>[x.content_id,x.content_type]),[["ovr-client-profile","image/jpeg"]]);
 assert.match(body.html,/cid:ovr-client-profile/);
 assert.equal(f.calls[1][1].p_provider_id,"fake-mail");
});
test("a missing or corrupted avatar still sends, with a quokka and no attachment",async()=>{
 const f=fixture({record:{...job,avatar_path:avatar},photo:new Blob(["not an image"])});
 assert.deepEqual(await (await f.send()).json(),{status:"sent"});
 assert.ok(f.messages[0].body.html.includes("myovr-quokkas-duo.webp"));
 assert.equal(f.messages[0].body.attachments,undefined);
});
test("temporary transport errors retry, with the same idempotency key",async()=>{
 const f=fixture({result:new Response(null,{status:429})});
 assert.deepEqual(await (await f.send()).json(),{status:"retryable"});
 assert.equal(f.calls[1][1].p_retryable,true);
 assert.equal(f.messages[0].headers["Idempotency-Key"],"ovr-driver-assignment/"+id);
});
