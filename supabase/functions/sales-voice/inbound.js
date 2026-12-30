// Only accept calls to the shared Sales number and the configured Voice application.
// Unmatched numbers never create a contact, assignment or outbound call.
export const salesOrg='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
export const salesNumber='+19459450068'
const digits=s=>String(s||'').replace(/[^0-9]/g,'')
const line=s=>digits(s)===salesNumber.slice(1)
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function setup(mode,{app,from,url,api,ready}){
 if(!ready||!line(from)||!/^\d+$/.test(app))return {ready:false,reason:'configuration'}
 const endpoint=url+'/functions/v1/sales-voice'
 const application=()=>api('call_control_applications/'+app)
 const find=async()=>{
  const matches=(await api('phone_numbers?filter%5Bphone_number%5D='+encodeURIComponent(salesNumber))).filter(n=>line(n.phone_number))
  return matches.length===1?matches[0]:null
 }
 const voice=await application()
 const n=await find()
 if(!n||!/^\d+$/.test(n.id))return {ready:false,reason:'number'}
 const report={
   application:voice.application_name==='Anka Sales Voice'&&String(voice.id)===app&&voice.active===true,
   v2:voice.webhook_api_version==='2',destination:voice.webhook_event_url===endpoint,
   active:n.status==='active',forwarding:!!n.call_forwarding_enabled,
   free:!n.connection_id,assigned:String(n.connection_id)===app
 }
 if(mode==='activate'&&report.application&&report.v2&&report.active&&!report.forwarding&&(report.free||report.assigned)){
  if(!report.destination){
   // Never overwrite an unrelated live webhook.
   if(voice.webhook_event_url&&!/^https:\/\/(www\.)?example\.com\/?$/.test(voice.webhook_event_url))return report
   await api('call_control_applications/'+app,{application_name:voice.application_name,webhook_event_url:endpoint},'PATCH')
   report.destination=(await application()).webhook_event_url===endpoint
  }
  if(report.destination&&report.free){
   const current=await api('phone_numbers/'+n.id)
   if(!line(current.phone_number)||current.connection_id||current.call_forwarding_enabled||current.status!=='active')return report
   await api('phone_numbers/'+n.id,{connection_id:app},'PATCH')
   return setup('inspect',{app,from,url,api,ready})
  }
 }
 return {...report,ready:report.application&&report.active&&!report.forwarding&&report.v2&&report.destination&&report.assigned}
}

// The SDK can receive different leg/session IDs on the SIP side of a bridge.
// Pair only the browser INVITE. Never forward this value to a customer.
export function browserInvite(state,pair){
 return {custom_headers:[{name:'X-Anka-Pair',value:pair}],client_state:btoa(state+':'+pair)}
}

export async function deviceHealth(api,device){
 if(!device?.credential)return {device:'pending'}
 const credential=await api('telephony_credentials/'+encodeURIComponent(device.credential))
 if(!credential?.sip_username||credential.sip_username!==device.username||credential.expired||credential.revoked)return {device:'invalid'}
 const id=credential.resource_id?.match(/^connection:([0-9]+)$/)?.[1]
 if(!id)return {device:'unknown'}
 const route=await api('credential_connections/'+id)
 const sip=route?.sip_uri_calling_preference
 return {device:route?.active!==true?'inactive':!sip||sip==='disabled'?'routing':'ready',
  sip:['unrestricted','internal','disabled'].includes(sip)?sip:'other'}
}

