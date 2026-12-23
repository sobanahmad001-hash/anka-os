import SalesIncoming from './SalesIncoming.jsx'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function voice(body){
 const {data,error}=await supabase.functions.invoke('sales-voice',{body})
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

export default function VoicePhone({Phone,org,children,onChange,access,retry}){
 const active=useRef(null),audio=useRef(null)
 const [status,show]=useState(''),[busy,lock]=useState(false),[muted,mute]=useState(false)
 const [visible,open]=useState(false)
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
 useEffect(()=>()=>active.current?.end('Disconnected'),[])
 async function request(target,signal,incoming){
  if(access!=='ready'||active.current||signal.aborted)return
  const job={id:incoming?.id||crypto.randomUUID(),target,company:org,claim:incoming?crypto.randomUUID():undefined}
  // Keep SDK objects, timers and dialer state out of JSON requests.
  const run=job.run=(op,consent=false)=>voice({id:job.id,company:org,target,op:incoming?'in_'+op:op,consent,review:consent,claim:job.claim})
  const current=()=>active.current===job
  function end(message='Call ended'){
   if(!current())return
   active.current=null
   clearTimeout(job.timeout)
   clearInterval(job.poll)
   signal.removeEventListener('abort',abort)
   if(job.requested||incoming)run('stop').catch(()=>{})
   try{job.call?.hangup()}catch{ /* Already ended */ }
   try{job.client?.disconnect()}catch{ /* Already disconnected */ }
   show(typeof message==='string'?message:'Call ended')
   lock(false);mute(false);setSpeech('')
   if(job.dialing||incoming)onChange?.()
  }
  const abort=()=>end('Contact changed · call stopped')
  job.end=end
  active.current=job
  signal.addEventListener('abort',abort)
  lock(true);show(incoming?'Answering · checking microphone…':'Checking contact and microphone…');open(true)
  job.timeout=setTimeout(()=>end('Connection timed out. Check history before retrying.'),55000)
  async function answer(){
   if(!current()||job.call||!job.session)return
   const call=job.incoming?.find(c=>c.telnyxIDs?.telnyxSessionId===job.session)
   if(!call)return
   job.call=call
   try{await call.answer()}catch{end('Microphone unavailable')}
  }
  async function connected(){
   if(!current()||job.dialing||signal.aborted)return
   job.dialing=true
   show(incoming?'Connecting '+job.number:'Calling '+job.number)
   try{
    const data=incoming?{}:await run('dial')
    if(!current()){run('stop').catch(()=>{});return}
    clearTimeout(job.timeout)
    show(incoming?'Incoming call · '+job.number:'Ringing '+job.number+(data.recording?' · Recording on answer':''))
    job.poll=setInterval(async()=>{
     if(job.checking)return
     job.checking=true
     try{
      const state=await run('status')
      if(!current())return
      if(state.ended)end()
      else if(state.answered){
       if(!job.connected&&!state.recording)setSpeech('ready')
       job.connected=true
       show('Connected '+job.number+(state.recording?' · Recording':' · Audio recording off'))
      }
     }catch{if(current())show('Status unavailable · end call if disconnected')}
     finally{job.checking=false}
    },4000)
   }catch{end('Call unconfirmed. Check history before retrying.')}
  }
  try{
   const [{TelnyxRTC},{token,destination}]=await Promise.all([import('@telnyx/webrtc'),run('token')])
   if(!current())return
   const stream=await navigator.mediaDevices.getUserMedia({audio:true})
   stream.getTracks().forEach(t=>t.stop())
   if(!current())return
   job.number=incoming?(incoming.name||incoming.caller||'Team callback'):destination
   const client=job.client=new TelnyxRTC({login_token:token})
   client.remoteElement=audio.current
   client.on('telnyx.error',()=>end('Phone connection failed. Check history before retrying.'))
   client.on('telnyx.notification',({type,call})=>{
    if(!current()||type!=='callUpdate'||!call)return
    if(call.state==='ringing'&&call.direction==='inbound'){
     job.incoming=[...(job.incoming||[]),call]
     answer()
    }
    if(call!==job.call)return
    if(call.state==='active')connected()
    if(['hangup','destroy','purge'].includes(call.state))end()
   })
   client.on('telnyx.ready',async()=>{
    if(!current()||job.requested)return
    job.requested=true
    show('Connecting audio…')
    try{
     const {session}=await run('reserve')
     if(!current()){run('stop').catch(()=>{});return}
     job.session=session
     answer()
    }catch{end('Could not start phone. Check history before retrying.')}
   })
   await client.connect()
  }catch{end(incoming?'Call unavailable or already answered. Check microphone access.':'Check microphone access, US phone number and Telnyx setup.')}
 }
 return <Phone.Provider value={{request,busy,ready:access==='ready',access,retry}}>
 {children}
 <SalesIncoming org={org} ready={access==='ready'&&!busy} answer={offer=>request(null,new AbortController().signal,offer)}/>
 <audio autoPlay ref={audio}/>
 {visible&&<aside className="sales-desk-card ch-panel" aria-label="Telnyx dialer">
 <strong>Telnyx</strong><p role="status">{access==='checking'?'Checking Sales access…':access==='unavailable'?'Calling unavailable. Check your Sales access.':status||'Use Call on a US contact.'}</p>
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
 {busy?<><button onClick={()=>{
  const call=active.current?.call
  if(!call)return
  if(muted)call.unmuteAudio()
  else call.muteAudio()
  mute(!muted)
 }}>{muted?'Unmute':'Mute'}</button> <button onClick={()=>active.current?.end()}>End call</button></>:<>
 <button onClick={()=>open(false)}>Close</button></>}
 </aside>}
 </Phone.Provider>
}
