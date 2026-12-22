import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {createHash,webcrypto} from 'node:crypto'

test('inbound rejects unapproved app sessions and requires a verified site receipt before intake',async()=>{
 const result=buildSync({entryPoints:[new URL('../../supabase/functions/anka-inbound/index.ts',import.meta.url).pathname],
  write:false,bundle:true,format:'iife',platform:'browser'})
 const id='00000000-0000-4000-8000-000000000002'
 const body=JSON.stringify({request_id:id,inquiry:{name:'Example',email:'test@example.test',service:'Site',timeline:'May'}})
 const calls=[]
 let handler,verified=false
 const request=async(url,opts)=>{
  if(url.startsWith('https://ankasphere.com/')){
   assert.ok(url.endsWith('/'+id))
   return Response.json({digest:verified?createHash('sha256').update(body).digest('hex'):'missing'})
  }
  assert.equal(url,'https://example.test/rest/v1/rpc/anka_web_intake')
  calls.push(JSON.parse(opts.body))
  return Response.json(true)
 }
 new Function('Deno','fetch','crypto',result.outputFiles[0].text)({serve:h=>{handler=h},env:{get:k=>k==='SUPABASE_URL'?'https://example.test':'fixture'}},request,webcrypto)
 const send=claims=>handler(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json','X-Anka-Receipt':'a'.repeat(64),...(claims?{Authorization:'Bearer x.'+btoa(JSON.stringify(claims))+'.y'}:{})},body}))
 assert.equal((await send({client_id:'other'})).status,403)
 assert.equal((await send({role:'anka_design_only'})).status,403)
 assert.equal((await send()).status,403)
 assert.equal(calls.length,0)
 verified=true
 assert.equal((await send()).status,204)
 assert.deepEqual(calls,[JSON.parse(body)])
})
