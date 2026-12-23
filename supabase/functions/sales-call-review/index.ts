import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {conservativePipelineCeiling,measuredPipelineTokenCost,selectFreshPipelineRate} from '../_shared/n6PipelineCost.ts'
import {salesRequestBody} from '../sales-research/providerRequest.js'
import {processReview,instructions} from './review.js'

const env=(key:string)=>Deno.env.get(key)
const reply=(status:number)=>new Response(null,{status})
function pricing(model:string){
 return selectFreshPipelineRate(env('N6_OPENAI_MODEL_PRICING_JSON'),model,new Date(),'openai',env('N6_OPENAI_APPROVED_MODELS_PRICING_JSON'))
}
Deno.serve(rejectOAuthClients(async req=>{
 // Pricing readiness only. No database reads or AI request.
 if(req.method==='GET'){
  try{pricing('gpt-6.1-sol');return reply(204)}catch{return reply(503)}
 }
 if(req.method!=='POST')return reply(405)
 try{
  const {ticket}=await req.json()
  if(typeof ticket!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ticket))return reply(403)
  const db=createClient(env('SUPABASE_URL')!,env('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  async function work(op:string,p:object={}){
   const {data,error}=await db.rpc('sales_call_review_worker',{op,p:{...p,ticket}})
   if(error)throw Error('Review unavailable')
   return data
  }
  const job=await work('take')
  if(!job)return reply(403)
  try{
   const {data:c}=await db.from('integration_connections').select('provider,status,last_check_status,secret_name,public_config')
    .eq('organization_id',job.org).eq('id',job.connection).is('archived_at',null).single()
   const model=c?.public_config?.model_id
   if(c?.provider!=='openai'||model!=='gpt-6.1-sol'||c.status!=='verified'||c.last_check_status!=='passed'||!c.secret_name)
    throw Error('Provider unavailable')
   const key=env(c.secret_name)
   if(!key)throw Error('Provider unavailable')
   const rate=pricing(model)
   let body:ReturnType<typeof salesRequestBody>
   await processReview(job,{
    reserve:async(text:string)=>{
     body=salesRequestBody(model,text,instructions)
     const ceiling=conservativePipelineCeiling(body.instructions+body.input,rate,900)
     return await work('reserve',{ceiling,connection:job.connection})===true
    },
    generate:async()=>{
     const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      redirect:'error',signal:AbortSignal.timeout(60000),body:JSON.stringify(body)})
     if(!response.ok)throw Error('AI unavailable')
     const raw=await response.json()
     const actual=measuredPipelineTokenCost(raw.usage,rate)
     const text=(raw.output||[]).flatMap((m:{content?:{text?:string}[]})=>m.content||[]).map((s:{text?:string})=>s.text||'').join('')
     try{return {actual,output:JSON.parse(text)}}catch{return {actual,output:null}}
    },
    finish:(result:object)=>work('finish',result)
   })
   return reply(204)
  }catch{
   await work('unavailable')
   return reply(503)
  }
 }catch{return reply(503)}
}))
