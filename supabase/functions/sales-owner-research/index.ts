import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {selectFreshPipelineRate,conservativePipelineCeiling,measuredPipelineTokenCost} from '../_shared/n6PipelineCost.ts'
import {salesRequestBody} from '../sales-research/providerRequest.js'
import {livePage} from './livePage.ts'
import {companySite,excerpts,rules,adjudicate} from './evidence.js'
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
  const {prospect,revision,retry}=await req.json()
  const request=crypto.randomUUID()
  async function service(op:string,data:Record<string,unknown>={}){
   const r=await admin.rpc('sales_owner_service',{org,actor,op,input:{prospect,revision,retry,request,...data}})
   if(r.error)throw Error('Service unavailable')
   return r.data
  }
  const lead=await service('inspect')
  if(lead.outcome)return reply(lead)
  const site=companySite(lead.website)
  if(!site)return reply(await service('skip',{outcome:'missing_site',evidence:{}}))
  const home=await livePage(site).catch(()=>null)
  const targets=home?.about?.length?home.about.slice(0,2):[new URL('/about-us/',home?.url||site).href,new URL('/about/',home?.url||site).href]
  const extra=await Promise.all(targets.map(path=>livePage(path).catch(()=>null)))
  const pages=[...new Map([home,...extra].filter(p=>p!==null).map(p=>[p.url,p])).values()]
  const evidence={pages:pages.map(({url,date})=>({url,date}))}
  const fragments=excerpts(pages)
  if(!pages.length||!fragments.length)return reply(await service('skip',{outcome:pages.length?'no_signal':'unreadable',evidence}))
  const {data:policy}=await admin.from('sales_research_provider').select('connection_id').eq('organization_id',org).single()
  if(!policy)return reply({error:'Sales provider unavailable. No request dispatched.'},409)
  const {data:connector}=await admin.from('integration_connections').select('provider,status,last_check_status,secret_name,public_config').eq('organization_id',org).eq('id',policy.connection_id).is('archived_at',null).single()
  const model=connector?.public_config?.model_id
  if(connector?.provider!=='openai'||connector.status!=='verified'||connector.last_check_status!=='passed'||model!=='gpt-6.1-sol')
   return reply({error:'Verified Sales Sol connection required.'},409)
  const credential=connector.secret_name?Deno.env.get(connector.secret_name):null
  if(!credential)return reply({error:'Sales Sol credential unavailable.'},409)
  const rate=selectFreshPipelineRate(Deno.env.get('N6_OPENAI_MODEL_PRICING_JSON'),model,new Date(),'openai',Deno.env.get('N6_OPENAI_APPROVED_MODELS_PRICING_JSON'))
  const payload=salesRequestBody(model,JSON.stringify({company:lead.company,city:lead.city,site,fragments}),rules)
  payload.max_output_tokens=320
  const ceiling=conservativePipelineCeiling(rules+payload.input,rate,payload.max_output_tokens)
  const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)))),v=>v.toString(16).padStart(2,'0')).join('')
  const reserve=await service('reserve',{connection:policy.connection_id,ceiling,fingerprint,evidence})
  if(!reserve.dispatch)return reply(reserve)
  let actual:number|null=null
  let result:Record<string,unknown>
  try{
   const res=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(60000),body:JSON.stringify(payload)})
   if(!res.ok)throw Error('Unconfirmed provider charge')
   const raw=await res.json()
   actual=measuredPipelineTokenCost(raw.usage,rate)
   const answer=JSON.parse((raw.output||[]).flatMap((o:{content?:Array<{text?:string}>})=>o.content||[]).map((p:{text?:string})=>p.text||'').join(''))
   result=adjudicate(answer,pages,fragments)
  }catch{result={outcome:actual===null?'charge_unknown':'failed'}}
  return reply(await service('finish',{actual,outcome:result.outcome,evidence:{...evidence,...result}}))
 }catch{return reply({error:'Owner research paused. Refresh progress before resuming. Pending requests will not be repeated.'},409)}
}
if(import.meta.main)Deno.serve(rejectOAuthClients(handler))
