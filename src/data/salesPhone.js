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
