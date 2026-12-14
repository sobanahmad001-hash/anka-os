import {createProjectFigmaConnect} from './handler.ts'
const equal=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
function fixture(overrides:any={}){
 const calls:any[]=[]
 const job={project_id:'project-a',organization_id:'org',actor_id:'actor',file_key:'FixtureA',binding_revision:3,verifier:'fixture-verifier'}
 const rpc=async(name:string,args:any)=>{calls.push({name,args});return overrides.rpc?overrides.rpc(name,args):{data:name==='claim_project_figma_authorization'?job:null,error:null}}
 const handler=createProjectFigmaConnect({env:k=>({SUPABASE_URL:'https://db.invalid',APP_URL:'https://app.invalid',FIGMA_OAUTH_CLIENT_ID:'id',FIGMA_OAUTH_CLIENT_SECRET:'secret'}[k]),createClient:()=>({rpc,auth:{getUser:async()=>({data:{user:overrides.noUser?null:{id:'actor'}}})}}),fetcher:async(input,init)=>{
   calls.push({url:String(input),body:String(init?.body),headers:Object.fromEntries(new Headers(init?.headers))})
   if(overrides.fetcher)return overrides.fetcher(input,init)
   return Response.json(String(input).includes('/oauth/token')?{access_token:'a',refresh_token:'r',user_id_string:'123',expires_in:3600}:{document:{type:'DOCUMENT'},version:'v1',name:'Fixture'})
 }})
 return {handler,calls}
}
Deno.test('start requires signed-in project manager and creates PKCE-bound state',async()=>{
 const {handler,calls}=fixture();const response=await handler(new Request('https://db.invalid/connect',{method:'POST',body:JSON.stringify({org:'org',project:'project-a',revision:3,file_url:'https://figma.com/design/FixtureA'})}))
 equal(response.status,200);const url=new URL((await response.json()).authorize_url)
 equal(url.searchParams.get('scope'),'file_content:read');equal(url.searchParams.get('code_challenge_method'),'S256')
 const saved=calls[0];equal(saved.args.p_project,'project-a');equal(saved.args.p_revision,3)
 if(saved.args.p_state===url.searchParams.get('state')||saved.args.p_state.length!==64)throw Error('State stored unhashed')
 equal((await fixture({noUser:true}).handler(new Request('https://db.invalid',{method:'POST',body:'{}'}))).status,401)
 equal((await fixture({rpc:()=>({error:{}})}).handler(new Request('https://db.invalid',{method:'POST',body:JSON.stringify({file_url:'https://figma.com/design/A'})}))).status,403)
})
Deno.test('callback claims once then exchanges PKCE and binds server-held project',async()=>{
 const {handler,calls}=fixture();const response=await handler(new Request('https://db.invalid?state=fixture&code=code&project=attacker'))
 const location=new URL(response.headers.get('Location')!);equal(location.pathname,'/sphere/workspace/projects/project-a');equal(location.searchParams.get('settingsView'),'connectors');equal(location.searchParams.get('figma'),'connected')
 equal(calls[0].name,'claim_project_figma_authorization');if(!calls[1].body.includes('code_verifier=fixture-verifier'))throw Error('Missing PKCE')
 equal(calls[3].name,'finish_project_figma_authorization');equal(calls[3].args.p_actor,'actor');equal(calls[3].args.p_revision,3)
 if(response.headers.get('Location')!.includes('code='))throw Error('Code leaked to app')
})
Deno.test('expired, cancelled, inaccessible and changed callbacks do not bind',async()=>{
 for(const [setup,query,outcome] of [
  [{rpc:()=>({error:{}})},'state=s&code=c','expired'],
  [{},'state=s&error=access_denied&code=c','cancelled'],
  [{fetcher:()=>new Response(null,{status:403})},'state=s&code=c','failed'],
  [{rpc:(n:string)=>n==='finish_project_figma_authorization'?{error:{}}:{data:{project_id:'project-a',organization_id:'org',actor_id:'actor',file_key:'FixtureA',verifier:'v'}}},'state=s&code=c','changed'],
 ] as any[]){const {handler}=fixture(setup);const result=await handler(new Request('https://db.invalid?'+query));equal(new URL(result.headers.get('Location')!).searchParams.get('figma'),outcome)}
 const {handler,calls}=fixture({fetcher:(u:string)=>String(u).includes('/oauth/token')?Response.json({access_token:'a',refresh_token:'r',user_id_string:'123',expires_in:3600}):new Response(null,{status:403})})
 equal(new URL((await handler(new Request('https://db.invalid?state=s&code=c'))).headers.get('Location')!).searchParams.get('figma'),'file-access')
 equal(calls.filter(c=>c.name==='finish_project_figma_authorization').length,0)
})