export function inbound({api,store,app,from,url,wait=delay}){
 const command=(ctl,name,fields={})=>api('calls/'+encodeURIComponent(ctl)+'/actions/'+name,{command_id:crypto.randomUUID(),...fields})
 const hang=async ctl=>{if(ctl)await command(ctl,'hangup').catch(()=>{})}
 const say=(ctl,payload,state)=>command(ctl,'speak',{payload,language:'en-US',voice:'female',service_level:'basic',...(state?{client_state:btoa(state)}:{})})
 async function finish(control){
  await hang(control)
  await store('hangup',{control})
 }
 async function record(id,control){
  const c=await store('record',{id,control})
  if(!c)return
  try{
   await command(control,'record_start',{format:'mp3',channels:'single',recording_track:'inbound',play_beep:true,max_length:60})
  }catch{await finish(control)}
 }
 async function watch(c){
  const {id,control}=c
  try{
   await command(control,'answer')
   await say(control,'Thank you for calling Anka Sales. Please hold while we connect you to the team.').catch(()=>{})
   let reminder=false
   for(let i=0;i<23;i++){
    await wait(3000)
    const current=await store('tick',{id})
    if(!current)return
    if(current.greeting){
     // Only the tagged voicemail prompt can start recording. Never record a live conversation.
     await say(control,'No one is available. After the beep, please leave your name, number and a message. Your message will be recorded.','voicemail:'+id)
     await wait(15000)
     // Fail closed if the prompt completion event never arrived.
     const state=await store('check_prompt',{id})
     if(state)await finish(control)
     return
    }
    if(!reminder&&i>=4&&!current.picked){
     reminder=true
     await say(control,'Please stay on the line while we try an available team member.').catch(()=>{})
    }
   }
  }catch{
   // An ambiguous provider result must never interrupt an answered call.
   const state=await store('abandon',{id}).catch(()=>null)
   if(state)await hang(control)
  }
 }
 async function event(type,x){
  const control=x.call_control_id
  if(String(x.connection_id)!==app||!control||!line(from))return
  let state=''
  if(x.client_state)try{state=atob(x.client_state)}catch{return}
  if(type==='call.initiated'&&!state&&x.direction==='incoming'&&line(x.to)&&x.call_session_id){
   const c=await store('begin',{control,caller:x.from,session:x.call_session_id})
   if(c)await watch(c)
   return
  }
  const [tag,aid,key]=state.split(':')
  if(state&&!['voicemail','pickup'].includes(tag))return
  if(state&&!uuid.test(aid)||tag==='pickup'&&!uuid.test(key))return
  const ctx={control,id:aid,claim:tag==='pickup'?key:undefined}
  if(type==='call.speak.ended'&&tag==='voicemail'&&x.status==='completed')await record(aid,control)
  else if(type==='call.recording.saved'&&uuid.test(x.recording_id)){
   if(await store('saved',{...ctx,media:x.recording_id}))await hang(control)
  }else if(type==='call.cost'&&/^\d+(\.\d+)?$/.test(x.total_cost))await store('cost',{...ctx,usd:x.total_cost})
  else if(type==='call.bridged'||(type==='call.answered'&&tag==='pickup')){
   const c=await store('connected',ctx)
   if(!c&&tag==='pickup')await hang(control)
   return c
  }else if(type==='call.hangup'){
   const c=await store('hangup',ctx)
   if(c)await hang(c.control===control?c.device:c.control)
  }
 }
 async function reserve(ctx,username){
  const c=await store('reserve',ctx)
  if(!c||!username||!/^[a-z0-9_.-]+$/i.test(username))return
  try{
   await command(c.control,'playback_stop').catch(()=>{})
   const pair=crypto.randomUUID()
   const call=await api('calls',{connection_id:app,from,to:'sip:'+username+'@sip.telnyx.com',
    link_to:c.control,bridge_on_answer:true,prevent_double_bridge:true,timeout_secs:10,
    command_id:ctx.claim,...browserInvite('pickup:'+ctx.id+':'+ctx.claim,pair),webhook_url:url+'/functions/v1/sales-voice'})
   if(!await store('attached',{...ctx,control:call.call_control_id})){
    await hang(call.call_control_id);return
   }
   return {session:call.call_session_id,leg:call.call_leg_id,pair}
  }catch{await cancel(ctx)}
 }
 async function cancel(ctx){
  const c=await store('cancel',ctx)
  if(c)await Promise.all([hang(c.device),hang(c.control)])
 }
 return {event,reserve,cancel}
}
