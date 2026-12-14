import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {timingSafeEqual} from 'node:crypto'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {boundedResponse,publicAddress} from '../_shared/websiteStaging.js'
import {stagingOrigin,uuid} from '../_shared/websiteStagingContracts.js'

type Json=Record<string,any>
type Dependencies={
  env:(key:string)=>string|undefined
  clients:(token:string)=>{user:any;admin:any}
  resolve:(host:string)=>Promise<string[]>
  fetcher:typeof fetch
}
const options={auth:{persistSession:false,autoRefreshToken:false}}
const dependencies:Dependencies={
  env:key=>Deno.env.get(key), fetcher:fetch,
  clients:token=>{
    const origin=Deno.env.get('SUPABASE_URL')!
    return {user:createClient(origin,Deno.env.get('SUPABASE_ANON_KEY')!,{...options,global:{headers:{Authorization:token}}}),
      admin:createClient(origin,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,options)}
  },
  resolve:async host=>(await Promise.allSettled([Deno.resolveDns(host,'A'),Deno.resolveDns(host,'AAAA')]))
    .flatMap(r=>r.status==='fulfilled'?r.value:[])
}
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info',
  'Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'}
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers})
const validKeys=(body:Json,keys:string[])=>body&&Object.keys(body).length===keys.length&&keys.every(key=>Object.hasOwn(body,key))
async function rpc(client:any,name:string,args:Json) {
  const result=await client.rpc(name,args)
  if(result.error||!result.data)throw Error('Project source or destination changed')
  return result.data
}
async function relayAuthorized(key:string|null,expected?:string) {
  if(!expected||!key||!/^[a-f0-9]{64}$/.test(expected)||!/^[a-f0-9]{64}$/.test(key))return false
  const hashes=await Promise.all([key,expected].map(value=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))))
  return timingSafeEqual(new Uint8Array(hashes[0]),new Uint8Array(hashes[1]))
}
export async function handle(req:Request,deps:Dependencies=dependencies) {
  if(req.method==='OPTIONS')return new Response(null,{headers})
  if(req.method!=='POST')return respond({error:'POST required'},405)
  try{
    const token=req.headers.get('Authorization')||''
    if(!token.startsWith('Bearer '))return respond({error:'Sign in required'},401)
    const {user,admin}=deps.clients(token)
    const auth=await user.auth.getUser()
    const actor=auth.data.user?.id
    if(auth.error||!uuid(actor))return respond({error:'Sign in required'},401)
    const relay=await relayAuthorized(req.headers.get('X-Anka-Draft-Relay'),deps.env('ANKA_PAIRED_DRAFT_RELAY_KEY'))
    const b=JSON.parse(await boundedResponse(new Response(req.body),relay?17_000_000:4_096))
    const base=['action','org','project','page','version','target']
    const create=b.action==='bootstrap'
    if(!validKeys(b,[...base,...(create?['confirmed','origin','path']:['operation','approval','command'])])||
       ![b.org,b.project,b.page,b.version,b.target].every(uuid))return respond({error:'Choose an exact page and connected site.'},400)
    if(!create && (!relay||b.action!=='relay'||!uuid(b.approval)||
      !['read','read_media','import_media','save','figma_preview'].includes(b.operation)))return respond({error:'Signed-in draft renderer required.'},403)
    const args={p_org:b.org,p_project:b.project,p_page:b.page,p_version:b.version}
    const server={...args,p_actor:actor,p_target:b.target}
    let grant:Json|undefined
    if(!create){
      const source=await rpc(user,'website_figma_execution_source',{...args,p_approval:b.approval})
      grant=source.grant as Json
      if(grant.paired_target!==b.target||grant.draft_only!==true)return respond({error:'Current private draft approval required.'},403)
    }
    const target=await rpc(admin,'resolve_paired_page_draft',server)
    const origin=stagingOrigin(target.origin), a=target.authority
    if(create){
      if(!deps.env('ANKA_PAIRED_DRAFT_RELAY_KEY')?.match(/^[a-f0-9]{64}$/))return respond({error:'The private draft service needs configuration.'},503)
      if(b.confirmed!==true||b.origin!==origin||b.path!==a.path)return respond({error:'Confirm the exact site and page path.'},409)
    }else if(grant!.target_id!==target.draft_id||grant!.site_id!==a.site_id||grant!.post_id!==a.post_id||
      Object.keys(b.command?.scope||{}).length!==4 || Object.entries(a.scope).some(([k,v])=>b.command.scope[k]!==v)){
      return respond({error:'The original private draft or its Work card changed.'},409)
    }
    const allowed=JSON.parse(deps.env('WEBSITE_PUBLICATION_ALLOWED_ORIGINS')||'[]')
    if(!Array.isArray(allowed)||!allowed.includes(origin)||a.page_id!==b.page||a.scope.project_id!==b.project||
      a.scope.organization_id!==b.org || target.username!=='anka_pair_'+await pairedSuffix(b.project)||
      !/^[A-Za-z0-9]{24}$/.test(target.password))throw Error('Unverified project connection')
    const addresses=await deps.resolve(new URL(origin).hostname)
    if(!addresses.length||!addresses.every(publicAddress))throw Error('Unsupported destination')
    const response=await deps.fetcher(origin+'/wp-json/anka-publish/v1/private-draft',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(30_000),headers:{Authorization:'Basic '+btoa(target.username+':'+target.password),'Content-Type':'application/json'},
      body:JSON.stringify({authority:a,operation:create?'bootstrap':b.operation,command:create?null:b.command})})
    if(!response.ok||!response.headers.get('Content-Type')?.includes('application/json')||!response.headers.get('Cache-Control')?.includes('no-store')){
      await response.body?.cancel()
      return respond({error:'WordPress could not confirm the private draft. Check the project connector and draft receiver, then reopen this card.'},409)
    }
    const result=JSON.parse(await boundedResponse(response,650_000))
    if(!create){
      if(result.origin!==origin||result.site_id!==a.site_id||result.post_id!==a.post_id||
         !result.scope||Object.entries(a.scope).some(([key,value])=>result.scope[key]!==value))throw Error('Result belongs to another draft')
      return respond(result)
    }
    return respond(await rpc(admin,'record_paired_page_draft',{...server,p_receipt:result}))
  }catch{return respond({error:'The page, approved design or private WordPress destination could not be verified. Reopen its Work card.'},409)}
}
async function pairedSuffix(project:string){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(project+':production'))
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('').slice(0,32)
}
if(import.meta.main)Deno.serve(rejectOAuthClients(req=>handle(req)))
