// One command on the customer leg captures both tracks. No audio recording.
export function transcriptionCommand(id) {
  return {command_id:id,transcription_engine:'Telnyx',transcription_tracks:'both'}
}

export function finalSegment(data) {
  if (data?.is_final!==true || typeof data.transcript!=='string') return null
  const line=data.transcript.trim()
  if (!line || line.length>16000) return null
  const track=['inbound','outbound'].includes(data.transcription_track)?data.transcription_track:'unknown'
  return {track,line}
}

// Both signed connection events and authenticated status polls supply the
// persisted call, never the client's request. Only the SQL claim winner starts.
export async function automaticReview(call,incoming,{claim,api,transcript,defer}){
  if(!call || (incoming
    ? !call.connected||call.ended||call.greeting||call.recording||!call.claim
    : !call.answered||call.stopped||call.finished||call.recording))return
  const ctx={id:call.id,company:call.org,agent:incoming?call.picked:call.agent,incoming,
    ...(incoming?{claim:call.claim}:{})}
  try{
    const state=await claim(ctx)
    if(!state?.command||!state.control)return state?.phase||'uncertain'
    const path='calls/'+encodeURIComponent(state.control)+'/actions/transcription_'
    const start=async()=>{
      try{
        await api(path+'start',transcriptionCommand(state.command))
        if(await transcript('confirmed',{...ctx,command:state.command}))return
      }catch{ /* A timeout can still mean the provider started capture. */ }
      // A stop can win while start is in flight. Use a fresh command so the
      // provider cannot deduplicate this against a stop sent before the start.
      await api(path+'stop',{command_id:crypto.randomUUID()}).catch(()=>{})
    }
    // The webhook already has one background task. A recovering status poll
    // must return promptly even if the provider takes several seconds.
    if(defer)defer(start())
    else await start()
    return 'starting'
  }catch{
    // Losing transcript status must never interrupt phone service.
    return 'uncertain'
  }
}
