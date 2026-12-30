import {matchesInvite,elapsed,micFailure,monitorAudio,phoneLine,mediaQuality,toneQueue} from '../data/salesPhone.js'
import {QuickPanel} from './SalesQuickDial.jsx'
import SalesIncoming from './SalesIncoming.jsx'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function voice(body){
 const {data,error}=await supabase.functions.invoke('sales-voice',{body,...(body.op.endsWith('status')?{timeout:6500}:{timeout:30000})})
 if(error||!data)throw Error('Voice service unavailable')
 return data
}
export function SalesAudio({src}){
 const [link,setLink]=useState(''),[message,setMessage]=useState('Load recording')
 if(!src.startsWith('telnyx:'))return <audio controls preload="none" style={{maxWidth:'100%'}} src={src}/>
 if(link)return <audio controls autoPlay style={{maxWidth:'100%'}} src={link} onError={()=>{setLink('');setMessage('Reload recording')}}/>
 return <button type="button" onClick={async()=>{
  setMessage('Loading…')
  try{setLink((await voice({op:'media',id:src.slice(7)})).link)}
  catch{setMessage('Recording unavailable · retry')}
 }}>{message}</button>
}
export function VoiceOwner({org}){
 const [info,setInfo]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{
  let live=true
  supabase.rpc('sales_voice_owner',{company:org}).then(({data})=>{if(live)setInfo(data)})
  return ()=>{live=false}
 },[org])
 if(!info)return null
 async function change(record_calls){
  setBusy(true)
  const {data}=await supabase.rpc('sales_voice_owner',{company:org,record_calls})
  if(data)setInfo(data)
  setError(data?'':'Could not update. Refresh and retry.')
  setBusy(false)
 }
 return <details><summary>Owner · Telnyx {info.enabled?'active':'inactive'} · ${Number(info.usd).toFixed(4)} confirmed · Recording {info.recording?'on':'off'}</summary>
 <p>This month (UTC) · {info.calls} customer attempts · {info.pending} awaiting full cost. Includes browser and customer legs reported by Telnyx. The $5 bundle, taxes and separate fees are excluded.</p>
 <p>Live call recording is off. Transcription requires permission on each call.</p>
 <button disabled={busy} onClick={()=>change(null)}>Refresh charges</button> {error}
 {info.recent?.map(c=><p key={c.started}>{new Date(c.started).toLocaleString()} · Browser ${c.agent_cost??'pending'} · Customer {c.dialed?c.customer_cost??'pending':'—'}</p>)}
 </details>
}

// A request can finish without a transcript. Only Call reviews can report a generated summary.
function reviewOutcome(state){
 switch(state){
  case 'ready':return 'AI summary not started · No consent confirmed.'
  case 'skipped':return 'AI summary skipped for this call.'
  case 'on':return 'AI summary requested · Check the call history after processing.'
  case 'off':return 'Transcription stopped · Any summary may be partial.'
  case 'unavailable':return 'Automatic transcription unavailable for this call.'
  case 'autoStarting':case 'starting':case 'stopping':case 'uncertain':case 'stopFailed':
   return 'AI summary unconfirmed · Check the call history.'
  default:return ''
 }
}

function jobLabel(phase){
 return ['Dialing customer','Waiting for answer','Joining caller'].includes(phase)?'Phone active':'Connecting…'
}
function release(stream){stream?.getTracks().forEach(track=>track.stop())}
function CallTimer({since}){
 const [time,tick]=useState(()=>Date.now())
 useEffect(()=>{
  const timer=setInterval(()=>tick(Date.now()),1000)
  return ()=>clearInterval(timer)
 },[])
 return <time aria-label="Call duration">{elapsed(since,time)}</time>
}

