// A work suggestion opens a record only. Dial and send keep their own server checks.
export function emailDetails(contact) {
 const peer=(contact.details?.email||contact.details?.verified_email||contact.details?.public_email||'').trim().toLowerCase()
 const verification=contact.intel?.report?.verification
 const restricted=contact.email_stop||contact.declined||
  (verification?.status==='invalid'&&verification.value?.trim().toLowerCase()===peer)
 const valid=/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]+$/.test(peer)&&peer.length<=254
 return {peer,valid,restricted}
}

export function needsReview(row,task=row.task) {
 return Date.parse(row.last_touch)>Date.parse(task?.due_at)
}

export function defaultKind(row) {
 if(needsReview(row))return 'Note'
 if(row.reply&&['LinkedIn','WhatsApp'].includes(row.reply_channel))return row.reply_channel
 const {valid,restricted}=emailDetails(row)
 const phone=!row.blocker&&!row.declined&&String(row.details?.phone||'').trim()
 if(valid&&!restricted&&(row.reply||!phone))return 'Email'
 return phone&&!row.reply?'Call':'Note'
}

// Input is queueItems output, including actor-specific tasks and team holds.
export function agentDay(rows,now,actor,current) {
 if(!actor)return []
 const work=[]
 for(const row of rows){
  if(row.id===current||row.owner_id!==actor||row.declined||row.waiting.length||
     row.meetings?.some(m=>['pending','accepted'].includes(m.state))||
     ['appointment','declined','proposal'].includes(row.task?.category))continue
  const due=row.due<=now
  const promise=due&&row.task?.category==='promise'
  const review=due&&needsReview(row)
  const first=row.task?due&&row.task.category==='first':!row.last_touch
  if(!row.reply&&!due&&!first)continue
  const reviewOnly=defaultKind(row)==='Note'
  if(reviewOnly&&!row.reply&&!due)continue
  const rank=promise?0:row.reply?1:due&&(!first||review)?2:3
  const reason=promise?(review||reviewOnly?'Review promise':'Promise due'):
   review?'Review history':row.reply?'Reply waiting':reviewOnly?'Check contact details':first?'First contact':'Follow-up due'
  const time=rank===1?Date.parse(row.reply):row.due
  work.push({...row,reason,rank,time:Number.isFinite(time)?time:Infinity})
 }
 return work.sort((a,b)=>a.rank-b.rank||a.time-b.time||a.name.localeCompare(b.name))
}
