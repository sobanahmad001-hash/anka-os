import {projectFigmaFileKey,oauthSettings,exchangeFigmaToken,figmaProjectFetch,projectAccessToken} from './projectFigmaAuthorization.ts'
const equal=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
async function rejects(fn:()=>unknown){try{await fn()}catch{return}throw Error('Expected rejection')}
const env=(k:string)=>({FIGMA_OAUTH_CLIENT_ID:'fixture-id',FIGMA_OAUTH_CLIENT_SECRET:'fixture-secret',SUPABASE_URL:'https://fixture.invalid'}[k])

Deno.test('file binding accepts only HTTPS Figma design URLs',async()=>{
  for(const kind of ['design','file','proto'])equal(projectFigmaFileKey(`https://www.figma.com/${kind}/FixtureA/name?node-id=1-2`),'FixtureA')
  for(const value of ['https://figma.com.evil.invalid/design/A','https://user@figma.com/design/A','http://figma.com/design/A','https://figma.com:444/design/A','https://figma.com/design/A%2FB','https://figma.com/files/A'])await rejects(()=>projectFigmaFileKey(value))
  await rejects(()=>oauthSettings(()=>undefined))
})
Deno.test('code exchange and reusable refresh use separate Figma endpoints without redirects',async()=>{
  const calls:any[]=[]
  const fetcher:typeof fetch=async(input,init)=>{calls.push({url:String(input),body:String(init?.body),auth:new Headers(init?.headers).get('Authorization'),redirect:init?.redirect});return Response.json({access_token:'fixture',expires_in:3600,refresh_token:'refresh',user_id_string:'123'})}
  await exchangeFigmaToken(oauthSettings(env),{code:'code',code_verifier:'verifier',grant_type:'authorization_code'},fetcher)
  await exchangeFigmaToken(oauthSettings(env),{refresh_token:'refresh'},fetcher)
  equal(calls.map(c=>c.url),['https://api.figma.com/v1/oauth/token','https://api.figma.com/v1/oauth/refresh'])
  equal(calls[0].auth,'Basic '+btoa('fixture-id:fixture-secret'));equal(calls[0].redirect,'error')
  if(!calls[0].body.includes('code_verifier=verifier'))throw Error('Missing PKCE')
  for(const token of [{access_token:'x',expires_in:0},{access_token:'x',expires_in:3600,refresh_token:'r'},{access_token:'x',expires_in:3600,refresh_token:'r',user_id_string:'<bad>'}])await rejects(()=>exchangeFigmaToken(oauthSettings(env),{code:'c'},async()=>Response.json(token)))
})
Deno.test('OAuth is restricted to GET metadata/export for exact bound file',async()=>{
  let calls=0,tokens=0
  const fetcher=figmaProjectFetch('FixtureA',async()=>{calls++;return new Response()},async()=>{tokens++;return {access_token:'fixture',revision:1}})
  for(const url of ['https://evil.invalid/v1/files/FixtureA','https://api.figma.com/v1/files/FixtureB','https://api.figma.com/v1/files/FixtureA/comments','https://u:p@api.figma.com/v1/files/FixtureA'])await rejects(()=>fetcher(url,{headers:{'X-Figma-Token':'marker'}}))
  await rejects(()=>fetcher('https://api.figma.com/v1/files/FixtureA',{method:'POST',headers:{'X-Figma-Token':'marker'}}))
  await rejects(()=>fetcher('https://cdn.figma.com/a',{headers:{Authorization:'Bearer wrong'}}))
  equal([calls,tokens],[0,0])
})
Deno.test('401 refresh retries once, 403 never refreshes, CDN receives no credentials',async()=>{
  const seen:any[]=[],leases:any[]=[]
  const wrapped=figmaProjectFetch('FixtureA',async(input,init)=>{seen.push({url:String(input),headers:Object.fromEntries(new Headers(init?.headers)),redirect:init?.redirect});return new Response(null,{status:seen.length===1?401:200})},async stale=>{leases.push(stale??null);return {access_token:stale?'new':'old',revision:stale?2:1}})
  await wrapped(new Request('https://api.figma.com/v1/images/FixtureA?ids=1:2&version=v1',{headers:{'X-Figma-Token':'marker'}}))
  equal(leases,[null,1]);equal(seen[1].headers.authorization,'Bearer new');equal(seen[1].headers['x-figma-token'],undefined)
  await wrapped('https://cdn.figma.com/image',{redirect:'error'});equal(seen[2].headers,{})
  let n=0;await figmaProjectFetch('FixtureA',async()=>new Response(null,{status:403}),async()=>{n++;return {access_token:'a',revision:1}})('https://api.figma.com/v1/files/FixtureA',{headers:{'X-Figma-Token':'m'}});equal(n,1)
})
Deno.test('refresh lease stores exact revision and actor; conflicting completion rereads binding',async()=>{
  const calls:any[]=[];let n=0
  const admin={rpc:async(name:string,args:any)=>{calls.push({name,args});if(name==='replace_project_figma_token')return {error:{message:'reconnected'}};return {data:++n===1?{refresh_token:'r',provider_user:'123',revision:2}:{access_token:'current',revision:3}}}}
  // Injecting token exchange is unnecessary here: pending/reread behavior is
  // checked separately; a live fetch must never run in a fixture.
  const original=globalThis.fetch
  globalThis.fetch=async()=>Response.json({access_token:'refreshed',expires_in:3600})
  try{equal(await projectAccessToken(admin,{p_actor:'actor',p_project:'project'},env,1),{access_token:'current',revision:3})}finally{globalThis.fetch=original}
  equal(calls[0].args.p_actor,'actor');equal(calls[0].args.p_force_revision,1);equal(calls[1].args.p_revision,2)
})
Deno.test('failed renewal releases only its lease and never exposes refresh token',async()=>{
  const calls:any[]=[];const original=globalThis.fetch
  globalThis.fetch=async()=>new Response(null,{status:400})
  try{await rejects(()=>projectAccessToken({rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:{refresh_token:'secret-fixture',provider_user:'123',revision:7}}}},{},env))}finally{globalThis.fetch=original}
  equal(calls[1],{name:'release_project_figma_refresh',args:{p_user:'123',p_revision:7}})
})
