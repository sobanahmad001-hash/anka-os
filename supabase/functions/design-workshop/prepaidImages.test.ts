import {generateMedia} from './mediaExecution.ts'
import {submitPrepaidStill} from './prepaidImages.ts'

const org='99999999-9999-4999-8999-999999999901',actor='99999999-9999-4999-8999-999999999902',operation='99999999-9999-4999-8999-999999999903'
const selection={organization_id:org,context:{kind:'private',id:'chat'},creative_brief_version_id:'brief-v',connector_connection_id:'c',provider:'higgsfield',model_id:'ideogram/v4.0',settings:{aspect_ratio:'1:1',rendering_speed:'DEFAULT'},output_count:1,input_versions:[],prompt_checksum:'0'.repeat(64)}
const input={creative_brief_id:'brief',selection,operation_key:operation,acceptance:{generate:true,provider_prepaid:true}}
async function fixture(owner=true){
 const prompt='A square registered wordmark concept',hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(prompt))),b=>b.toString(16).padStart(2,'0')).join('')
 let job:any=null,submits=0
 const calls:string[]=[]
 const admin={organizationId:org,rpc:async(name:string,args:any)=>{
  calls.push(name)
  if(name==='prepare_design_media_request')return {data:{creative_brief_id:'brief',prompt,request:{...args.p_request,prompt_checksum:hash}}}
  if(name==='owner_uses_prepaid_design_images')return {data:owner}
  if(name==='claim_design_media_generation'){
   if(args.p_quote!==null)throw Error('Unrequested quote')
   if(job)return {data:{...job,must_not_submit:true}}
   job={id:'j',claim_id:'c',operation_key:operation,status:'claimed',request:args.p_request}
   return {data:job}
  }
  if(name==='reject_prepaid_design_image'){job={...job,status:'provider_failed',provider_receipt:{kind:'prepaid_rejection',http_status:args.p_status}};return {data:job}}
  throw Error('Unexpected RPC '+name)
 }}
 const deps={credential:async()=>'fixture:only',fetch:async()=>{submits++;return new Response(null,{status:402})}}
 return {admin,deps,calls,submits:()=>submits}
}
Deno.test('accepted owner still has no quoted rate or reservation; provider refusal and retry stay on one operation',async()=>{
 const f=await fixture()
 const first=await generateMedia(f.admin,input,actor,f.deps)
 const retry=await generateMedia(f.admin,input,actor,f.deps)
 if(first.provider_message!=='Higgsfield reported insufficient API balance.'||retry.id!==first.id||f.submits()!==1)throw Error('Original provider refusal lost')
})
Deno.test('prepaid generation denies a nonowner before any outbound request',async()=>{
 const f=await fixture(false)
 let denied=false;try{await generateMedia(f.admin,input,actor,f.deps)}catch{denied=true}
 if(!denied||f.submits()!==0||f.calls.includes('claim_design_media_generation'))throw Error('Owner required')
})
Deno.test('prepaid logo models use their exact schema and return only the validated original receipt',async()=>{
 for(const [model,settings] of [['ideogram/v4.0',{aspect_ratio:'1:1',rendering_speed:'DEFAULT'}],['recraft/v4.1/text-to-image',{resolution:'1k',aspect_ratio:'1:1',output_format:'png'}]] as const){
  const receipt=await submitPrepaidStill({...selection,model_id:model,settings},'A wordmark concept',null,'fixture:only',async(url,opts)=>{
   if(url!=='https://api.higgsfield.ai/'+model||opts?.redirect!=='error'||JSON.parse(String(opts?.body)).aspect_ratio!=='1:1')throw Error('Wrong call')
   return Response.json({status:'queued',request_id:'original',status_url:'https://api.higgsfield.ai/requests/original/status'})
  })
  if(!('state' in receipt)||receipt.state!=='pending'||receipt.requestId!=='original')throw Error('Original receipt required')
 }
})
