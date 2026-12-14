import {randomToken,sha256,pkceChallenge} from '../_shared/googleOAuthTokens.ts'
import {projectFigmaFileKey,oauthSettings,exchangeFigmaToken} from '../_shared/projectFigmaAuthorization.ts'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}
const json=(value:unknown,status=200)=>Response.json(value,{status,headers})

export function createProjectFigmaConnect({createClient,env,fetcher=fetch}:{createClient:any;env:(key:string)=>string|undefined;fetcher?:typeof fetch}){
return async (request:Request)=>{
  if(request.method==='OPTIONS')return new Response(null,{headers})
  const url=env('SUPABASE_URL')!
  let project=''
  const redirect=(outcome:string)=>{
    const dest=new URL(project?'/sphere/workspace/projects/'+project:'/sphere/workspace',env('APP_URL')||'https://anka-os.vercel.app')
    dest.search=new URLSearchParams({tab:'overview',settingsView:'connectors',connector:'figma',figma:outcome}).toString()
    return new Response(null,{status:303,headers:{...headers,Location:dest.href}})
  }
  try{
    const config=oauthSettings(env)
    if(request.method==='POST'){
      const authorization=request.headers.get('authorization')||''
      const db=createClient(url,env('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:authorization}}})
      const {data:{user}}=await db.auth.getUser()
      if(!user)return json({error:'Sign in to connect a design.'},401)
      const b=await request.json(), file=projectFigmaFileKey(b.file_url)
      const verifier=randomToken(48),state=randomToken(32)
      const {error}=await db.rpc('start_project_figma_authorization',{p_org:b.org,p_project:b.project,p_revision:b.revision,p_file:file,p_state:await sha256(state),p_verifier:verifier})
      if(error)return json({error:'Project access or file selection changed. Reopen the connector.'},403)
      const target=new URL('https://www.figma.com/oauth')
      target.search=new URLSearchParams({client_id:config.id,redirect_uri:config.redirect,scope:'file_content:read',response_type:'code',state,code_challenge:await pkceChallenge(verifier),code_challenge_method:'S256'}).toString()
      return json({authorize_url:target.href})
    }
    if(request.method!=='GET')return json({error:'Method unavailable.'},405)
    const params=new URL(request.url).searchParams,state=params.get('state')
    if(!state||state.length>180)return redirect('expired')
    const admin=createClient(url,env('SUPABASE_SERVICE_ROLE_KEY')!)
    const claim=await admin.rpc('claim_project_figma_authorization',{p_state:await sha256(state)})
    if(claim.error||!claim.data)return redirect('expired')
    const job=claim.data
    project=job.project_id
    if(params.has('error'))return redirect('cancelled')
    const code=params.get('code')
    if(!code||code.length>3000)return redirect('cancelled')
    const token=await exchangeFigmaToken(config,{grant_type:'authorization_code',code,redirect_uri:config.redirect,code_verifier:job.verifier},fetcher)
    const file=await fetcher('https://api.figma.com/v1/files/'+job.file_key+'?depth=1',{headers:{Authorization:'Bearer '+token.access_token},redirect:'error',signal:AbortSignal.timeout(12000)})
    if(!file.ok)return redirect(file.status===429?'rate-limited':'file-access')
    const source=await file.json()
    if(source.document?.type!=='DOCUMENT'||typeof source.version!=='string'||typeof source.name!=='string')return redirect('file-access')
    const saved=await admin.rpc('finish_project_figma_authorization',{p_org:job.organization_id,p_project:project,p_actor:job.actor_id,p_revision:job.binding_revision,
      p_file:job.file_key,p_name:source.name,p_user:token.user_id_string,p_token:{access_token:token.access_token,refresh_token:token.refresh_token,expires_at:new Date(Date.now()+token.expires_in*1000).toISOString()}})
    return redirect(saved.error?'changed':'connected')
  }catch{
    return request.method==='GET'?redirect('failed'):json({error:'Figma sign-in is unavailable. Check the design URL and the Figma app configuration.'},400)
  }
}
}
