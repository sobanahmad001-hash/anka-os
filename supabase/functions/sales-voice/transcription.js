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
