import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'

// Execute the actual handler with local dependencies only. No external I/O.
const source=readFileSync(new URL('../../supabase/functions/marketing-delivery/index.ts',import.meta.url),'utf8')
const guard=readFileSync(new URL('../../supabase/functions/_shared/oauthBoundary.ts',import.meta.url),'utf8')
const guardModule={exports:{}}
new Function('module','exports',transformSync(guard,{loader:'ts',format:'cjs'}).code)(guardModule,guardModule.exports)
const {code}=transformSync(source,{
  loader:'ts',format:'cjs',define:{'import.meta.main':'true'},
})
const request={team:true,org:crypto.randomUUID(),project:crypto.randomUUID(),kind:'project_task',card:crypto.randomUUID(),
  id:crypto.randomUUID(),revision:3,action:'schedule'}
const actor=crypto.randomUUID()

test('approved team image comes from the assignment; altered bytes and private job references never reach the provider',async()=>{
  for(const condition of ['valid','wrong hash','private bucket','mismatched activity','already scheduled','revoked']){
    const attempts=[],finishes=[]
    const blob=new Blob([new Uint8Array([137,80,78,71,13,10,26,10,1])],{type:'image/png'})
    const image={bucket:condition==='private bucket'?'design-generated-media':'work-card-files',path:'retained-design',
      checksum:condition==='wrong hash'?'0'.repeat(64):Buffer.from(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).toString('hex'),
      byte_length:blob.size,mime_type:blob.type}
    const client={
      auth:{getUser:async()=>({data:{user:{id:actor}}})},
      rpc:async(name,args)=>{
        if(condition==='revoked')return {error:{code:'42501'}}
        assert.equal(name,'team_marketing_delivery')
        assert.equal(args.p_card,request.card)
        if(!args.p_action)return {data:{org:request.org,delivery:{id:condition==='mismatched activity'?'other':request.id}}}
        assert.equal(args.p_action,'begin')
        assert.deepEqual(args.p_input,{id:request.id,revision:3})
        return {data:condition==='already scheduled'?{state:'scheduled'}:{state:'reserved',claim:'claim'}}
      },
    }
    const admin={
      rpc:async(name,args)=>{
        if(name==='finish_marketing_facebook_delivery'){
          finishes.push(args)
          return {data:null}
        }
        assert.equal(name,'team_facebook_context')
        assert.equal(args.p_actor,actor)
        assert.equal(args.p_claim,'claim')
        return {data:{image,caption:'Signed off',mode:'automatic',page_id:'12',due_at:'2027-02-01T00:00:00Z'}}
      },
      storage:{from(bucket){
        assert.equal(bucket,'work-card-files')
        return {download:async path=>({data:path===image.path?blob:null})}
      }},
    }
    const modules={
      '../_shared/oauthBoundary.ts':guardModule.exports,
      'npm:@supabase/supabase-js@2.112.4':{createClient:(_,key)=>key==='SUPABASE_PUBLISHABLE_KEYS'?client:admin},
      '../_shared/googleOAuthTokens.ts':{namedKey:k=>k,decryptSecret:async()=>'fixture'},
      './facebook.js':{scheduleFacebook:async input=>{attempts.push(input);return {state:'scheduled',remoteId:'12_678'}}},
    }
    const mod={exports:{}}
    let endpoint
    const Deno={serve(fn){endpoint=fn},env:{get:key=>key==='META_TOKEN_ENCRYPTION_KEY'?'x'.repeat(32):undefined}}
    new Function('require','module','exports','Deno','fetch',code)(name=>modules[name],mod,mod.exports,Deno,()=>{throw Error('Network disabled')})
    const token='header.'+btoa(JSON.stringify({role:'anka_design_only',app_metadata:{workspace_scope:'design'}}))+'.fixture'
    const run=patch=>endpoint(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer '+token},
      body:JSON.stringify({...request,...patch})}))
    for(const patch of [{team:false},{action:'connect'},{action:'disconnect'}])assert.equal((await run(patch)).status,403)
    if(condition==='revoked')assert.equal((await run({action:'verify'})).status,403)
    const res=await run({caption:'unapproved',path:'unsafe'})
    if(condition==='revoked')assert.equal(res.status,403)
    else if(condition==='mismatched activity')assert.equal(res.status,409)
    else assert.equal(res.status,200)
    assert.equal(attempts.length,condition==='valid'?1:0)
    if(condition==='valid'){
      assert.equal(attempts[0].caption,'Signed off')
      assert.equal(attempts[0].image,blob)
      assert.equal(finishes[0].p_state,'scheduled')
    }else if(['private bucket','wrong hash'].includes(condition)){
      assert.equal(finishes[0].p_state,'planned')
    }else assert.equal(finishes.length,0)
  }
})
