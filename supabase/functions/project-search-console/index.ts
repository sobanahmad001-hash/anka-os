import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {googleAccessToken} from '../_shared/googleOAuthTokens.ts'
import {dateWindow,fetchBatch} from './provider.ts'
import {inspectUrl} from './inspection.ts'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'}
function safeGoogleError(error:unknown){
 const message=error instanceof Error?error.message:''
 if(message==='Google token refresh failed (invalid_grant)')return 'Google requires new consent. Reconnect Google for this project.'
 if(message.startsWith('Google token refresh failed (invalid_client'))return 'Google could not verify the application credentials. Contact an organization administrator.'
 if(message==='Verified Google connector credential is unavailable')return 'The saved credential is unavailable. Reconnect Google for this project.'
 if(/^(Google returned HTTP|Search Console property access|Google did not confirm)/.test(message))return message
 return 'Google authorization or reporting is unavailable. Check the project connection and try again.'
}
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers})
async function handle(req:Request){

 if(req.method==='OPTIONS')return new Response(null,{headers})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 const auth=req.headers.get('Authorization')
 if(!auth?.startsWith('Bearer '))return reply({error:'Sign in required'},401)
 try{
  const url=Deno.env.get('SUPABASE_URL')!, db=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:auth}}})
  const body=await req.json(),{org,project,binding}=body
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  if(body.action==='check'){
   const readSettings=()=>db.rpc('gsc_settings',{p_org:org,p_project:project})
   const first=await readSettings(),configured=first.data
   if(first.error||!configured?.account?.connection||!configured.site||!configured.binding||configured.binding!==binding||configured.revision!==body.revision)return reply({error:'The project binding or permission changed. Reload Website connectors.'},403)
   const token=await googleAccessToken(admin,configured.account.connection,'google_search_console')
   const {start,end}=dateWindow()
   const rows=await fetchBatch(configured.site,token,start,end,'pages',0)
   const next=await readSettings()
   if(next.error||next.data?.binding!==binding||next.data?.revision!==configured.revision||next.data?.site!==configured.site||next.data?.account?.connection!==configured.account.connection)return reply({error:'The project connection changed during the Google read. Reload Website connectors.'},409)
   return reply({site:configured.site,start,end,rows:rows.length,read_at:new Date().toISOString()})
  }
  if(body.action==='inspect'){
   const args={p_org:org,p_project:project,p_page:body.page}
   const {data:scope,error}=await db.rpc('website_index_inspection_scope',args)
   if(error||!scope)return reply({error:'Project management and an active exact Search Console binding are required.'},403)
   let result
   try{const token=await googleAccessToken(admin,scope.connection,'google_search_console');result=await inspectUrl(scope.site,scope.url,token)}
   catch(error){result={state:'failed',error:safeGoogleError(error)}}
   const check=await db.rpc('website_index_inspection_scope',args)
   if(check.error||JSON.stringify(check.data)!==JSON.stringify(scope))return reply({error:'Page, permission or property changed. Reopen the page.'},409)
   const saved=await admin.rpc('commit_website_index_inspection',{...args,p_scope:scope,p_result:result})
   if(saved.error)return reply({error:'Inspection was not saved because the page or binding changed.'},409)
   return reply({state:result.state})
  }
  if(body.action==='bind'){
   const {data:settings}=await db.rpc('gsc_settings',{p_org:org,p_project:project})
   if(settings?.revision!==body.revision||!settings?.choices.some((c:{connection:string,site:string})=>c.connection===body.connection&&c.site===body.site))return reply({error:'Property unavailable'},403)
   const token=await googleAccessToken(admin,body.connection,'google_search_console')
   const res=await fetch('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(body.site),{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)})
   if(!res.ok)return reply({error:'Google denied property access'},403)
   const site=await res.json()
   if(site.siteUrl!==body.site||!['siteOwner','siteFullUser','siteRestrictedUser'].includes(site.permissionLevel))return reply({error:'Property access unverified'},403)
   const saved=await db.rpc('gsc_bind',{p_org:org,p_project:project,p_connection:body.connection,p_site:body.site,p_revision:body.revision})
   return saved.error?reply({error:'Binding changed'},409):reply(saved.data)
  }
  const {data:job,error}=await db.rpc('gsc_import_progress',{p_org:org,p_project:project,p_binding:binding,p_end:dateWindow().end})
  if(error||!job)return reply({error:'Project management and an active, authorized Website property binding are required.'},403)
  if(job.phase==='done')return reply({phase:'done'})
  const token=await googleAccessToken(admin,job.connection,'google_search_console')
  const rows=await fetchBatch(job.site,token,job.start_date,job.end_date,job.phase,job.cursor_offset)
  const saved=await admin.rpc('commit_gsc_batch',{p_org:org,p_project:project,p_run:job.id,p_phase:job.phase,p_offset:job.cursor_offset,p_rows:rows})
  if(saved.error)return reply({error:'Batch was not confirmed. Check the property binding and resume.'},409)
  return reply({phase:saved.data})
 }catch(e){return reply({error:safeGoogleError(e)},503)}
}
Deno.serve(rejectOAuthClients(handle,async req=>{
 const b=await req.clone().json().catch(()=>null)
 if(!b||!['check','bind',undefined].includes(b.action))return reply({error:'Use project connections.'},403)
 return handle(req)
}))
