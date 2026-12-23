import {matchesInvite,elapsed,micFailure,monitorAudio,registerPhone} from '../data/salesPhone.js'
import {QuickPanel} from './SalesQuickDial.jsx'
import SalesIncoming from './SalesIncoming.jsx'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function voice(body){
 const {data,error}=await supabase.functions.invoke('sales-voice',{body,...(body.op.endsWith('status')?{timeout:6500}:{})})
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

export default function VoicePhone({Phone,org,children,onChange,access,retry,onOpen,manager}){
 const active=useRef(null),audio=useRef(null),targets=useRef(new Map())
 const [online,setOnline]=useState(navigator.onLine!==false),[health,setHealth]=useState(''),[warning,warn]=useState('')
 const [status,show]=useState({}),[busy,lock]=useState(false),[muted,mute]=useState(false)
 const [visible,open]=useState(false)
 const [quick,panel]=useState(null)
 const [speech,setSpeech]=useState('')
 async function transcription(start){
  const job=active.current
  if(!job||job.pending||!job.connected)return
  if(start&&speech!=='ready')return
  job.pending=true
  setSpeech(start?'starting':'stopping')
  try{
   const result=await job.run(start?'transcribe':'end_transcription',start)
   if(active.current===job)setSpeech(result.transcribing?'on':'off')
  }catch{
   if(active.current===job)setSpeech(start?'uncertain':'stopFailed')
  }finally{job.pending=false}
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
 async function request(target,signal,incoming,test=false,selection=null){
  if(access!=='ready'||active.current||signal.aborted||!online)return
  panel(null)
  const job={id:incoming?.id||crypto.randomUUID(),claim:incoming?crypto.randomUUID():undefined,invites:new Set()}
  const run=job.run=(op,consent=false)=>voice({id:job.id,company:org,target,op:incoming?'in_'+op:op,consent,review:consent,claim:job.claim})
  const current=()=>active.current===job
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
   job.closePhone?.()
   release(job.stream)
   if(failed&&!job.dialing&&!incoming&&!test)message+=' Customer was not dialed.'
   if(job.dialing&&!incoming&&!failed)message=(message?message+' · ':'')+'Log the outcome.'
   show({title:failed?'Connection failed':test?'Phone check':job.dialing?'Call ended':'Call cancelled',
    detail:message||'Call ended',failed,test,selection,attempt:job.dialing?job.id:null,retry:!selection&&failed&&!test&&!incoming&&!job.dialing&&target?{target,signal}:null})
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
   show({title,detail,test,since})
  }
  job.end=end
  active.current=job
  signal.addEventListener('abort',abort)
  setHealth('');lock(true);open(true)
  stage(test?'Testing phone':incoming?'Checking incoming call':selection?'Checking number':'Checking contact',test?'Checking Telnyx access. No call will be placed.':'Checking Sales access…',18000,'Phone service timed out.')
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
   try{
    const state=await run('status')
    if(!current())return
    warn('')
    if(state.ended){
     if(!job.dialing)fail(incoming?'Incoming call no longer available.':unpaired())
     else end()
    }else if(state.answered&&job.dialing&&!job.connected){
     job.connected=true
     if(!state.recording)setSpeech('ready')
     stage('Connected',job.number+(state.recording?' · Recording':' · Audio recording off'),0,null,Date.parse(state.answeredAt)||Date.now())
    }
   }catch{if(current())warn('Live status unavailable · checking again…')}
   finally{job.checking=false}
  }
  async function connected(){
   if(!current()||job.dialing||signal.aborted)return
   job.dialing=true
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
   const [{TelnyxRTC},info]=await Promise.all([import('@telnyx/webrtc'),run(test?'health':'token')])
   if(!current())return
   if(selection&&info.destination!==selection.number)return fail('Number changed. Check the number again.')
   if(test&&!['ready','pending'].includes(info.device))return fail('Telnyx device unavailable. Ask your manager to check the voice connection.')
   stage('Checking microphone','Allow microphone access in this browser.',30000,'Microphone permission timed out.')
   let stream
   try{stream=await navigator.mediaDevices.getUserMedia({audio:true})}
   catch(error){fail(micFailure(error));return}
   if(!current()){release(stream);return}
   job.stream=stream
   if(test&&!target){
    end('Microphone and Sales access checked. Open a callable contact and test again to verify browser registration.')
    return
   }
   job.number=incoming?(incoming.name||incoming.caller||'Team callback'):info.destination
   job.closePhone=registerPhone({
    incoming:!!incoming,
    open:async alternate=>{
     // The no-call test uses the same authorization as Call. It never claims,
     // reserves or dials. A retry obtains a fresh short-lived login.
     const auth=test||alternate?await run('token'):info
     if(!current())return
     if(!test&&alternate&&auth.destination!==job.number){
      fail('Contact number changed. Reopen the contact.')
      return
     }
     const client=new TelnyxRTC({login_token:auth.token,enableCallRecording:false,
      ...(alternate?{region:'eu',skipLastVoiceSdkId:true}:{})})
     client.remoteElement=audio.current
     return client
    },
    progress:(alternate,socket)=>stage(test?'Testing phone':'Connecting to phone',
     (alternate?'Backup route · ':'')+(socket?'Signing in to Telnyx…':'Opening secure phone connection…')),
    failed:reason=>fail(reason==='disconnected'?'Phone disconnected. Check history before retrying.':
     reason==='network'?'Cannot reach Telnyx. Try another network or Chrome, then test the phone.':
     'Telnyx sign-in failed. Close other Sales tabs and test the phone again.'),
    notification:({type,call})=>{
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
    },
    ready:async()=>{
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
      job.poll=setInterval(poll,2000)
      answer()
     }catch{fail('Could not reserve the phone. Check for another active call.')}
    }
   })
  }catch{
   fail(test?'Could not verify Telnyx. Check your network and Sales access.':incoming?'Incoming call unavailable or already answered.':job.stream?'Browser phone connection failed.':'Check contact access, US number and Telnyx setup.')
  }
 }
 const ready=access==='ready'&&online
 const label=!online?'Offline':access==='checking'?'Checking…':!ready?'Unavailable':busy?status.test?'Testing…':warning?'Check phone':status.since?'Connected':jobLabel(status.title):health||'Test phone'
 function check(){
  if(access==='unavailable')return retry()
  const ids=new Set(targets.current.values())
  const target=ids.size===1?[...ids][0]:null
  return request(target,new AbortController().signal,null,true)
 }
 return <Phone.Provider value={{request,busy,ready,access,retry,label,phase:status.title,check,targets,org,onOpen,manager,onChange,
   quick,panel:next=>{open(false);panel(next)},dial:selection=>request(null,new AbortController().signal,null,false,selection)}}>
 {quick&&!busy&&<QuickPanel/>}
 {children}
 <SalesIncoming org={org} ready={ready&&!busy} answer={offer=>request(null,new AbortController().signal,offer)}/>
 <audio autoPlay playsInline ref={audio}/>
 {visible&&<aside className="sales-desk-card ch-panel" aria-label="Telnyx dialer" data-tone={status.failed||warning?'error':status.since?'live':'normal'}>
 <div className="ch-status"><div role="status"><small>Telnyx</small><strong>{status.title}</strong></div>
 {status.since&&<CallTimer since={status.since}/>}</div>
 <p>{status.detail}</p>
 {warning&&<p role="alert">{warning}</p>}
 {busy&&speech&&<div className="sales-transcription">
  {speech==='ready'&&<>
   <p>Ask everyone first. “May we save a written transcript and use AI to summarize and review this call? No audio is saved.”</p>
   <button type="button" onClick={()=>transcription(true)}>Everyone agreed · Start transcript</button>
   <button type="button" onClick={()=>setSpeech('skipped')}>Continue without transcript</button>
  </>}
  {speech==='skipped'&&<small>Transcription off</small>}
  {speech==='on'&&<p role="status">Transcribing both sides · Audio recording off</p>}
  {speech==='off'&&<p role="status">Transcription stopped</p>}
  {speech==='uncertain'&&<p role="alert">Start unconfirmed. Stop transcription or end the call.</p>}
  {speech==='stopFailed'&&<p role="alert">Stop unconfirmed. End the call if consent was withdrawn.</p>}
  {['starting','stopping'].includes(speech)&&<p role="status">Updating transcription…</p>}
  {['on','uncertain','stopFailed'].includes(speech)&&<button type="button" onClick={()=>transcription(false)}>Stop transcription</button>}
 </div>}
 <div className="ch-actions">
 {busy?<>{!status.test&&<button type="button" disabled={!['Connected','Dialing customer','Waiting for answer','Joining caller'].includes(status.title)} onClick={()=>{
  const call=active.current?.call
  if(!call)return
  if(muted)call.unmuteAudio()
  else call.muteAudio()
  mute(!muted)
 }}>{muted?'Unmute':'Mute'}</button>}
 <button type="button" className="ch-end" onClick={()=>active.current?.end(status.test?'Test cancelled.':undefined)}>{status.test?'Cancel test':'End call'}</button></>:<>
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
