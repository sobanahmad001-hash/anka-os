import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {selectFreshPipelineRate,measuredPipelineTokenCost} from '../_shared/n6PipelineCost.ts'
import {salesRequestBody} from '../sales-research/providerRequest.js'
import {livePage} from '../sales-owner-research/livePage.ts'
import {companySite} from '../sales-owner-research/evidence.js'
import {reportFor,target} from './matches.js'
import {searchOptions,searchPrice,searchResult,diagnostic,flexCapacityDelay,capacityNotice} from './search.js'
const org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'}
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers})
function key(name:string,fallback:string){const raw=Deno.env.get(name);return (raw?JSON.parse(raw).default:'')||Deno.env.get(fallback)||''}

export async function handler(req:Request){
 if(req.method==='OPTIONS')return reply({})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 try{
  const auth=req.headers.get('Authorization')||'',url=Deno.env.get('SUPABASE_URL')!
  if(!/^Bearer \S+$/i.test(auth))return reply({error:'Sign in again.'},401)
  const admin=createClient(url,key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}})
  const {data:{user},error}=await admin.auth.getUser(auth.slice(7))
  if(error||user?.app_metadata.workspace_scope!=='sales')return reply({error:'Sales manager required.'},403)
  const actor=user.id
  const body=await req.json()
  const {prospect,contact,method,replace}=body
  const scratch=body.site?companySite(body.site):undefined
  const lookup=body.lookup?{company:String(body.lookup.company||'').trim(),city:String(body.lookup.city||'').trim(),
   main_phone:String(body.lookup.phone||'').trim()||undefined}:undefined
  if(lookup&&(!/^[\p{L}\d &'.(),-]{2,100}$/u.test(lookup.company)||!/^[\p{L} .,'-]{2,70}$/u.test(lookup.city)||
    (lookup.main_phone&&!/^[+()\d .-]{7,22}$/.test(lookup.main_phone))))return reply({error:'Check public business details.'},400)
  if(!['site','search'].includes(method)||![ 'latest','run' ].includes(body.action)||
     [prospect,contact,scratch,lookup].filter(Boolean).length!==1||body.site&&!scratch)
   return reply({error:'Choose one accessible record or a public company website.'},400)
  const request=crypto.randomUUID()
  async function service(op:string,fields:Record<string,unknown>={}){
   const {data,error}=await admin.rpc('sales_web_service',{org,actor,op,input:{prospect,contact,method,site:scratch,lookup,replace,request,...fields}})
   if(error)throw Error('Sales access or record changed.')
   return data
  }
  let previousMinutes=0
  if(method==='search'&&replace&&body.action==='run'){
   const last=await service('latest')
   if(last.id!==replace)return reply(last)
   if(last.outcome==='failed'&&last.actual===0&&last.report?.flexWait){
    if(last.report.flexWait.retryAt>Date.now())return reply(last)
    previousMinutes=last.report.flexWait.minutes
   }
  }
  const check=await service(body.action==='latest'?'latest':'inspect')
  if(check.outcome)return reply(check)
  const lead=check.fields,site=companySite(lead.website)
  if(!site&&(method==='site'||!lead.company||!(lead.phone||lead.address||lead.city)))return reply({outcome:'needs_identity'})
  let links:string[]=[],candidates:unknown[]=[],actual:number|null=0
  let failed=false,waitMinutes=0
  let detail:ReturnType<typeof diagnostic>|undefined
  if(method==='search'){
   if(body.confirm!==true)return reply({error:'Confirm this one search.'},400)
  const {data:policy}=await admin.from('sales_research_provider').select('connection_id').eq('organization_id',org).single()
  if(!policy)return reply({error:'Sales provider unavailable. No request dispatched.'},409)
  const {data:connector}=await admin.from('integration_connections').select('provider,status,last_check_status,secret_name,public_config').eq('organization_id',org).eq('id',policy.connection_id).is('archived_at',null).single()
  const model=connector?.public_config?.model_id
  if(connector?.provider!=='openai'||connector.status!=='verified'||connector.last_check_status!=='passed'||model!=='gpt-6.1-sol')
   return reply({error:'Verified Sales Sol connection required.'},409)
  const credential=connector.secret_name?Deno.env.get(connector.secret_name):null
  if(!credential)return reply({error:'Sales Sol credential unavailable.'},409)
  const rate=selectFreshPipelineRate(Deno.env.get('N6_OPENAI_MODEL_PRICING_JSON'),model,new Date(),'openai',Deno.env.get('N6_OPENAI_APPROVED_MODELS_PRICING_JSON'))

   const payload=searchOptions(salesRequestBody,model,{...lead,website:site})
   const ceiling=searchPrice(rate)
   if(!ceiling)return reply({outcome:'pricing'})
   const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)))),v=>v.toString(16).padStart(2,'0')).join('')
   const reserved=await service('reserve',{key:check.key,connection:policy.connection_id,ceiling,fingerprint})
   if(!reserved.dispatch)return reply(reserved)
   actual=null
   try{
    const res=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(70000),body:JSON.stringify(payload)})
    const raw=await res.json().catch(()=>null)
    detail=diagnostic(!res.ok?'provider_http':!raw?'invalid_response':'parse',res,raw)
    if(!res.ok||!raw){
     waitMinutes=flexCapacityDelay(payload.service_tier,res.status,raw,previousMinutes)
     if(waitMinutes)actual=0
     throw Error('Search did not complete')
    }
    const search=searchResult(raw,rate,measuredPipelineTokenCost)
    actual=search.actual
    failed=search.failed
    detail=search.issue?diagnostic(search.issue,res,raw):undefined
    links=search.links.map((u:string)=>target(u,site)).filter((u):u is string=>u!==null).slice(0,5)
    if(!site){
     for(const u of search.links){
      if(links.length>=5)break
      const origin=companySite(u)
      if(origin&&target(u,origin)&&!links.includes(u))links.push(u)
     }
    }
    candidates=search.candidates
   }catch(e){failed=true;detail??=diagnostic(e instanceof Error&&e.name==='TimeoutError'?'timeout':'transport',null,null)}
  }else{
   const reserved=await service('reserve',{key:check.key})
   if(!reserved.dispatch)return reply(reserved)
  }
  let outcome='failed',report:Record<string,unknown>={}
  try{
   const read=(u:string)=>livePage(u).catch(()=>null)
   const home=site?await read(site):null
   const root=home?.url||site
   const related=root?[...home?.about||[],...['/about-us/','/about/','/contact/'].map(p=>new URL(p,root).href)]:[]
   const urls=Array.from(new Set([...links.filter(u=>target(u,site)),...related])).filter(u=>u!==home?.url).slice(0,7)
   const extra=await Promise.all(urls.map(read))
   const pages=[...new Map([home,...extra].filter(p=>p!==null).map(p=>[p.url,p])).values()]
   report=reportFor(lead,pages,candidates,links)
   outcome=failed?'failed':!pages.length?'unreadable':report.owner||report.pitch?'complete':'review'
  }catch{failed=true}
  if(detail){
   console.warn('Sales web search diagnostic',JSON.stringify(detail))
   const reason=typeof report.reason==='string'?report.reason:''
   report={...report,diagnostic:detail,reason:reason+' Search check · '+[detail.stage,detail.http,detail.code,detail.field||detail.hint].filter(Boolean).join(' · ')}
  }
  if(waitMinutes){
   const {reason,...flexWait}=capacityNotice(waitMinutes)
   report={...report,flexWait,reason:reason+' '+(report.reason||'')}
  }
  await service('finish',{actual,outcome:actual===null?'charge_unknown':outcome,report})
  return reply(await service('latest'))
 }catch{return reply({error:'Check current access and saved progress. No automatic retry.'},409)}
}
if(import.meta.main)Deno.serve(rejectOAuthClients(handler))
