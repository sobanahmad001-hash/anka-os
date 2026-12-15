import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {decryptSecret, encryptSecret, namedKey} from '../_shared/googleOAuthTokens.ts'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {scheduleFacebook,verifyPageToken} from './facebook.js'

const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type','Cache-Control':'no-store'}
const reply = (data: unknown, status=200) => Response.json(data,{status,headers:cors})
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Db = ReturnType<typeof createClient<any>>
async function rpc(client:Db, name:string, args:Record<string,unknown>) {
  const {data,error}=await client.rpc(name,args)
  if(error) throw Object.assign(Error('Delivery access or saved version changed. Reopen the entry.'),{status:error.code==='42501'?403:409})
  return data
}
async function handle(request:Request,teamOnly=false) {
  if(request.method==='OPTIONS')return new Response('ok',{headers:cors})
  if(request.method!=='POST')return reply({error:'POST required'},405)
  const authorization=request.headers.get('Authorization')
  if(!authorization)return reply({error:'Sign in to Anka'},401)
  try {
    const api=Deno.env.get('SUPABASE_URL')!, key=namedKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY')
    const client=createClient(api,key,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}})
    const {data:{user},error}=await client.auth.getUser()
    if(error||!user)return reply({error:'Sign in to Anka'},401)
    const body=await request.json()
    if(teamOnly || user.app_metadata?.workspace_scope==='design'){
      if(!teamOnly || body.team!==true || !['schedule','verify'].includes(body.action)){
        return reply({error:'Use an approved team delivery.'},403)
      }
    }
    if(![body.org,body.project].every(x=>typeof x==='string'&&uuid.test(x)))return reply({error:'Choose a project'},400)
    const admin=createClient(api,namedKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}})
    const material=Deno.env.get('META_TOKEN_ENCRYPTION_KEY')||'', graphVersion=Deno.env.get('META_GRAPH_API_VERSION')||'v24.0'
    if(material.length<32||!/^v\d+\.\d+$/.test(graphVersion))return reply({error:'Facebook publishing is not configured for this installation'},503)
    if(body.action==='connect'||body.action==='disconnect') {
      const snapshot=await rpc(client,'project_marketing_publishing_connection',{p_org:body.org,p_project:body.project})
      if(!snapshot.can_connect)return reply({error:'A project administrator must authorize publishing'},403)
      const args={p_org:body.org,p_project:body.project,p_actor:user.id}
      if(body.action==='disconnect'){
        await rpc(admin,'set_marketing_facebook_account',{...args,p_page:null,p_name:null,p_cipher:null,p_iv:null})
        return reply({disconnected:true})
      }
      if(!/^\d{1,32}$/.test(body.pageId)||typeof body.token!=='string'||body.token.length<12||body.token.length>8192)return reply({error:'Enter a Page ID and its publishing token'},400)
      const appId=Deno.env.get('META_APP_ID'), appSecret=Deno.env.get('META_APP_SECRET')
      if(!appId||!appSecret)return reply({error:'Configure the Meta app first'},503)
      const base='https://graph.facebook.com/'+graphVersion+'/'
      const [debug,identity]=await Promise.all([
        fetch(base+'debug_token?'+new URLSearchParams({input_token:body.token}),{headers:{Authorization:'Bearer '+appId+'|'+appSecret},redirect:'error',signal:AbortSignal.timeout(10000)}),
        fetch(base+'me?fields=id,name',{headers:{Authorization:'Bearer '+body.token},redirect:'error',signal:AbortSignal.timeout(10000)}),
      ])
      if(!debug.ok||!identity.ok)return reply({error:'The Facebook Page could not be verified'},422)
      const name=verifyPageToken((await debug.json()).data,await identity.json(),{appId,pageId:body.pageId,now:Date.now()})
      const secret=await encryptSecret(body.token,material)
      await rpc(admin,'set_marketing_facebook_account',{...args,p_page:body.pageId,p_name:name,p_cipher:secret.ciphertext,p_iv:secret.iv})
      return reply({pageId:body.pageId,name})
    }
    if(!uuid.test(body.card)||!['engagement_work_item','project_task'].includes(body.kind))return reply({error:'Choose a project calendar entry'},400)
    const scope={p_org:body.org,p_project:body.project,p_kind:body.kind,p_card:body.card}
    const team=body.team===true
    const teamScope={p_project:body.project,p_kind:body.kind,p_card:body.card}
    const snapshot=team?await rpc(client,'team_marketing_delivery',teamScope):await rpc(client,'marketing_destination_state',scope)
    if(team&&(snapshot.org!==body.org||snapshot.delivery?.id!==body.id))return reply({error:'Reopen the approved team delivery.'},409)
    if(body.action==='verify'&&uuid.test(body.id)){
      if(!team&&!snapshot.can_write)return reply({error:'Marketing write access required'},403)
      const ctx=team?await rpc(admin,'team_facebook_context',{...scope,p_id:body.id,p_actor:user.id,p_claim:null})
        :await rpc(admin,'marketing_facebook_result_context',{...scope,p_id:body.id,p_actor:user.id})
      const access=await decryptSecret(ctx.ciphertext,ctx.iv,material)
      const res=await fetch('https://graph.facebook.com/'+graphVersion+'/'+ctx.remote_id+'?fields=id,is_published,permalink_url',
        {headers:{Authorization:'Bearer '+access},signal:AbortSignal.timeout(10000),redirect:'error'})
      if(!res.ok)return reply({state:'unverified'})
      const post=await res.json()
      if(post.id!==ctx.remote_id||post.is_published!==true||!post.permalink_url)return reply({state:'unverified'})
      await rpc(admin,'verify_marketing_facebook_result',{p_id:body.id,p_remote_id:ctx.remote_id,p_url:post.permalink_url})
      return reply({state:'delivered'})
    }
    if(body.action!=='schedule'||!uuid.test(body.id)||!Number.isSafeInteger(body.revision))return reply({error:'Invalid delivery action'},400)
    const reservation=team?await rpc(client,'team_marketing_delivery',{...teamScope,p_action:'begin',p_input:{id:body.id,revision:body.revision}})
      :await rpc(client,'begin_marketing_facebook_delivery',{...scope,p_id:body.id,p_revision:body.revision})
    if(reservation.state!=='reserved')return reply({state:reservation.state})
    let result:{state:string;remoteId:string|null}
    try {
      const ctx=team?await rpc(admin,'team_facebook_context',{...scope,p_id:body.id,p_claim:reservation.claim,p_actor:user.id})
        :await rpc(admin,'marketing_facebook_dispatch_context',{p_org:body.org,p_project:body.project,p_id:body.id,p_claim:reservation.claim,p_actor:user.id})
      const token=await decryptSecret(ctx.ciphertext,ctx.iv,material)
      let image=null
      if(ctx.image) {
        const descriptor=ctx.image
        if(descriptor.byte_length<1 || descriptor.byte_length>10*1024*1024)throw Error('Image size unsupported')
        const bucket=team?'work-card-files':'design-generated-media'
        if(descriptor.bucket!==bucket||!['image/jpeg','image/png'].includes(descriptor.mime_type))throw Error('Unexpected image source')
        const {data,error}=await admin.storage.from(bucket).download(descriptor.path)
        if(error||!data||data.size!==descriptor.byte_length||data.type.split(';')[0]!==descriptor.mime_type)throw Error('Retained image changed')
        const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',await data.arrayBuffer()))
        if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==descriptor.checksum)throw Error('Retained image changed')
        image=data
      }
      result=await scheduleFacebook({pageId:ctx.page_id,token,caption:ctx.caption,dueAt:ctx.due_at,image,publishNow:ctx.mode==='review'},{graphVersion})
    } catch { result={state:'planned',remoteId:null} }
    await rpc(admin,'finish_marketing_facebook_delivery',{p_id:body.id,p_claim:reservation.claim,p_state:result.state,p_remote_id:result.remoteId})
    return reply(result)
  } catch(e) {
    const err=e as Error & {status?:number}
    return reply({error:err.status?err.message:'Facebook could not verify the request. Reopen the delivery to check its status.'},err.status||422)
  }
}
if(import.meta.main)Deno.serve(rejectOAuthClients(handle,request=>handle(request,true)))