function PhoneTeam({org}){
 const [rows,set]=useState(null),[expanded,expand]=useState(false)
 useEffect(()=>{
  if(!expanded)return
  let live=true
  async function refresh(){
   try{
    const {data}=await supabase.rpc('sales_phone_team',{company:org})
    if(live)set(data||false)
   }catch{if(live)set(false)}
  }
  refresh()
  const timer=setInterval(refresh,20000)
  return ()=>{live=false;clearInterval(timer)}
 },[org,expanded])
 return <details className="ch-team" onToggle={e=>expand(e.currentTarget.open)}>
  <summary>Team phones · last 24 hours</summary>
  {rows===null?'Loading…':!rows?'Team status unavailable':rows.map((r,i)=><section key={i}>
   <strong>{r.label} · {r.state}</strong>
   <p>{r.calls} dialed · {r.answers} answered · {r.minutes} min</p>
   <p>{r.undialed} stopped before dial {r.setup!=null&&' · '+r.setup+'s avg setup'}</p>
   {r.usd!=null&&<p>${Number(r.usd).toFixed(4)} reported · {r.pending} pending</p>}
   {r.quality&&<p>Last audio sample · {r.quality}</p>}
   {(r.fault||r.browser_code||r.customer_code)&&<small>Last issues · {[r.fault,r.browser_code&&'Browser '+r.browser_code,r.customer_code&&'Customer '+r.customer_code].filter(Boolean).join(' · ')}</small>}
  </section>)}
  <small>Outbound totals include Quick Dial. Setup starts at reservation. Pre-dial stops include cancellations.</small>
 </details>
}

