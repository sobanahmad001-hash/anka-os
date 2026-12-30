import { inbound, setup, salesOrg, browserInvite, deviceHealth } from './inbound.js'
declare const EdgeRuntime:{waitUntil:(job:Promise<unknown>)=>void}
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.19/max'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { automaticReview, finalSegment, transcriptionCommand } from './transcription.js'
import { rejectOAuthClients } from '../_shared/oauthBoundary.ts'

const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Cache-Control':'no-store'}
const reply=(data:unknown,status=200)=>Response.json(data,{headers,status})
const env=(name:string)=>Deno.env.get(name)||''
const url=env('SUPABASE_URL'), app=env('TELNYX_APP_ID'), key=env('TELNYX_API_KEY')
const configured=!!(app&&key&&env('TELNYX_PUBLIC_KEY')&&env('TELNYX_FROM')&&
 (env('TELNYX_CONNECTION_ID')||env('TELNYX_CREDENTIAL_ID')))
const bytes=(str:string)=>Uint8Array.from(atob(str),c=>c.charCodeAt(0))
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const unavailable=()=>reply({error:'Phone unavailable'},403)
async function api(path:string,body?:object,method?:string){
 const res=await fetch('https://api.telnyx.com/v2/'+path,{
  method:method||(body?'POST':'GET'),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000),redirect:'error'
 })
 if(!res.ok) throw Error('Provider error')
 if(path.endsWith('/token'))return (await res.text()).trim()
 return (await res.json()).data
}
async function stop(control:string){
 if(control) await api('calls/'+encodeURIComponent(control)+'/actions/hangup',{command_id:crypto.randomUUID()})
}
async function verified(req:Request,raw:string){
 const time=req.headers.get('telnyx-timestamp')||''
 if(!/^\d{10}$/.test(time)||Math.abs(Date.now()/1000-Number(time))>300)return false
 const pub=await crypto.subtle.importKey('raw',bytes(env('TELNYX_PUBLIC_KEY')),'Ed25519',false,['verify'])
 return crypto.subtle.verify('Ed25519',pub,bytes(req.headers.get('telnyx-signature-ed25519')||''),new TextEncoder().encode(time+'|'+raw))
}
Deno.serve(rejectOAuthClients(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers})
 // Liveness and configuration only. Never expose credential identifiers.
 if(req.method==='GET')return reply({configured})
 if(req.method!=='POST')return unavailable()
 try{
 const raw=await req.text()
 if(raw.length>100000)return unavailable()
 const admin=createClient(url,env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false}})
 async function service(op:string,p:object){
  const {data,error}=await admin.rpc('sales_voice_service',{op,p})
  if(error)throw Error('Call state unavailable')
  return data
 }
 async function transcript(op:string,p:object){
  const {data,error}=await admin.rpc('sales_call_capture',{op,p})
  if(error)throw Error('Transcript unavailable')
  return data
 }
 async function incoming(op:string,fields:object){
  const {data,error}=await admin.rpc('sales_inbound_service',{op,p:{...fields,company:salesOrg}})
  if(error)throw Error('Inbound state unavailable')
  return data
 }
 async function claimReview(p:object){
  const {data,error}=await admin.rpc('sales_automatic_review',{p})
  if(error)throw Error('Review state unavailable')
  return data
 }
 const capture=(call:unknown,inbound:boolean,poll=false)=>automaticReview(call,inbound,{
  claim:claimReview,api,transcript,defer:poll?(job:Promise<unknown>)=>EdgeRuntime.waitUntil(job):undefined
 })
 const receiver=inbound({api,app,url,from:env('TELNYX_FROM'),store:incoming})
 if(req.headers.has('telnyx-signature-ed25519')){
  if(!app||!await verified(req,raw))return unavailable()
  const {id:event_id,event_type:event,occurred_at:time,payload:x}=JSON.parse(raw).data
  if(String(x.connection_id)!==app)return reply({})
  // Signed events are linked by the unique caller leg saved at capture, including inbound calls without client_state.
  if(event==='call.transcription'){
   const segment=finalSegment(x.transcription_data)
   if(uuid.test(event_id)&&segment&&time&&x.call_control_id)
    await transcript('line',{control:x.call_control_id,event_id,time,...segment})
   return reply({})
  }
  if(!x.client_state||/^(pickup|voicemail):/.test(atob(x.client_state))){
   const task=receiver.event(event,x)
   if(event==='call.initiated')EdgeRuntime.waitUntil(task.catch(()=>console.warn('Incoming call could not start')))
   else {
    const connected=await task
    if(connected)EdgeRuntime.waitUntil(capture(connected,true))
   }
   return reply({})
  }
  const [id,leg]=atob(x.client_state).split(':')
  if(!uuid.test(id)||!['agent','customer'].includes(leg))return reply({})
  if(event==='call.cost'&&(x.status==='error'||!/^\d+(\.\d+)?$/.test(String(x.total_cost))))return reply({})
  const v=await service('event',{id,leg,event,time,control:x.call_control_id,usd:x.total_cost,media:x.recording_id,sip:x.sip_hangup_cause})
  if(leg==='customer'&&event==='call.answered'&&v)EdgeRuntime.waitUntil(capture(v,false))
  if(v?.stopped&&['call.initiated','call.answered'].includes(event))await stop(x.call_control_id).catch(()=>{})
  if(v&&event==='call.hangup')await stop(leg==='agent'?v.customer_leg:v.agent_leg).catch(()=>{})
  return reply({})
 }
 const data=JSON.parse(raw)
 if(data.op==='setup_inbound'&&uuid.test(data.ticket)){
  const {data:mode}=await admin.rpc('sales_incoming_ticket',{token:data.ticket})
  if(!['inspect','activate'].includes(mode))return unavailable()
  const report=await setup(mode,{api,app,url,from:env('TELNYX_FROM'),ready:configured})
  if(mode==='inspect'&&uuid.test(data.agent)){
   const {data:device}=await admin.rpc('sales_voice_endpoint',{company:salesOrg,who:data.agent})
   if(!device)return unavailable()
   return reply({...report,...await deviceHealth(api,device)})
  }
  return reply(report)
 }
 const Authorization=req.headers.get('Authorization')||''
 if(!Authorization.startsWith('Bearer '))return unavailable()
 const client=createClient(url,env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization}},auth:{persistSession:false}})
 const {data:{user}}=await client.auth.getUser(Authorization.slice(7))
 if(!user)return unavailable()
 const {op,company,target,id,consent,claim}=data
 const agent=user.id
 if(!uuid.test(id))return unavailable()
 const inboundText=op==='in_transcribe'||op==='in_end_transcription'
 if(inboundText||op==='transcribe'||op==='end_transcription'){
  if(!uuid.test(company)||(inboundText?company!==salesOrg||!uuid.test(claim):!uuid.test(target)))return unavailable()
  const start=op==='transcribe'||op==='in_transcribe'
  if(start){
   if(consent!==true)return unavailable()
   const {data:route}=await client.rpc('sales_voice_route',inboundText?{company}:{company,target})
   if(route?.provider!=='Telnyx'||(!inboundText&&!route.destination))return unavailable()
  }
  const ctx={agent,id,company,target,claim,incoming:inboundText,consent:consent===true,review:data.review===true}
  const state=await transcript(start?'start':'stop',ctx)
  if(!state?.control)return unavailable()
  const path='calls/'+encodeURIComponent(state.control)+'/actions/transcription_'
  if(!start){
   await api(path+'stop',{command_id:id})
   return reply({transcribing:false})
  }
  if(state.confirmed)return reply({transcribing:true})
  await api(path+'start',transcriptionCommand(state.command))
  if(!await transcript('confirmed',{...ctx,command:state.command})){
   await api(path+'stop',{command_id:id}).catch(()=>{})
   return unavailable()
  }
  return reply({transcribing:true})
 }
 if(op==='media'){
  const {data:allowed}=await client.rpc('sales_can_play_recording',{activity:id})
  if(allowed!==true)return unavailable()
  const media=await service('media',{id})
  if(!uuid.test(media))return unavailable()
  const link=(await api('recordings/'+media)).download_urls?.mp3
  return link?.startsWith('https://')?reply({link}):unavailable()
 }
 if(op==='stop'||op==='status'){
  const v=await service(op,{id,agent})
  if(!v)return unavailable()
  if(op==='stop')await Promise.allSettled([stop(v.customer_leg),stop(v.agent_leg)])
  const transcription=op==='status'?await capture(v,false,true):undefined
  return reply({transcription,ended:!!v.stopped,answered:!!v.answered,answeredAt:v.answered,recording:v.recording,
   retryable:op==='status'&&!!v.stopped&&v.browser_sip===480&&!v.retry_of&&!v.customer_leg&&!v.dialed&&!v.answered})
 }
 async function endpoint(identity_id?:string,username?:string){
  const {data,error}=await admin.rpc('sales_voice_endpoint',{company,who:agent,identity_id,username})
  if(error||!data)throw Error('Voice access unavailable')
  return data
 }
 // A diagnostic never issues a login token, provisions credentials or reserves a call.
 if(op==='health'){
  if(!configured||!uuid.test(company))return unavailable()
  const {data:route}=await client.rpc('sales_voice_route',{company})
  if(route?.provider!=='Telnyx')return unavailable()
  const [health,application]=await Promise.all([deviceHealth(api,await endpoint()),api('call_control_applications/'+app)])
  return reply({device:application?.active===true?health.device:'inactive'})
 }
 // Existing clients can finish active calls during rollout. New registrations
 // are fenced by the agent's renewable lease, including warm calls.
 if(['register','prepare','in_prepare','tone','in_tone'].includes(op)||data.device!==undefined&&['token','in_token','reserve','in_reserve','dial'].includes(op)){
  if(!configured||!uuid.test(company)||!uuid.test(data.device))return unavailable()
  const {data:owner}=await client.rpc('sales_phone_session',{company,device_id:data.device,phase:'verify'})
  if(owner!==true)return unavailable()
 }
 if(op==='register'){
  const device=await endpoint()
  if(!device.credential||!device.username)return reply({pending:true})
  return reply({token:await api('telephony_credentials/'+encodeURIComponent(device.credential)+'/token',{})})
 }
 if(op==='tone'||op==='in_tone'){
  if(typeof data.digit!=='string'||!/^[0-9*#]$/.test(data.digit)||!uuid.test(data.command))return unavailable()
  let control
  if(op==='in_tone'){
   if(company!==salesOrg||!uuid.test(claim))return unavailable()
   const c=await incoming('status',{id,agent,claim})
   if(c?.connected&&!c.ended)control=c.control
  }else{
   const v=await service('status',{id,agent})
   if(v?.org===company&&v.answered&&!v.stopped&&!v.finished)control=v.customer_leg
  }
  if(!control)return unavailable()
  // Only the far leg receives the digit. Never include it in CRM events.
  await api('calls/'+encodeURIComponent(control)+'/actions/send_dtmf',{digits:data.digit,command_id:data.command})
  return reply({sent:true})
 }
 const receiving=['in_token','in_prepare','in_reserve','in_stop','in_status','voicemail'].includes(op)
 const ctx={id,agent,claim}
 let destination
 if(receiving){
  if(company!==salesOrg||!configured||!uuid.test(company))return unavailable()
  const {data:allowed}=await client.rpc('sales_voice_route',{company})
  if(allowed?.provider!=='Telnyx')return unavailable()
  if(op==='voicemail'){
   const media=await incoming('media',{id,agent})
   if(!uuid.test(media))return unavailable()
   const link=(await api('recordings/'+media)).download_urls?.mp3
   return link?.startsWith('https://')?reply({link}):unavailable()
  }
  if(!uuid.test(claim))return unavailable()
  if(op==='in_stop'){await receiver.cancel(ctx);return reply({ended:true})}
  if(op==='in_status'){
   const c=await incoming('status',ctx)
   return reply({transcription:await capture(c,true,true),ended:!c,answered:!!c?.connected,answeredAt:c?.connected})
  }
  if((op==='in_token'||op==='in_prepare')&&!await incoming('claim',ctx))return unavailable()
 }else{
 if(!['token','prepare','reserve','dial'].includes(op)||!uuid.test(target)||!uuid.test(company))return unavailable()
 const {data:route}=await client.rpc('sales_voice_route',{company,target})
 destination=route?.destination
 if(!destination||!configured||data.expected&&data.expected!==destination)return unavailable()
 const phone=parsePhoneNumberFromString(destination)
 if(phone?.country!=='US'||phone.number!==destination||!['FIXED_LINE_OR_MOBILE','FIXED_LINE','MOBILE','TOLL_FREE','VOIP'].includes(phone.getType()||''))return unavailable()
 }
 if(op==='prepare'||op==='in_prepare')return reply({destination})
 let device=await endpoint()
 if((op==='token'||op==='in_token')&&!device.credential){
  let connection=env('TELNYX_CONNECTION_ID')
  const original=env('TELNYX_CREDENTIAL_ID')
  if(original&&(device.pilot||!connection)){
   const prior=await api('telephony_credentials/'+encodeURIComponent(original))
   connection=connection||prior?.resource_id?.match(/^connection:([0-9]+)$/)?.[1]
   if(device.pilot&&!prior?.expired&&prior?.sip_username&&prior.id===original){
    device=await endpoint(original,prior.sip_username)
   }
  }
  if(!device.credential){
   if(!connection||!/^\d+$/.test(connection))return unavailable()
   const next=await api('telephony_credentials',{connection_id:connection,name:'Sales '+crypto.randomUUID()})
   if(!next?.id||!next.sip_username)return unavailable()
   device=await endpoint(next.id,next.sip_username)
  }
 }
 if(!device.credential||!device.username)return unavailable()
 if(op==='in_reserve'){
  const result=await receiver.reserve(ctx,device.username)
  return result?.session?reply(result):unavailable()
 }
 if(op==='token'||op==='in_token'){
  return reply({token:await api('telephony_credentials/'+encodeURIComponent(device.credential)+'/token',{}),destination})
 }
 const v=await service(op,{id,agent,target,company,destination,device:data.device,retry_of:data.retryOf})
 if(!v||v.stopped)return unavailable()
 const customer=op==='dial',leg=customer?'customer':'agent'
 try{
  const pair=crypto.randomUUID()
  const call=await api('calls',{
   connection_id:app,from:env('TELNYX_FROM'),to:customer?v.destination:'sip:'+device.username+'@sip.telnyx.com',
   timeout_secs:customer?35:20,command_id:customer?crypto.randomUUID():id,
   webhook_url:url+'/functions/v1/sales-voice',
   ...(customer?{client_state:btoa(id+':'+leg),link_to:v.agent_leg,bridge_intent:true,bridge_on_answer:true,prevent_double_bridge:true}:browserInvite(id+':agent',pair))
  })
  const current=await service('event',{id,leg,control:call.call_control_id,event:'created',time:new Date().toISOString()})
  if(!current||current.stopped){await stop(call.call_control_id);return unavailable()}
  return reply({session:call.call_session_id,recording:current.recording,...(customer?{}:{leg:call.call_leg_id,pair})})
 }catch{
  await service('failed',{id})
  await stop(v.agent_leg).catch(()=>{})
  return reply({error:'Could not confirm call. Check history before retrying.'},502)
 }
 }catch{return reply({error:'Voice service unavailable'},503)}
}))
