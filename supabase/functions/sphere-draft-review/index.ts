import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {boundedResponse,publicAddress,sha} from '../_shared/websiteStaging.js'
import {uuid,stagingOrigin} from '../_shared/websiteStagingContracts.js'

// This is a queue consumer. The caller cannot choose any URL, headers, fields,
// operation or content. No preview or provider diagnostics leave in the response.
Deno.serve(rejectOAuthClients(async req=>{
 const key=req.headers.get('x-anka-website-worker')||''
 if(req.method!=='POST'||key.length<32||key.length>128)return new Response(null,{status:403})
 const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
 const auth=await admin.rpc('website_tracking_machine_key',{p_key:key})
 if(auth.error||auth.data!==true)return new Response(null,{status:403})
 const {job}=await req.json()
 if(!uuid(job))return new Response(null,{status:400})
 const {data:t,error}=await admin.rpc('sphere_render_worker',{job})
 if(error||!t)return new Response(null,{status:409})
 try{
  const origin=stagingOrigin(t.origin),a=t.authority,scope=a.scope
  const allow=JSON.parse(Deno.env.get('WEBSITE_PUBLICATION_ALLOWED_ORIGINS')||'[]')
  const suffix=await sha(new TextEncoder().encode(scope.project_id+':production'))
  if(!Array.isArray(allow)||!allow.includes(origin)||!uuid(scope.project_id)||!uuid(a.page_id)||!uuid(a.site_id)||
    !Number.isSafeInteger(a.post_id)||a.post_id<=0||t.username!=='anka_pair_'+suffix.slice(0,32)||
    !/^[a-zA-Z0-9]{24}$/.test(t.password)||![t.version,t.digest].every(x=>/^[a-f0-9]{64}$/.test(x)))throw Error()
  const host=new URL(origin).hostname,signal=AbortSignal.timeout(4500)
  const records=await Promise.allSettled([Deno.resolveDns(host,'A',{signal}),Deno.resolveDns(host,'AAAA',{signal})])
  const addresses=records.flatMap(x=>x.status==='fulfilled'?x.value:[])
  if(signal.aborted||!addresses.length||!addresses.every(publicAddress))throw Error()
  const r=await fetch(origin+'/wp-json/anka-publish/v1/private-draft',{method:'POST',redirect:'error',
    headers:{Authorization:'Basic '+btoa(t.username+':'+t.password),'Content-Type':'application/json'},
    signal:AbortSignal.timeout(30000),body:JSON.stringify({authority:a,operation:'figma_preview',
      command:{scope,expected_version:t.version,blocks_sha256:t.digest}})})
  if(!r.ok||!r.headers.get('content-type')?.includes('application/json')||!r.headers.get('cache-control')?.includes('no-store'))throw Error()
  const d=JSON.parse(await boundedResponse(r,650000))
  if(d.origin!==origin||d.site_id!==a.site_id||d.post_id!==a.post_id||d.version!==t.version||
     d.blocks_sha256!==t.digest||!d.scope||Object.entries(scope).some(([k,v])=>d.scope[k]!==v)||
     typeof d.html!=='string'||!d.html.startsWith('<!doctype html>')||new TextEncoder().encode(d.html).length>320000)throw Error()
  const result=await admin.rpc('sphere_render_worker',{job,rendered:d.html})
  if(result.error)throw Error()
  return new Response(null,{status:204})
 }catch{
  await admin.rpc('sphere_render_worker',{job,rendered:''})
  return new Response(null,{status:409})
 }
}))