function Keypad({active}){
 useEffect(()=>{
  function press(event){
   if(event.ctrlKey||event.metaKey||event.altKey||event.repeat||event.defaultPrevented||
     event.target?.closest?.('input,select,textarea,[contenteditable=true]')||!/^[0-9*#]$/.test(event.key))return
   event.preventDefault()
   active.current?.tone?.(event.key)
  }
  window.addEventListener('keydown',press)
  return ()=>window.removeEventListener('keydown',press)
 },[active])
 return <div className="ch-pad" role="group" aria-label="Phone menu keypad">
  {[...'123456789*0#'].map(key=><button type="button" key={key} onClick={()=>active.current?.tone?.(key)}>{key}</button>)}
 </div>
}

export default function VoicePhone({Phone,org,children,onChange,access,retry,onOpen,manager}){
 const active=useRef(null),audio=useRef(null),targets=useRef(new Map())
 const [online,setOnline]=useState(navigator.onLine!==false),[health,setHealth]=useState(''),[warning,warn]=useState('')
 const [status,show]=useState({}),[busy,lock]=useState(false),[muted,mute]=useState(false)
 const [visible,open]=useState(false)
 const [quick,panel]=useState(null)
 const [speech,setSpeech]=useState('')
 const line=useRef(null)
 const [phone,display]=useState({phase:'Connecting'})
 const [keypad,pad]=useState(false),[toneError,toneWarning]=useState(false)
 const [devices,list]=useState([]),[input,mic]=useState(''),[output,speaker]=useState('')
 const [deviceError,deviceWarning]=useState(''),[quality,sample]=useState('')
 const [micBlocked,block]=useState(false)
 useEffect(()=>{
  let live=true,permissions
  const changed=()=>{if(live)block(permissions.state==='denied')}
  navigator.permissions?.query({name:'microphone'}).then(result=>{
   if(!live)return
   permissions=result
   changed()
   permissions.addEventListener('change',changed)
  }).catch(()=>{})
  return ()=>{live=false;permissions?.removeEventListener('change',changed)}
 },[])
 useEffect(()=>{
  if(!visible)return
  let live=true
  async function refresh(){
   const items=await navigator.mediaDevices?.enumerateDevices?.().catch(()=>[])
   if(live)list(items?.filter(d=>d.deviceId)||[])
  }
  refresh()
  navigator.mediaDevices?.addEventListener?.('devicechange',refresh)
  return ()=>{live=false;navigator.mediaDevices?.removeEventListener?.('devicechange',refresh)}
 },[visible,busy,status.since])
 useEffect(()=>{
  if(access!=='ready'||!online)return
  const session=phoneLine({
   lease:async(device_id,phase,quality_hint,fault)=>{
    const {data,error}=await supabase.rpc('sales_phone_session',{company:org,device_id,phase,quality_hint,fault})
    if(error)throw Error('Phone session unavailable')
    return data===true
   },
   login:device=>voice({company:org,device,id:crypto.randomUUID(),op:'register'}),
   connect:async(token,alternate)=>{
    const {TelnyxRTC}=await import('@telnyx/webrtc')
    const client=new TelnyxRTC({login_token:token,enableCallRecording:false,...(alternate?{region:'eu',skipLastVoiceSdkId:true}:{})})
    client.remoteElement=audio.current
    return client
   },
   active:()=>active.current,update:display
  })
  line.current=session
  const wake=()=>{if(!document.hidden)session.pulse()}
  const hide=()=>{active.current?.end('Disconnected');session.close()}
  const restore=e=>{if(e.persisted)window.location.reload()}
  window.addEventListener('pageshow',restore)
  window.addEventListener('pagehide',hide)
  window.addEventListener('focus',wake)
  document.addEventListener?.('visibilitychange',wake)
  return ()=>{
   window.removeEventListener('pageshow',restore)
   window.removeEventListener('pagehide',hide)
   window.removeEventListener('focus',wake)
   document.removeEventListener?.('visibilitychange',wake)
   session.close()
   line.current=null
  }
 },[access,online,org])
 async function viewContact(id){
  const {data}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',id).single()
  if(data){onOpen(data);open(false)}
  else deviceWarning('Contact unavailable. Refresh Sales.')
 }
 async function changeDevice(kind,value){
  deviceWarning('')
  try{
   if(kind==='audiooutput'){
    await audio.current.setSinkId(value)
    speaker(value)
   }else{
    const job=active.current
    if(job?.connected){
     await job.call.setAudioInDevice(value||'default',muted)
     if(active.current!==job){release(job.call.localStream);return}
    }
    mic(value)
   }
  }catch{deviceWarning('Could not switch audio. Check browser permissions and device settings.')}
 }
 async function transcription(action){
  const job=active.current
  // Never let an old button, duplicate tap or late acknowledgment affect another call.
  if(!job?.connected||job.ended||job.id!==status.callId||job.speech!==speech)return
  const start=action==='agree'
  if(action==='skip'){
   if(speech==='ready')job.setSpeech('skipped')
   return
  }
  if(start?speech!=='ready':action!=='stop'||!['on','autoStarting','uncertain','stopFailed'].includes(speech))return
  job.setSpeech(start?'starting':'stopping')
  try{
   const result=await job.run(start?'transcribe':'end_transcription',start)
   if(result.transcribing!==start)throw Error('Unconfirmed transcription state')
   job.setSpeech(start?'on':'off')
  }catch{
   job.setSpeech(start?'uncertain':'stopFailed')
  }
 }
 useEffect(()=>{
  function offline(){
   setOnline(false)
   setHealth('')
   active.current?.end('Network offline. Reconnect and check history before retrying.',true)
  }
  function online(){setOnline(true);setHealth('')}
  window.addEventListener('offline',offline)
  window.addEventListener('online',online)
  return ()=>{
   window.removeEventListener('offline',offline)
   window.removeEventListener('online',online)
   active.current?.end('Disconnected')
  }
 },[])
 useEffect(()=>{
  if(health!=='Phone checked')return
  const timer=setTimeout(()=>setHealth(''),120000)
  return ()=>clearTimeout(timer)
 },[health])
 async function request(target,signal,incoming,test=false,selection=null,previous=null){
  const session=line.current
  if(!session?.usable())return
  if(access!=='ready'||active.current||signal.aborted||!online)return
  panel(null);pad(false);toneWarning(false);deviceWarning('');sample('')
  const job={id:incoming?.id||crypto.randomUUID(),claim:incoming?crypto.randomUUID():undefined,invites:new Set()}
  const run=job.run=(op,consent=false,extra={})=>voice({...extra,device:session.device,expected:incoming?undefined:job.number,retryOf:previous?.id,id:job.id,company:org,target,op:incoming?'in_'+op:op,consent,review:consent,claim:job.claim})
  const current=()=>active.current===job
  job.setSpeech=value=>{
   if(!current())return
   job.speech=value
   setSpeech(value)
  }
  job.tone=toneQueue((digit,command)=>run('tone',false,{digit,command}),()=>current()&&job.connected&&!job.ended,()=>toneWarning(true))
  const stop=()=>run('stop').catch(()=>{})
  const unpaired=()=>job.call?'Browser audio did not connect.':job.invites.size?'Could not verify this phone invitation.':'Browser did not receive a phone invitation.'
  function end(message,failed=false){
   if(!current())return
   active.current=null
   clearTimeout(job.timeout)
   clearInterval(job.poll)
   job.detach?.()
   signal.removeEventListener('abort',abort)
   if(job.requested||incoming)stop()
   try{job.call?.hangup()?.catch?.(()=>{})}catch{ /* Already ended */ }
   if(failed){
    const reason=/microphone/i.test(message)?'Microphone':/invitation/i.test(message)?'Invitation':/audio/i.test(message)?'Audio':job.dialing?'Call unconfirmed':'Service'
    session.report(reason)
   }
   session.idle()
   pad(false);toneWarning(false)
   release(job.call?.localStream)
   release(job.stream)
   if(failed&&!job.dialing&&!incoming&&!test)message+=' Customer was not dialed.'
   if(job.dialing&&!incoming&&!failed)message=(message?message+' · ':'')+'Log the outcome.'
   show({review:reviewOutcome(job.speech),title:failed?'Connection failed':test?'Phone check':job.dialing?'Call ended':'Call cancelled',
    contact:job.dialing?(incoming?incoming.contact:selection?selection.contact:target):null,detail:message||'Call ended',failed,test,selection,attempt:job.dialing?job.id:null,retry:!selection&&failed&&!test&&!incoming&&!job.dialing&&target?{target,signal}:null})
   if(failed)setHealth('Check phone')
   lock(false);mute(false);setSpeech('');warn('')
   if(job.dialing||incoming)onChange?.()
  }
  const abort=()=>end('Contact changed · call stopped')
  const fail=message=>end(message,true)
  function stage(title,detail,timeout,reason,since){
   if(!current())return
   clearTimeout(job.timeout)
   if(timeout)job.timeout=setTimeout(()=>fail(typeof reason==='function'?reason():reason),timeout)
   show({title,detail,test,since,callId:job.id})
  }
  job.end=end
  active.current=job
  signal.addEventListener('abort',abort)
  setHealth('');lock(true);open(true)
  stage(previous?'Reconnecting':test?'Testing phone':incoming?'Checking incoming call':selection?'Checking number':'Checking contact',test?'Checking Telnyx access. No call will be placed.':'Checking Sales access…',18000,'Phone service timed out.')
  async function answer(){
   if(!current()||job.call||!job.reservation)return
   const call=[...job.invites].find(c=>matchesInvite(c,job.reservation))
   if(!call)return
   job.call=call
   stage('Connecting audio','Phone invitation verified',15000,unpaired)
   try{
    // The SDK reads localStream from the call options during peer creation.
    // Keep the granted stream live so Safari never needs a second permission prompt.
    call.options.localStream=job.stream
    await call.answer({remoteElement:audio.current,video:false})
   }catch{fail('Could not open browser audio. Test your microphone.')}
  }
  async function poll(){
   if(!current()||job.checking)return
   job.checking=true
   if(job.connected&&(!job.sampled||Date.now()-job.sampled>10000)){
    job.sampled=Date.now()
    mediaQuality(job.call.peer?.instance).then(value=>{
     if(current()&&value){sample(value);session.report(null,value)}
    }).catch(()=>{})
   }
   try{
    const state=await run('status')
    if(!current())return
    warn('')
    if(state.ended){
     job.ended=true
     if(state.retryable&&!incoming&&!selection&&!previous&&!job.dialing&&!job.call&&!signal.aborted&&session.usable()){
      const prior={id:job.id,number:job.number}
      end('Browser unavailable.')
      session.reset()
      return request(target,signal,null,false,null,prior)
     }
     if(!job.dialing)fail(incoming?'Incoming call no longer available.':unpaired())
     else end()
    }else if(state.answered&&job.dialing){
     if(!job.connected){
      job.connected=true
      stage('Connected',job.number+(state.recording?' · Recording':' · Audio recording off'),0,null,Date.parse(state.answeredAt)||Date.now())
     }
     // Older servers and routes without automatic review retain the manual flow.
     // A stale poll must never overwrite an explicit stop, skip or failed stop.
     if(!state.recording&&(!job.speech||job.automatic&&!['stopping','off','stopFailed'].includes(job.speech))){
      const phase=state.transcription||'manual'
      job.automatic=phase!=='manual'
      if(!job.automatic)job.setSpeech('ready')
      else if(phase==='starting')job.setSpeech('autoStarting')
      else job.setSpeech(['on','off','unavailable'].includes(phase)?phase:'uncertain')
     }
    }
   }catch{if(current())warn('Live status unavailable · checking again…')}
   finally{job.checking=false}
  }
  async function connected(){
   if(!current()||job.dialing||signal.aborted)return
   job.dialing=true
   signal.removeEventListener('abort',abort)
   session.pulse()
   const unknown='Call unconfirmed. Check history before retrying.'
   stage(incoming?'Joining caller':'Dialing customer',job.number,18000,unknown)
   try{
    if(!incoming)await run('dial')
    if(!current()){stop();return}
    if(!job.connected)stage(incoming?'Joining caller':'Waiting for answer',job.number,incoming?15000:45000,unknown)
   }catch{fail(unknown)}
  }
  try{
   if(selection){
    const {data,error}=await supabase.rpc('sales_quick_dial',{company:org,phone:selection.number,prepare_call:true})
    if(!current())return
    if(error||data?.number!==selection.number||data.contact!==selection.contact||!(data.contact||data.ticket)){
     fail('Number or access changed. Check the number again.')
     return
    }
    target=data.contact||data.ticket
   }
   const warm=session.warm()
   const info=await run(test?'health':warm?'prepare':'token')
   if(!current())return
   if(selection&&info.destination!==selection.number||previous&&previous.number!==info.destination)return fail('Number changed. Check the number again.')
   if(test&&!['ready','pending'].includes(info.device))return fail('Telnyx device unavailable. Ask your manager to check the voice connection.')
   stage('Checking microphone','Allow microphone access in this browser.',30000,'Microphone permission timed out.')
   let stream
   try{stream=await navigator.mediaDevices.getUserMedia({audio:input?{deviceId:{exact:input}}:true})}
   catch(error){fail(micFailure(error));return}
   if(!current()){release(stream);return}
   job.stream=stream
   job.number=incoming?(incoming.name||incoming.caller||'Team callback'):info.destination
   job.notify=({type,call})=>{
     if(test)return
     if(!current()||type!=='callUpdate'||!call)return
     if(call.state==='ringing'&&call.direction==='inbound'){
      job.invites.add(call)
      answer()
     }
     if(call!==job.call)return
     if(call.state==='active'&&!job.detach){
      const detach=monitorAudio(call.peer?.instance,connected,()=>fail(job.dialing?'Browser audio disconnected. Check call history.':unpaired()))
      if(current())job.detach=detach
      else detach()
     }
     if(['hangup','destroy','purge'].includes(call.state)){
      if(job.dialing)end()
      else fail(unpaired())
     }
    }
   stage(test?'Testing phone':'Connecting to phone',previous?'Retrying the browser connection once…':'Signing in to Telnyx…',55000,'Phone registration timed out.')
   try{
    const token=test&&target&&!session.warm()?(await run('token')).token:info.token
    if(!current())return
    if(!await session.start(token,!!incoming)){
     if(test&&!target)return end('Microphone and Sales access checked. Open a callable contact and test again to verify browser registration.')
     if(!current()||!token||!await session.start(token,!!incoming))return fail('Open a callable contact to activate the phone.')
    }
   }catch(error){return fail(error.message.startsWith('Telnyx')?error.message:'Phone registration failed. Check the active tab.')}
   async function reserve(){
     if(!current()||job.requested)return
     if(test){
      setHealth('Phone checked')
      end('Microphone works and this browser registered with Telnyx. No call was placed.')
      return
     }
     job.requested=true
     stage('Connecting to phone','Browser registered · waiting for audio…',25000,unpaired)
     try{
      job.reservation=await run('reserve')
      if(!current()){stop();return}
      job.poll=setInterval(poll,1500)
      answer()
     }catch{if(current())await poll();if(current())fail('Could not reserve the phone. Check for another active call.')}

   }
   await reserve()
  }catch{
   fail(test?'Could not verify Telnyx. Check your network and Sales access.':incoming?'Incoming call unavailable or already answered.':job.stream?'Browser phone connection failed.':'Check contact access, US number and Telnyx setup.')
  }
 }
 const ready=access==='ready'&&online&&phone.owner===true
 const label=!online?'Offline':access==='checking'?'Checking…':access!=='ready'?'Unavailable':!ready?phone.phase:busy?status.test?'Testing…':warning?'Check phone':status.since?'Connected':jobLabel(status.title):micBlocked?'Check phone':health||phone.phase
 function testPhone(){
  if(access==='unavailable')return retry()
  const ids=new Set(targets.current.values())
  const target=ids.size===1?[...ids][0]:null
  return request(target,new AbortController().signal,null,true)
 }
 function check(){
  if(access==='unavailable'||phone.phase==='Test phone')return testPhone()
  if(!ready)line.current?.pulse()
  panel(null);open(true);deviceWarning('')
  show({settings:true,title:label,detail:!ready?'Close the other Sales phone tab or wait for reconnection.':micBlocked?'Allow microphone access in your browser.':'Test your microphone and phone connection without dialing.'})
 }
 return <Phone.Provider value={{request,busy,ready,access,retry,label,phase:status.title,check,targets,org,onOpen,manager,onChange,
   quick,panel:next=>{open(false);panel(next)},dial:selection=>request(null,new AbortController().signal,null,false,selection)}}>
 {quick&&!busy&&<QuickPanel/>}
 {children}
 <SalesIncoming org={org} ready={ready&&!busy&&!micBlocked&&['Ready','Test phone'].includes(phone.phase)} answer={offer=>request(null,new AbortController().signal,offer)}/>
 <audio autoPlay playsInline ref={audio}/>
 {visible&&<aside className="sales-desk-card ch-panel" aria-label="Telnyx dialer" data-tone={status.failed||warning?'error':status.since?'live':'normal'}>
 <div className="ch-status"><div role="status"><small>Telnyx</small><strong>{status.title}</strong></div>
 {status.since&&<CallTimer since={status.since}/>}</div>
 <p>{status.detail}</p>
 {warning&&<p role="alert">{warning}</p>}
 {status.review&&<p className="ch-review-outcome" role="status">{status.review}</p>}
 {busy&&speech&&<section className="sales-transcription" aria-label="AI call summary" data-phase={speech}>
  {speech==='ready'&&<>
   <strong role="status">AI summary · Awaiting consent</strong>
   <p>Ask everyone first. “May we save a written transcript and use AI to summarize and review this call? No audio is saved.”</p>
   <div className="ch-review-choices">
    <button type="button" onClick={()=>transcription('agree')}>Everyone agreed</button>
    <button type="button" onClick={()=>transcription('skip')}>Skip summary</button>
   </div>
  </>}
  {speech==='skipped'&&<p role="status">AI summary skipped · Transcription off</p>}
  {speech==='on'&&<><strong role="status">AI summary · Transcribing both sides</strong>
   <p>Summary runs automatically after the call.</p></>}
  {speech==='off'&&<p role="status">Transcription stopped</p>}
  {speech==='uncertain'&&<p role="alert">Start unconfirmed. Stop transcription or end the call.</p>}
  {speech==='stopFailed'&&<p role="alert">Stop unconfirmed. End the call if consent was withdrawn.</p>}
  {speech==='unavailable'&&<p role="alert">Automatic transcription unavailable for this call.</p>}
  {['starting','autoStarting'].includes(speech)&&<p role="status">Starting transcription for AI summary…</p>}
  {speech==='stopping'&&<p role="status">Stopping transcription…</p>}
  {['on','autoStarting','uncertain','stopFailed'].includes(speech)&&<button type="button" onClick={()=>transcription('stop')}>Stop transcription</button>}
 </section>}
 {quality&&busy&&<small>Audio · {quality}</small>}
 {toneError&&<p role="alert">Tone unconfirmed. Listen to the menu before trying again.</p>}
 {deviceError&&<p role="alert">{deviceError}</p>}
 {status.since&&keypad&&<Keypad active={active}/>}
 {((!busy&&ready)||status.since)&&!keypad&&<details className="ch-devices">
  <summary>Audio devices</summary>
  {['audioinput','audiooutput'].map((kind,i)=>i&&!audio.current?.setSinkId?<small key={kind}>Choose speakers in system settings.</small>:
   <label key={kind}>{i?'Speaker':'Microphone'}
    <select value={i?output:input} onChange={e=>changeDevice(kind,e.target.value)}>
     <option value="">System default</option>
     {devices.filter(d=>d.kind===kind&&d.deviceId!=='default').map((d,n)=><option key={d.deviceId} value={d.deviceId}>{d.label||'Device '+(n+1)}</option>)}
    </select>
   </label>)}
 </details>}
 {!busy&&manager&&<PhoneTeam org={org}/>}
 <div className="ch-actions">
 {busy?<>{!status.test&&<button type="button" disabled={!['Connected','Dialing customer','Waiting for answer','Joining caller'].includes(status.title)} onClick={()=>{
  const call=active.current?.call
  if(!call)return
  if(muted)call.unmuteAudio()
  else call.muteAudio()
  mute(!muted)
 }}>{muted?'Unmute':'Mute'}</button>}
 {status.since&&<button type="button" aria-pressed={keypad} onClick={()=>pad(!keypad)}>Keypad</button>}
 <button type="button" className="ch-end" onClick={()=>active.current?.end(status.test?'Test cancelled.':undefined)}>{status.test?'Cancel test':'End call'}</button></>:<>
 {!status.selection&&status.contact&&onOpen&&<button type="button" onClick={()=>viewContact(status.contact)}>Open contact</button>}
 {status.settings&&ready&&<button type="button" onClick={testPhone}>Test phone</button>}
 {status.selection&&<button type="button" onClick={()=>{
   open(false)
   panel({number:status.selection.number,attempt:status.attempt&&!status.selection.contact?status.attempt:null})
  }}>{status.attempt?(status.selection.contact?'Contact details':'Log outcome'):'Check number'}</button>}
 {status.retry&&!status.retry.signal.aborted&&ready&&<button type="button" onClick={()=>request(status.retry.target,status.retry.signal)}>Retry call</button>}
 <button type="button" onClick={()=>open(false)}>Close</button></>}
 </div>
 </aside>}
 </Phone.Provider>
}
