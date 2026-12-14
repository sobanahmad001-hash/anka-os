import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {observeTrackedPage} from '../_shared/observeTrackedPage.ts'
import {pinSite,readPinned} from '../website-discovery/publicSite.ts'
import {inspectMarkup} from './inspect.js'
import {inspectPageSitemap} from './sitemap.js'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers})
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)
export async function handle(req:Request){
 if(req.method==='OPTIONS')return new Response(null,{headers})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 try{
  const body=await req.json(),url=Deno.env.get('SUPABASE_URL')!
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
  const tick=body.action==='tick'
  let actor:string|null=null
  if(tick){
   const key=req.headers.get('x-anka-website-worker')||''
   if(key.length<32||key.length>128)return reply({error:'Worker required'},401)
   const check=await admin.rpc('website_tracking_machine_key',{p_key:key})
   if(check.error||check.data!==true)return reply({error:'Worker required'},401)
  }else{
   if(body.action!=='audit'||![body.org,body.project,body.page].every(uuid))return reply({error:'Choose a saved page.'},400)
   const user=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:req.headers.get('authorization')||''}}})
   const identity=await user.auth.getUser()
   if(identity.error||!identity.data.user)return reply({error:'Sign in required.'},401)
   actor=identity.data.user.id
   const access=await user.rpc('website_page_index',{p_org:body.org,p_project:body.project,p_page:body.page})
   if(access.error||!access.data?.items?.some((r:{id:string})=>r.id===body.page))return reply({error:'Page unavailable.'},403)
  }
  async function run(){
   const {data:job,error}=await admin.rpc('claim_page_seo_audit',{p_org:tick?null:body.org,p_project:tick?null:body.project,p_page:tick?null:body.page,p_actor:actor})
   if(error)return {error:'A project administrator must run this audit.'}
   if(!job)return {error:'Check the HTTPS page address or retry in one minute.'}
   let analysis:ReturnType<typeof inspectMarkup>|null=null
   const snapshot=await observeTrackedPage(job.url,{pin:pinSite,read:async(u,ip,timeout)=>{
    const response=await readPinned(u,ip,timeout)
    if(response.status===200&&response.type.toLowerCase().includes('html')&&u.pathname!=='/robots.txt')analysis=inspectMarkup(response.text,u.href)
    return response
   }})
   const sitemap = snapshot.state==='observed' ? await inspectPageSitemap(job.url,{pin:pinSite,read:readPinned}) : null
   const result={...snapshot,analysis:snapshot.state==='observed'?analysis:null,sitemap}
   const saved=await admin.rpc('finish_page_seo_audit',{p_project:job.project,p_page:job.page,p_claim:job.claim,p_snapshot:result})
   if(saved.error||saved.data!==true)return {error:'The page or permissions changed. Reopen the page.'}
   return {state:snapshot.state}
  }
  if(tick)return reply({jobs:await Promise.all(Array.from({length:3},run))})
  const result=await run()
  return reply(result,result.error?409:200)
 }catch{return reply({error:'The audit could not finish. Refresh the page to check its status.'},503)}
}
if(import.meta.main)Deno.serve(rejectOAuthClients(handle))
