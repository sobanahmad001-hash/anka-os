// The SIP leg can have a different session ID. A conflicting pair always
// vetoes a match, even if another identifier appears correct.
export function matchesInvite(call,reservation){
 if(call?.direction!=='inbound'||call.state!=='ringing'||!reservation)return false
 const {pair,leg,session}=reservation
 const {customHeaders,clientState}=call.options||{}
 const tags=Array.isArray(customHeaders)?customHeaders.filter(h=>h?.name?.toLowerCase()==='x-anka-pair').map(h=>h.value):[]
 if(clientState){
  try{
   const state=atob(clientState).split(':')
   if(state[1]==='agent'&&state.length===3||state[0]==='pickup'&&state.length===4)tags.push(state.at(-1))
  }catch{ /* Unrelated SIP metadata is not an identity. */ }
 }
 if(tags.length)return !!pair&&tags.every(value=>value===pair)
 const ids=call.telnyxIDs
 return !!((leg&&ids?.telnyxLegId===leg)||(session&&ids?.telnyxSessionId===session))
}

export function elapsed(start,now){
 const seconds=Math.max(0,Math.floor((now-start)/1000))
 return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
}

export function micFailure(error){
 if(error?.name==='NotAllowedError')return 'Microphone blocked. Allow microphone access for this site.'
 if(error?.name==='NotFoundError')return 'No microphone found. Connect a microphone.'
 return 'Microphone unavailable. Close other audio apps and check site permissions.'
}

// Telnyx "active" confirms signaling. ICE must also have a working media path
// before a customer dial is safe. Older Safari versions may expose ICE only.
export function monitorAudio(peer,onReady,onFailure){
 if(!peer?.addEventListener){onFailure();return ()=>{}}
 let started=false,disposed=false
 function update(){
  if(disposed)return
  const state=peer.connectionState||peer.iceConnectionState
  if(['failed','closed'].includes(state)||peer.iceConnectionState==='failed')onFailure()
  else if(!started&&['connected','completed'].includes(state)){
   started=true
   onReady()
  }
 }
 function dispose(){
  disposed=true
  peer.removeEventListener('connectionstatechange',update)
  peer.removeEventListener('iceconnectionstatechange',update)
 }
 peer.addEventListener('connectionstatechange',update)
 peer.addEventListener('iceconnectionstatechange',update)
 update()
 return dispose
}

// The SDK emits ready after a successful gateway registration. A second
// gateway query is a new network round trip and can remain pending forever.
// Only retry before ready, never replay a reservation or a customer call.
export function registerPhone({open,ready,failed,progress,notification,incoming=false,timeout=26000}){
 let generation=0,client,timer,registered=false,closed=false
 function dispose(device){
  try{device?.disconnect()?.catch?.(()=>{})}catch{ /* Already closed */ }
 }
 function close(){
  closed=true
  clearTimeout(timer)
  dispose(client)
  client=null
 }
 async function start(alternate){
  const id=++generation
  const current=()=>!closed&&generation===id
  let socket=false
  function failure(){
   if(!current())return
   clearTimeout(timer)
   if(!registered&&!alternate&&!incoming){
    const previous=client
    client=null
    generation++
    dispose(previous)
    start(true)
   }else{
    closed=true
    failed(registered?'disconnected':socket?'registration':'network')
   }
  }
  progress?.(alternate,false)
  timer=setTimeout(failure,incoming?13000:timeout)
  try{
   const device=await open(alternate)
   if(!current()){dispose(device);return}
   client=device
   device.on('telnyx.socket.open',()=>{
    if(!current()||registered)return
    socket=true
    progress?.(alternate,true)
   })
   device.on('telnyx.error',failure)
   device.on('telnyx.socket.close',failure)
   device.on('telnyx.notification',event=>{if(current())notification?.(event)})
   device.on('telnyx.ready',()=>{
    if(!current()||registered)return
    clearTimeout(timer)
    registered=true
    ready()
   })
   await device.connect()
  }catch{failure()}
 }
 start(false)
 return close
}

