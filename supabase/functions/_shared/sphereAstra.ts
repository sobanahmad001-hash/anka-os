import {selectFreshPipelineRate,type PipelineModelRate} from './n6PipelineCost.ts'
import {requireAutomaticTextModel} from './openaiModelPolicy.js'
export const ASTRA='gpt-6.3-astra'
export const SOL='gpt-6.1-sol'
export function creativeModel(id:string){return id===ASTRA||id===SOL}
export function requireSpherePreparation(id:string){
  if(id!==ASTRA)requireAutomaticTextModel(id)
}

// Standard USD per million tokens, checked against the OpenAI pricing table.
// Keep the same freshness window as the operator's catalog. Deployments can
// supersede this release snapshot with a verified rate in either catalog.
const releaseRate:PipelineModelRate={provider:'openai',model_id:ASTRA,verified_at:'2026-12-17T00:00:00Z',
  source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:8,
  cached_input_usd_per_million:.4,cache_write_usd_per_million:10,output_usd_per_million:40}
export function sphereRate(raw:string|undefined,model:string,extra?:string,now=new Date()){
  if(model!==ASTRA)return selectFreshPipelineRate(raw,model,now,'openai',extra)
  const configured=[raw,extra].flatMap(value=>{
    if(!value)return []
    const parsed=JSON.parse(value)
    if(!Array.isArray(parsed))throw Error('Invalid pricing catalog')
    return parsed.filter(row=>row?.model_id===ASTRA)
  })
  return selectFreshPipelineRate(JSON.stringify(configured.length?configured:[releaseRate]),model,now)
}

type Route={effort:'medium'|'high';output:number}
export function sphereRoute(message:string,flags:{research?:boolean;design?:boolean;analysis?:boolean;branding?:boolean;draft?:boolean}={}):Route{
  const task=message.split(/\n(?:Reference data only|The following is reference data)/i)[0]
  if(flags.design||/\b(strateg(y|ies|ic)|guidelines|identity system|creative directions|marketing plan|full proposal|brand book|sitemap|keyword map|detailed report)\b/i.test(task))
    return {effort:'high',output:16384}
  if(flags.research||flags.branding||flags.analysis||flags.draft||/\b(design|write|draft|copy|homepage|landing page|campaign|audit|brief|layout|logo|creative|concept|analyze|analyse|research|review|wordpress|figma|positioning|seo|brand|article|rewrite)\b/i.test(task))
    return {effort:'high',output:8192}
  return {effort:'medium',output:4096}
}
export function sphereRequest(request:{url:string;init:RequestInit},route:Route){
  const body=JSON.parse(String(request.init.body))
  if(body.model!==ASTRA||body.service_tier!=='default')throw Error('Expected standard Astra response')
  return {...request,init:{...request.init,body:JSON.stringify({...body,reasoning:{effort:route.effort},max_output_tokens:route.output})}}
}
export function sphereCeiling(price:PipelineModelRate,inputTokens:number,output:number){
  if(!Number.isSafeInteger(inputTokens)||inputTokens<1||!Number.isSafeInteger(output)||output<1||output>16384)throw Error('Invalid Sphere usage bound')
  const rate=Math.max(price.input_usd_per_million,price.cached_input_usd_per_million,price.cache_write_usd_per_million??0)
  const long=inputTokens>272000
  const ceiling=Math.ceil(inputTokens*rate*(long?2:1)+output*price.output_usd_per_million*(long?1.5:1))
  if(!Number.isSafeInteger(ceiling)||ceiling<=0)throw Error('Invalid Sphere cost ceiling')
  return ceiling
}
export function effectiveRate(price:PipelineModelRate,inputTokens:number){
  if(price.model_id!==ASTRA||inputTokens<=272000)return price
  return {...price,input_usd_per_million:price.input_usd_per_million*2,cached_input_usd_per_million:price.cached_input_usd_per_million*2,
    cache_write_usd_per_million:(price.cache_write_usd_per_million??0)*2,output_usd_per_million:price.output_usd_per_million*1.5}
}

// Run only on an administrator-requested challenge. No generation or customer data.
export async function verifyAstraAccess(key:string,send:typeof fetch){
  const response=await send('https://api.openai.com/v1/models/'+ASTRA,{
    method:'GET',headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(10000)})
  return response.ok&&(await response.json()).id===ASTRA
}
