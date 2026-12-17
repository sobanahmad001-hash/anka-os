import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {selectFreshPipelineRate,measuredPipelineTokenCost} from '../_shared/n6PipelineCost.ts'
import {salesRequestBody} from '../sales-research/providerRequest.js'
import {livePage} from './page.ts'
import {identifySite,candidatesFor,searchRules} from './discovery.js'
import {findings,citedAnswer} from './observations.js'
import {companySite} from '../sales-owner-research/evidence.js'
import {reportFor,target} from './matches.js'
import {routineSearchCeiling,searchOptions,searchPrice,searchResult,diagnostic,flexCapacityDelay,capacityNotice} from './search.js'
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
  if(error||!user)return reply({error:'Sales access required.'},403)
  const actor=user.id
  const body=await req.json()
  const {prospect,contact,method}=body
  const owner_workspace=user.app_metadata.workspace_scope!=='sales'
  if(owner_workspace){
   if(user.app_metadata.workspace_scope||(!contact&&body.action!=='balance'))return reply({error:'Sales access required.'},403)
   const client=createClient(url,key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY'),{global:{headers:{Authorization:auth}},auth:{persistSession:false}})
   const {data:allowed}=await client.rpc('sales_admin',{org})
   if(allowed!==true)return reply({error:'Sales access required.'},403)
  }
  let replace=body.replace
  const candidate=body.candidate?companySite(body.candidate):undefined
  if(body.candidate&&(!candidate||!contact||method!=='site'||body.action==='balance'))return reply({error:'Use a public business website.'},400)
  const prepare=body.action==='prepare'
  if(prepare&&(!contact||method!=='site'||replace))return reply({error:'Contact website required.'},400)
  // Never forward CRM activity, internal notes or a chat transcript.
  const question=contact&&method==='search'&&typeof body.question==='string'?body.question.trim().slice(0,600):''
  const scratch=body.site?companySite(body.site):undefined
  const lookup=body.lookup?{company:String(body.lookup.company||'').trim(),city:String(body.lookup.city||'').trim(),
   main_phone:String(body.lookup.phone||'').trim()||undefined}:undefined
  if(lookup&&(!/^[\p{L}\d &'.(),-]{2,100}$/u.test(lookup.company)||!/^[\p{L} .,'-]{2,70}$/u.test(lookup.city)||
    (lookup.main_phone&&!/^[+()\d .-]{7,22}$/.test(lookup.main_phone))))return reply({error:'Check public business details.'},400)
  if(!['site','search'].includes(method)||!['latest','run','prepare','balance','recent','matched'].includes(body.action)||
     [prospect,contact,scratch,lookup].filter(Boolean).length!==(body.action==='balance'?0:1)||body.site&&!scratch)
   return reply({error:'Choose one accessible record or a public company website.'},400)
  const request=crypto.randomUUID()
  const chat_hash=question?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(question.toLowerCase()))),v=>v.toString(16).padStart(2,'0')).join(''):undefined
  async function service(op:string,fields:Record<string,unknown>={}){
   const {data,error}=await admin.rpc('sales_web_service',{org,actor,op,input:{prospect,contact,method,site:scratch,lookup,replace,request,chat_hash,owner_workspace,candidate,...fields}})
   if(error)throw Error('Sales access or record changed.')
   return data
  }
  if(body.action==='balance')return reply(await service('balance'))
  if(body.action==='matched')return contact&&method==='search'?reply(await service('matched')):reply({error:'Choose a contact.'},400)
  if(body.action==='recent'&&contact&&method==='search')return reply(await service('recent'))
  if(body.action==='recent')return reply({error:'Choose a contact.'},400)
  if(question&&body.action==='run'&&!replace){
   const prior=await service('latest')
   if(prior.id){
    if(prior.outcome!=='failed'&&Date.parse(prior.started)>Date.now()-7*86400000)return reply(prior)
    replace=prior.id
   }
  }
  // Identity, contact access, cache key and reservation lock all come from the service.
  if(prepare){
   const last=await service('latest')
   if(last.id){
    const hours=last.outcome==='unreadable'||last.outcome==='failed'?24:168
    if(last.outcome==='pending'||last.report?.version===4&&Date.parse(last.started)>Date.now()-hours*3600000)return reply(last)
    replace=last.id
   }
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
  const lead=check.fields
  const priorSite=contact&&!lead.website?(await service('matched'))?.report?.discovered:null
  const saved=companySite(lead.website||priorSite)
  let site=candidate||saved
  const byName=!!question&&typeof lead.company==='string'&&lead.company.trim().length>=3&&!lead.company.includes('@')
  if(!site&&(method==='site'||!lead.company||(!byName&&!(lead.phone||lead.address||lead.city))))return reply({outcome:'needs_identity'})
  let roots:string[]=[]
  let discovered:string|null=null
  let links:string[]=[],candidates:unknown[]=[],actual:number|null=0
  let answer=null
  let failed=false,waitMinutes=0
  let detail:ReturnType<typeof diagnostic>|undefined
  if(method==='search'){
   if(body.action!=='run')return reply({error:'Search request required.'},400)
  const {data:policy}=await admin.from('sales_research_provider').select('connection_id').eq('organization_id',org).single()
  if(!policy)return reply({error:'Sales provider unavailable. No request dispatched.'},409)
  const {data:connector}=await admin.from('integration_connections').select('provider,status,last_check_status,secret_name,public_config').eq('organization_id',org).eq('id',policy.connection_id).is('archived_at',null).single()
  const model=connector?.public_config?.model_id
  if(connector?.provider!=='openai'||connector.status!=='verified'||connector.last_check_status!=='passed'||model!=='gpt-6.1-sol')
   return reply({error:'Verified Sales Sol connection required.'},409)
  const credential=connector.secret_name?Deno.env.get(connector.secret_name):null
  if(!credential)return reply({error:'Sales Sol credential unavailable.'},409)
  const pricing=(id:string)=>selectFreshPipelineRate(Deno.env.get('N6_OPENAI_MODEL_PRICING_JSON'),id,new Date(),'openai',Deno.env.get('N6_OPENAI_APPROVED_MODELS_PRICING_JSON'))
   let rate,ceiling,standard=false
   try{
    rate=pricing('gpt-6-luna')
    ceiling=routineSearchCeiling(rate)
    standard=!!ceiling
   }catch{/* Use the existing bounded Sol path only if the routine catalog is unavailable. */}
   if(!standard){
    try{rate=pricing(model);ceiling=searchPrice(rate)}catch{return reply({outcome:'pricing'})}
   }
   if(!rate||!ceiling)return reply({outcome:'pricing'})

   const payload=searchOptions(salesRequestBody,rate.model_id,{...lead,website:site})
   if(standard)payload.service_tier='default'
   if(question){
    payload.instructions=searchRules(lead.industry)
    const context=await service('recent')
    const previous=context?.report?.answer?.text
    const website=await service('latest',{method:'site'})
    const evidence=website.report?.checks?.slice(0,4)
    payload.input=JSON.stringify({business:{...lead,website:site},question,evidence,previous:previous?.slice(0,650)})
   }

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
    if(question&&!failed){
     answer=citedAnswer(raw,search.links)
     roots=candidatesFor([...(answer?.sources||[]),...search.links])
    }
   }catch(e){failed=true;detail??=diagnostic(e instanceof Error&&e.name==='TimeoutError'?'timeout':'transport',null,null)}
  }else{
   const reserved=await service('reserve',{key:check.key})
   if(!reserved.dispatch)return reply(reserved)
  }
  let outcome='failed',report:Record<string,unknown>={}
  try{
   // A CRM phone is for local identity matching only. Never add it to the provider prompt.
   if(contact&&!lead.phone){
    const {data:row}=await admin.from('sales_records').select('details').eq('id',contact).eq('organization_id',org).eq('kind','contact').eq('archived',false).maybeSingle()
    if(row?.details?.phone)lead.phone=row.details.phone
   }
   const read=(u:string)=>livePage(u).catch(()=>null)
   let home=site?await read(site):null
   if(contact&&(candidate||!site&&question)){
    const options=home?[home]:(await Promise.all(roots.map(read))).filter(p=>p!==null)
    discovered=identifySite(lead,options)
    if(discovered){
     site=discovered
     lead.website=discovered
     home=options.find(p=>companySite(p.url)===site)||null
    }else{
     // A name-only result remains a candidate even when the model is confident.
     links=candidate?[candidate]:roots
     answer=null
     site=null
     home=null
    }
   }else if(site)lead.website=site
   const root=home?.url||site
   const related=prepare?(home?.about||[]).slice(0,4):root?[...home?.about||[],...['/about-us/','/about/','/contact/'].map(p=>new URL(p,root).href)]:[]
   const urls=contact&&!site?[]:Array.from(new Set([...links.filter(u=>target(u,site)),...related])).filter(u=>u!==home?.url).slice(0,7)
   const extra=await Promise.all(urls.map(read))
   const pages=[...new Map([home,...extra].filter(p=>p!==null).map(p=>[p.url,p])).values()]
   const base=reportFor(lead,pages,candidates,links)
   const checks=findings(pages,base.pages)
   if(links.length>0)links=links.slice(0,5)
   if(scratch&&home){
    for(const item of home.found)checks.push({...item,url:home.url,date:home.date,basis:'Provided website'})
   }
   const unconfirmed=!!(contact&&!site&&(candidate||question)&&links.length)
   if(!discovered&&priorSite&&base.pages.some((p:{basis:string})=>['Main phone','Street and city'].includes(p.basis)))discovered=priorSite
   report={...base,version:4,checks,discovered,unconfirmed,...(question?{question,answer}:{})}
   outcome=failed?'failed':answer?'complete':unconfirmed?'review':!pages.length?'unreadable':checks.length||report.owner||report.pitch?'complete':'review'
  }catch{failed=true}
  if(method==='site')report.version=4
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
