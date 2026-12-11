import { handler } from './index.ts'

Deno.test('Manager-only Hunter account check and one confirmed lookup', async () => {
 const original=globalThis.fetch
 const keys=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_ANON_KEY']
 const old=keys.map(k=>Deno.env.get(k))
 const key='fake-key-for-tests'
 let calls=0, allowed=false, saved=false, reserved=false
 try{
  keys.forEach((k,i)=>Deno.env.set(k,i?'fake-only':'https://example.invalid'))
  globalThis.fetch=async (input,init)=>{
   const req=new Request(input,init)
   const url=new URL(req.url)
   if(url.pathname==='/auth/v1/user')return Response.json({id:'manager',app_metadata:{workspace_scope:'sales'}})
   if(url.pathname.endsWith('/sales_hunter_service')){
    const {op,actor}=await req.json()
    if(!allowed||actor!=='manager')return Response.json({message:'denied'},{status:403})
    if(op==='account')return Response.json({key})
    if(op==='reserve')reserved=true
    if(op==='preview')return Response.json({kind:'verify',person:{public_email:'test@example.invalid'}})
    return Response.json({})
   }
   if(url.pathname.endsWith('/sales_prospect_action')){
    const {items}=await req.json()
    saved=items[0].verified_email==='test@example.invalid'&&!items[0].owner
    return Response.json({changed:1})
   }
   if(url.hostname!=='api.hunter.io'||url.href.includes(key)||req.headers.get('X-API-KEY')!==key)throw Error('Unexpected credential handling')
   if(url.pathname==='/v2/account')return Response.json({data:{requests:{credits:{remaining:50}}}})
   if(!reserved||url.pathname!=='/v2/email-verifier')throw Error('Unexpected dispatch')
   calls++
   return Response.json({data:{status:'valid'}})
  }
  async function send(action:string,extra={}) {
   const response=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer simulated'},body:JSON.stringify({action,id:'example',revision:1,...extra})}))
   const data=await response.json()
   if(JSON.stringify(data).includes(key))throw Error('key leaked')
   return data
  }
  if(!(await send('check')).error)throw Error('agent reached account')
  allowed=true
  if(!(await send('connect',{key})).connected||calls)throw Error('account')
  const confirmed=await send('preview')
  if(confirmed.cost!==0.5||calls||!(await send('run')).error)throw Error('confirmation missing')
  const r=await send('run',{confirmed})
  if(!saved||Number(calls)!==1||r.outcome!=='verified email saved')throw Error('incorrect verified result')
 }finally{
  globalThis.fetch=original
  keys.forEach((k,i)=>old[i]===undefined?Deno.env.delete(k):Deno.env.set(k,old[i]!))
 }
})

Deno.test('Scoped Apify verification checks authorization before a single read and saves only after success',async()=>{
 const original=globalThis.fetch
 const vars=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY']
 const prior=vars.map(k=>Deno.env.get(k))
 let status=403, manager=false, failStorage=false, reads=0, writes=0
 const token='synthetic-only-token'
 try{
  Deno.env.set(vars[0],'https://example.invalid')
  Deno.env.set(vars[1],'fake-only')
  globalThis.fetch=async(input,init)=>{
   const req=new Request(input,init)
   const url=new URL(req.url)
   if(url.pathname==='/auth/v1/user')return Response.json({id:'fixture',app_metadata:{workspace_scope:'sales'}})
   if(url.pathname.endsWith('/sales_apify_service')){
    const body=await req.json()
    if(!manager)return Response.json({message:'denied'},{status:403})
    if(body.op==='status')return Response.json({connected:false})
    if(body.op!=='connect'||body.input.token!==token)throw Error('Unexpected operation')
    writes++
    return failStorage?Response.json({message:token},{status:500}):Response.json({connected:true})
   }
   if(req.method!=='GET'||req.url!=='https://api.apify.com/v2/actors/nwua9Gu5YrADL7ZDj/runs?limit=1')throw Error('Unexpected provider request')
   reads++
   return status===200?Response.json({data:{items:[]}}):new Response(token,{status})
  }
  async function attempt(expected:number){
   const r=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer simulated'},body:JSON.stringify({action:'apify_connect',token})}))
   if(r.status!==expected||(await r.text()).includes(token))throw Error('Unexpected or unsafe response')
  }
  await attempt(409)
  if(reads||writes)throw Error('Manager authorization bypass')
  manager=true
  await attempt(403)
  if(writes)throw Error('Unverified key stored')
  status=200;failStorage=true
  await attempt(503)
  failStorage=false
  await attempt(200)
  if(Number(reads)!==3||Number(writes)!==2)throw Error('Unexpected retry')
 }finally{
  globalThis.fetch=original
  vars.forEach((k,i)=>prior[i]===undefined?Deno.env.delete(k):Deno.env.set(k,prior[i]!))
 }
})
