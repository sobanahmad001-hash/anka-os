import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'

const compiled=await build({entryPoints:['supabase/functions/sphere-build-review/index.ts'],bundle:true,write:false,format:'esm',platform:'node'})
const {handle}=await import('data:text/javascript;base64,'+globalThis.Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
async function exercise(mode){
 const job=crypto.randomUUID(),token=crypto.randomUUID(),events=[]
 const model='gpt-6.1-sol'
 const rate={provider:'openai',model_id:model,verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,cached_input_usd_per_million:0.2,cache_write_usd_per_million:1,output_usd_per_million:4}
 const env={SUPABASE_URL:'https://fixture.test',SUPABASE_SERVICE_ROLE_KEY:'mock',CONTEXT_CHAT_PAID_EXECUTION_ENABLED:mode==='disabled'?'false':'true',ANKA_OPENAI_TEST:'test',N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([rate])}
 const send=async(url,opts)=>{
  const body=JSON.parse(opts.body)
  if(url==='https://api.openai.com/v1/responses'){
   events.push('send')
   assert.equal(body.model,model)
   assert.equal(body.store,false)
   if(mode==='timeout')throw Error('offline')
   return Response.json({model,id:'resp_test',status:'completed',service_tier:'default',output:[{type:'message',content:[{type:'output_text',text:'Review'}]}],usage:{input_tokens:30,output_tokens:10,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}}})
  }
  events.push(body.p_action)
  if(body.p_token!==token)throw Error('Invalid challenge')
  if(body.p_action==='open')return Response.json({status:'ready',key_name:'ANKA_OPENAI_TEST',model,prompt:'Approved layers'})
  if(body.p_action==='reserve'){
   assert.ok(body.p_input.maximum>70)
   return Response.json({status:mode==='limit'?'budget':'reserved'})
  }
  if(body.p_action==='settle')assert.equal(body.p_input.cost,70)
  return Response.json({})
 }
 const response=await handle(new Request('https://fixture.test',{method:'POST',body:JSON.stringify({job,token})}),k=>env[k],send)
 return [response.status,events]
}
test('website worker reserves before each call and settles verified usage',async()=>{
 assert.deepEqual(await exercise('ok'),[204,['open','reserve','send','settle']])
})
test('website worker stops at shared budget and guards unknown receipts',async()=>{
 assert.deepEqual(await exercise('limit'),[204,['open','reserve']])
 assert.deepEqual(await exercise('disabled'),[503,['open','reject']])
 assert.deepEqual(await exercise('timeout'),[503,['open','reserve','send','unknown']])
})
