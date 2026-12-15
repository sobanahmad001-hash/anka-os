import {handle} from './index.ts'

const job='00000000-0000-4000-8000-000000000001'
const token='00000000-0000-4000-8000-000000000002'
const model='gpt-6-luna'
async function fixture(mode:string,check=false) {
 const seen:string[]=[]
 const env:Record<string,string>={
  SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'service-test',
  CONTEXT_CHAT_PAID_EXECUTION_ENABLED:mode==='disabled'?'false':'true',
  ANKA_OPENAI_TEST:'fake-credential', N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([{
   provider:'openai',model_id:model,verified_at:new Date(Date.now()-(mode==='stale'?32*86400000:1)).toISOString(),
   source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,
   cached_input_usd_per_million:1,cache_write_usd_per_million:1,output_usd_per_million:1
  }])
 }
 const fake=(async(url:RequestInfo|URL,options?:RequestInit)=>{
  const body=JSON.parse(String(options?.body))
  if(check){
   if(url!=='https://example.test/rest/v1/rpc/sphere_prep_check')throw Error('Probe called a different route')
   if(body.p_action==='open')return Response.json({status:'check',key_name:mode==='missing'?'ANKA_OPENAI_MISSING':'ANKA_OPENAI_TEST',model})
   if(body.p_action!=='finish'||Object.keys(body.p_input).length!==1)throw Error('Unexpected callback')
   seen.push(body.p_input.status)
   return Response.json({status:'ok'})
  }
  if(url==='https://api.openai.com/v1/responses'){
   seen.push('provider')
   if(JSON.stringify(options).includes('service-test')||body.store!==false||body.tools.length)throw Error('Invalid request')
   if(mode==='timeout')throw Error('Connection lost')
   return Response.json({id:'response-test',model,status:'completed',service_tier:'default',
    output:[{type:'message',content:[{type:'output_text',text:'{"copy":"Test"}'}]}],
    usage:{input_tokens:90,output_tokens:10,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}}})
  }
  if(url!=='https://example.test/rest/v1/rpc/sphere_prep_worker'||JSON.stringify(options).includes('fake-credential'))throw Error('Invalid backend request')
  seen.push(body.p_action)
  if(body.p_action==='open')return Response.json({status:'open',owner:job,key_name:'ANKA_OPENAI_TEST',model,prompt:'Approved context'})
  if(body.p_action==='claim')return Response.json({status:mode==='blocked'?'blocked':'claimed',claim:job})
  if(body.p_action==='finish'&&body.p_input.cost!==100)throw Error('Unexpected price')
  return Response.json({status:'ok'})
 }) as typeof fetch
 const request=new Request('https://example.test',{method:'POST',body:JSON.stringify({job,check,token:mode==='invalid'?'':token})})
 const response=await handle(request,k=>env[k],fake)
 if(await response.text())throw Error('Worker response should be empty')
 return seen.join(',')
}

for(const [mode,sequence] of [
 ['success','open,claim,provider,finish'],['disabled','open,reject'],['stale','open,reject'],
 ['blocked','open,claim'],['timeout','open,claim,provider,unknown'],['invalid',''],
])Deno.test('Sphere draft worker · '+mode,async()=>{
 const actual=await fixture(mode)
 if(actual!==sequence)throw Error('Unexpected execution path '+actual)
})

for(const [mode,status] of [['success','configured'],['missing','credential'],['stale','pricing'],['disabled','disabled']])
 Deno.test('Sphere no-cost configuration check · '+mode,async()=>{
  if(await fixture(mode,true)!==status)throw Error('Unexpected configuration result')
 })
