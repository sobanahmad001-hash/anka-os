import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
// WordPress proves ownership of the pending payload through a short-lived
// one-time receipt on its own HTTPS origin. Never return a contact or log PII.
const respond=(code:number)=>new Response(null,{status:code})
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('')
Deno.serve(rejectOAuthClients(async req=>{
 if(req.method!=='POST')return respond(405)
 if(!req.body||!req.headers.get('content-type')?.startsWith('application/json'))return respond(400)
 try{
 const reader=req.body.getReader(),chunks:Uint8Array[]=[]
 let bytes=0
 while(true){const {value,done}=await reader.read();if(done)break
 bytes+=value.length;if(bytes>24000){await reader.cancel();return respond(413)}chunks.push(value)}
 const raw=await new Blob(chunks).text()
 const {request_id,inquiry,source}=JSON.parse(raw)
 if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request_id)||!inquiry||typeof inquiry.name!=='string'||!inquiry.name.trim()||Object.values(inquiry).some(v=>typeof v!=='string'))return respond(422)
 let rpc='anka_web_intake',params:Record<string,unknown>={request_id,inquiry}
 if(source){
 if(!['WhatsApp','Facebook','Instagram','LinkedIn','Referral','Email','Phone'].includes(source))return respond(400)
 const secret=Deno.env.get('INBOUND_'+source.toUpperCase()+'_TOKEN')
 if(!secret||secret.length<32||req.headers.get('authorization')!=='Bearer '+secret)return respond(403)
 rpc='anka_provider_intake';params={request_id,inquiry,channel:source}
 }else{
 const proof=req.headers.get('x-anka-receipt')||''
 if(!/^[a-f0-9]{64}$/.test(proof))return respond(403)
 const check=await fetch('https://ankasphere.com/wp-json/anka-inbound/v1/receipt/'+request_id,{method:'POST',headers:{'X-Anka-Receipt':proof},signal:AbortSignal.timeout(5000),redirect:'error'})
 if(!check.ok)return respond(403)
 const digest=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))
 if((await check.json()).digest!==digest)return respond(403)
 }
 const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
 const r=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/'+rpc,{method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},body:JSON.stringify(params),signal:AbortSignal.timeout(8000)})
 return respond(r.ok?204:503)
 }catch{return respond(503)}
}))