// The phone stays signed in. Media and invite matching belong to a single job.
export function phoneLine({lease,login,connect,active,update}){
 const device=crypto.randomUUID()
 let owner=false,closed=false,client,opening,cancel,renewing=false,registeredAt=0
 let phase='Connecting',quality,fault,heartbeat,backoff=0,reconnect,deadline
 function disconnect(){
  clearTimeout(reconnect)
  registeredAt=0
  client?.()
  client=null
  cancel?.()
  cancel=null
  opening=null
 }
 function state(value){
  phase=value
  if(!closed)update({owner,phase})
 }
 function lost(label){
  owner=false
  disconnect()
  state(label)
  const job=active()
  if(job&&!job.dialing)job.end('Phone session expired. Check the active tab.',true)
 }
 function recover(){
  if(!owner||closed||active())return
  clearTimeout(reconnect)
  reconnect=setTimeout(()=>start().catch(()=>{}),Math.min(30000,2000*2**backoff++))
 }
 function start(token,incoming=false){
  clearTimeout(reconnect)
  if(!owner||closed)return Promise.reject(Error('Phone unavailable'))
  if(registeredAt)return Promise.resolve(true)
  if(opening)return opening
  state(backoff?'Reconnecting':'Connecting')
  let resolve,reject
  const pending=new Promise((yes,no)=>{resolve=yes;reject=no})
  opening=pending
  cancel=()=>reject(Error('Phone session closed'))
  async function open(){
   try{
    const auth=token?{token}:await login(device)
    if(opening!==pending)return
    if(auth.pending){
     opening=cancel=null
     state('Test phone')
     resolve(false)
     return
    }
    client=registerPhone({
     incoming,
     open:async alternate=>connect(alternate?(await login(device)).token:auth.token,alternate),
     notification:event=>active()?.notify?.(event),
     ready(){
      opening=cancel=null
      registeredAt=Date.now()
      backoff=0
      state('Ready')
      resolve(true)
      pulse()
     },
     failed:failure
    })
   }catch{if(opening===pending)failure()}
  }
  function failure(reason){
   reject(Error(reason==='network'?'Cannot reach Telnyx. Check your network.':'Telnyx sign-in failed. Test the phone again.'))
   disconnect()
   fault='Registration'
   state('Reconnecting')
   const job=active()
   if(job?.requested)job.end('Phone disconnected. Check history before retrying.',true)
   recover()
  }
  open()
  return pending
 }
 async function pulse(){
  if(closed||renewing)return
  renewing=true
  const issue=fault
  try{
   const result=await lease(device,!owner?'Connecting':active()?.dialing?'On call':phase==='Test phone'||issue?'Check phone':phase,quality,issue)
   if(closed){if(result)lease(device,'release').catch(()=>{});return}
   if(!result){lost('Active elsewhere');return}
   clearTimeout(deadline)
   deadline=setTimeout(()=>{if(!active()?.dialing)lost('Reconnecting')},50000)
   if(issue===fault)fault=null
   if(!owner){
    owner=true
    start().catch(()=>{})
   }else if(!active()&&registeredAt&&Date.now()-registeredAt>6*3600000){
    disconnect()
    start().catch(()=>{})
   }
  }catch{if(!closed&&!owner)state('Reconnecting')}
  finally{renewing=false}
 }
 function close(){
  closed=true
  clearInterval(heartbeat)
  clearTimeout(deadline)
  disconnect()
  if(owner)lease(device,'release').catch(()=>{})
  owner=false
 }
 heartbeat=setInterval(pulse,15000)
 pulse()
 return {device,close,pulse,start,reset:disconnect,warm:()=>!!registeredAt,
  usable:()=>owner&&!closed,report(issue,sample){
   if(issue)fault=issue
   if(sample)quality=sample
   pulse()
  },idle(){
   if(!registeredAt&&!opening&&phase!=='Test phone')recover()
   pulse()
  }}
}

export async function mediaQuality(peer){
 if(!peer?.getStats)return
 const stats=await peer.getStats()
 let sample
 stats.forEach(s=>{
  if(s.type!=='inbound-rtp'||s.kind!=='audio'||!s.packetsReceived)return
  const lost=Math.max(0,s.packetsLost||0)
  sample=s.jitter>0.04||lost/(lost+s.packetsReceived)>.03?'Poor':'Good'
 })
 return sample
}

// Queue menu input in order. A timeout is ambiguous, so drop queued tones on failure.
export function toneQueue(send,current,failed){
 let pending=Promise.resolve(),generation=0
 return digit=>{
  if(!/^[0-9*#]$/.test(digit)||!current())return
  const sequence=generation
  pending=pending.then(async()=>{
   if(sequence!==generation||!current())return
   try{await send(digit,crypto.randomUUID())}
   catch{generation++;if(current())failed()}
  })
  return pending
 }
}
