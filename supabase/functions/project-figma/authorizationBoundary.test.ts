// Execute the actual shared handler with fixture clients. No Figma/Supabase calls.
const equal=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
Deno.test('actual shared handler rejects stale binding/source and changed membership before attaching',async()=>{
 const globals=globalThis as any,originalFetch=fetch,calls:any[]=[]
 let handler:any,version='v2',denied=false
 const settings={revision:4,file:{id:'connection',file_key:'FixtureA'}}
 const client={auth:{getUser:async()=>({data:{user:{id:'verified-actor'}}})},rpc:async(name:string,args:any)=>{
   calls.push({name,args})
   if(name==='work_figma_settings')return {data:settings}
   if(name==='project_figma_token')return denied?{error:{}}:{data:{access_token:'fixture',revision:1}}
   if(name==='attach_work_figma_frame')return {data:'attachment'}
   throw Error('Unexpected RPC '+name)
 },from:()=>{const query:any={select:()=>query,eq:()=>query,is:()=>query,maybeSingle:async()=>({data:{secret_name:null}})};return query}}
 globals.__figmaFixtureClient=()=>client;globals.__figmaFixtureServe=(fn:any)=>{handler=fn};globals.__figmaFixtureEnv=()=>undefined
 globalThis.fetch=async()=>{calls.push({provider:true});return Response.json({name:'Fixture',version,document:{type:'DOCUMENT',children:[{id:'1:0',type:'CANVAS',name:'Page',children:[{id:'1:2',type:'FRAME',name:'Hero'}]}]}})}
 try{
   const url=new URL('./index.ts',import.meta.url)
   let source=await Deno.readTextFile(url)
   source=source.replace(/import \{ createClient \} from 'npm:[^']+'/, 'const createClient=globalThis.__figmaFixtureClient')
     .replace(/from '(\.\.?\/[^']+)'/g,(_m,path)=>"from '"+new URL(path,url).href+"'")
     .replace('Deno.serve(', 'globalThis.__figmaFixtureServe(').replaceAll('Deno.env.get(', 'globalThis.__figmaFixtureEnv(')
   await import('data:application/typescript;base64,'+btoa(source))
   const request=(revision=4,sourceVersion='v1')=>new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({org:'org',project:'project',revision,version:sourceVersion,action:'attach',node:'1:2',cardKind:'page',cardId:'card'})})
   equal((await handler(request(3))).status,409);equal(calls.filter(c=>c.provider).length,0)
   equal((await handler(request())).status,409);equal(calls.filter(c=>c.name==='attach_work_figma_frame').length,0)
   equal(calls.find(c=>c.name==='project_figma_token').args.p_actor,'verified-actor')
   denied=true;const providerCalls=calls.filter(c=>c.provider).length
   equal((await handler(request())).status,502);equal(calls.filter(c=>c.provider).length,providerCalls)
   denied=false;version='v1';equal((await handler(request())).status,200)
   equal(calls.filter(c=>c.name==='attach_work_figma_frame').length,1)
 }finally{
   globalThis.fetch=originalFetch;delete globals.__figmaFixtureClient;delete globals.__figmaFixtureServe;delete globals.__figmaFixtureEnv
 }
})
