import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {exchangeWordPressPair} from '../_shared/wordpressPairing.ts'
import {createPublicationInspection} from '../_shared/websitePublicationInspection.js'
import {projectAccessToken,figmaProjectFetch,projectFigmaFileKey} from '../_shared/projectFigmaAuthorization.ts'
import {googleAccessToken} from '../_shared/googleOAuthTokens.ts'
import {fetchBatch} from '../project-search-console/provider.ts'
import {matchPages} from '../_shared/sphereDesignIndex.js'
import {readDesignIndex,readDesignResponse} from '../_shared/sphereBrandSources.js'

const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers})
const env=(key:string)=>Deno.env.get(key)
const resolver=async(host:string)=>{
 const signal=AbortSignal.timeout(4000)
 const found=await Promise.allSettled([Deno.resolveDns(host,'A',{signal}),Deno.resolveDns(host,'AAAA',{signal})])
 signal.throwIfAborted()
 return found.flatMap(x=>x.status==='fulfilled'?x.value:[])
}
async function rpc(db:any,name:string,args:Record<string,unknown>={}){
 const r=await db.rpc(name,args)
 if(r.error)throw Error('Authorization or source changed.')
 return r.data
}
async function scan(admin:any,job:any,override?:string){
 const {org,project,actor,file,connection,revision,pages,generation}=job
 const target=override||file
 const grant=await admin.from('integration_connections').select('secret_name').eq('id',connection).eq('provider','figma').eq('organization_id',org).eq('status','verified').is('archived_at',null).eq('public_config->>file_key',file).single()
 if(grant.error||!grant.data)throw Error()
 const key=grant.data.secret_name
 if(key&&(override||!/^ANKA_FIGMA_[A-Z0-9_]+$/.test(key)||!env(key)))throw Error()
 const get=key?fetch:figmaProjectFetch(target,fetch,stale=>projectAccessToken(admin,{p_org:org,p_project:project,p_actor:actor,p_file:file,p_connection:connection},env,stale))
 async function readFile(params:Record<string,string>){
  const response=await get('https://api.figma.com/v1/files/'+target+'?'+new URLSearchParams(params),{headers:{'X-Figma-Token':key?env(key)!:'project-oauth'},redirect:'error',signal:AbortSignal.timeout(45000)})
  if(!response.ok)throw Error()
  const data=await readDesignResponse(response)
  if(data.document?.type!=='DOCUMENT'||!data.version||typeof data.name!=='string')throw Error()
  return data
 }
 if(override)return (await readFile({depth:'1'})).name
 const {version,catalog}=await readDesignIndex(job,readFile)
 const pairs:{id:string;desktop:string;mobile:string;issues:string[]}[]=matchPages(pages||[],catalog.frames)
 const matches=Object.fromEntries(pairs.filter(m=>!m.issues.length).map(m=>[m.id,{desktop:m.desktop,mobile:m.mobile,version}]))
 await rpc(admin,'sphere_save_index',{o:org,p:project,a:actor,rev:revision,file_id:file,ver:version,idx:{...catalog,matches},prior:generation})
}
async function sync(admin:any){
 const job=await rpc(admin,'sphere_delivery_job')
 if(!job)return 'idle'
 let state='check access',stage='credential'
 try{
  if(job.phase!=='done'){
   const token=await googleAccessToken(admin,job.connection,'google_search_console')
   for(let i=0;i<6&&job.phase!=='done';i++){
    stage='fetch'
    const rows=await fetchBatch(job.site,token,job.start_date,job.end_date,job.phase,job.cursor_offset)
    stage='commit'
    const phase=await rpc(admin,'commit_gsc_batch',{p_org:job.org,p_project:job.project_id,p_run:job.id,p_phase:job.phase,p_offset:job.cursor_offset,p_rows:rows})
    job.cursor_offset=phase===job.phase?job.cursor_offset+rows.length:0
    job.phase=phase
   }
  }
  state=job.phase==='done'?'done':'continue'
 }catch(error){
  const reconnect=stage==='credential'&&error instanceof Error&&error.message==='Google token refresh failed (invalid_grant)'
  console.warn(reconnect?'search_reconnect_required':'search_failed_'+stage)
  throw error
 }finally{await rpc(admin,'sphere_delivery_job',{job_id:job.lease,result_state:state})}
 return state
}
async function handle(req:Request){
 if(req.method==='OPTIONS')return new Response(null,{headers})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 try{
  const body=await req.json(),url=env('SUPABASE_URL')!
  const admin=createClient(url,env('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  if(body.action==='tick'){
   const key=req.headers.get('x-anka-website-worker')||''
   if(key.length<32||key.length>128||await rpc(admin,'website_tracking_machine_key',{p_key:key})!==true)return reply({error:'Worker required'},403)
   // Finish the Search lease before allocating a design tree. Failed
   // Google authorization must still allow independent Figma work.
   const [search]=await Promise.allSettled([sync(admin)])
   const [index]=await Promise.allSettled([rpc(admin,'sphere_index_job').then(job=>job?scan(admin,job):null)])
   if(index.status==='rejected')console.warn('design_index_failed')
   return reply({search:search.status,index:index.status},search.status==='fulfilled'&&index.status==='fulfilled'?200:502)
  }
  const auth=req.headers.get('Authorization')||''
  if(!auth.startsWith('Bearer '))return reply({error:'Sign in required'},401)
  const db=createClient(url,env('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:auth}},auth:{persistSession:false}})
  const {data:{user}}=await db.auth.getUser(auth.slice(7))
  if(!user)return reply({error:'Sign in required'},401)
  const p=body.project_id,a=user.id
  const info=await rpc(db,'sphere_delivery',{p_project:p}),o=info.org
  if(info.project!==p)return reply({error:'Project unavailable'},403)
  if(body.action==='pair'){
   const e=body.engagement_id
   if(!e||info.engagement!==e||body.organization_id!==o)return reply({error:'Engagement changed'},409)
   const options={env,resolver,fetcher:fetch}
   const creds=await exchangeWordPressPair({origin:body.base_url,projectId:p,code:body.code,verifier:body.verifier,mode:'production'},options)
   const remote=createPublicationInspection({project_publication:true,base_url:body.base_url,username:creds.username},{...options,applicationPassword:creds.applicationPassword})
   const identity=await remote.pairingIdentity()
   return reply({data:await rpc(admin,'sphere_finish_pair',{o,p,e,a,identity_data:identity,username_input:creds.username,password_input:creds.applicationPassword})})
  }
  const settings=await rpc(db,'work_figma_settings',{p_org:o,p_project:p})
  if(body.action==='use-default'){
   const source=await rpc(db,'sphere_figma_default',{o,p})
   if(!source||body.revision!==settings.revision)return reply({error:'Check the organization account and file.'},409)
   const target=projectFigmaFileKey(body.file_url)
   const label=await scan(admin,{...source,org:o,actor:a},target)
   await rpc(admin,'sphere_bind_default',{o,p,a,ref:source.connection,source_file:source.file,rev:body.revision,new_file:target,label})
   return reply({connected:true})
  }
  if(body.action!=='scan'||!settings.file||info.file!==settings.file.file_key)return reply({error:'Select a Figma file first.'},409)
  await scan(admin,{org:o,project:p,actor:a,file:info.file,connection:settings.file.id,revision:settings.revision,pages:info.pages,brand:info.brand,indexDepth:info.source?.catalog?.index_depth,generation:info.source?.generation||0})
  return reply({indexed:true})
 }catch{return reply({error:'Could not verify this project or its provider. Refresh the connection and retry.'},409)}
}
Deno.serve(rejectOAuthClients(handle,handle))
