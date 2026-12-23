// Shared presentation model. The server also enforces access and mailbox redaction.
const stamp=x=>typeof x==='number'?x:Date.parse(x)||0
const recent=(a,b)=>stamp(b.at??b.occurred_at)-stamp(a.at??a.occurred_at)
const short=text=>text.length>230?text.slice(0,227).replace(/\s+\S*$/,'')+'…':text
const missed=/^(no answer|left voicemail|voicemail|busy|wrong number|failed|unanswered|cancelled|canceled)$/i
function describe(call){
  const statements=call.recap?.statements?.map(s=>s.summary?.trim()).filter(Boolean).join(' ')
  const prefix=call.outcome+' · '
  const notes=call.notes?.trim()||(call.outcome&&call.summary?.startsWith(prefix)?call.summary.slice(prefix.length).trim():'')
  const text=notes||statements||(missed.test(call.outcome)?call.outcome:'No recap saved.')
  const source=notes?'Agent notes':statements?(call.recap.partial?'Partial recording summary':'Recording summary'):'Call outcome'
  return {...call,at:call.at??call.occurred_at,text:short(text),source}
}
export function recap(events){
  const calls=events.filter(e=>e.kind==='Call').sort(recent)
  if(!calls.length)return null
  const latest=describe(calls[0])
  const earlier=calls.slice(1).find(c=>!missed.test(c.outcome)&&describe(c).text!=='No recap saved.')
  if(earlier&&(missed.test(latest.outcome)||latest.text==='No recap saved.'))latest.previous=describe(earlier)
  return latest
}
export function nextPromise(tasks=[]){
  return tasks.filter(t=>!t.completed&&!t.completed_at&&t.category==='promise')
    .sort((a,b)=>stamp(a.due??a.due_at)-stamp(b.due??b.due_at))[0]||null
}
export function visibleEvents(contact,actor,manager){
  if(!contact||contact.archived||(!manager&&actor!==contact.owner))return []
  return contact.events.map(e=>e.kind==='Email'&&(e.private||e.actor!==actor)?
    {kind:e.kind,id:e.id,at:e.at,direction:e.direction,private:true}:e).sort(recent)
}
export function canWrite(contact,actor,manager,connected){
  return !!(connected&&contact&&!contact.archived&&!contact.email_stop&&!contact.declined&&
    (manager||actor===contact.owner)&&/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]+$/i.test(contact.email))
}
export function folderEvent(events,folder){
  return events.find(e=>{
    if(folder==='All')return true
    if(folder==='Calls')return e.kind==='Call'
    if(e.kind!=='Email'||e.private)return false
    if(folder==='Inbox')return e.direction==='in'
    return folder==='Sent'&&e.direction==='out'&&e.state==='accepted'
  })
}
export function pickContacts(cards,actor,manager,folder,query,drafts){
  const q=query.trim().toLowerCase()
  const rows=[]
  for(const c of cards){
    if(c.archived||(!manager&&c.owner!==actor))continue
    const events=visibleEvents(c,actor,manager)
    const draft=drafts[actor]?.[c.id]
    const top=folder==='Drafts'?draft:folderEvent(events,folder)
    if(!top&&folder!=='All')continue
    if(![c.name,c.company,c.phone,c.email,top?.subject,...events.map(e=>e.subject)].some(v=>v?.toLowerCase().includes(q))&&q)continue
    rows.push({...c,events,top})
  }
  return rows.sort((a,b)=>recent(a.top||{},b.top||{}))
}
export const appendOnce=(events,item)=>events.some(e=>e.id===item.id)?events:[item,...events]
export const replySubject=s=>(/^re:/i.test(s)?s:'Re: '+s).replace(/[\r\n]/g,' ').slice(0,240)

// Keep stored drafts unsigned. The reviewed text is also the transport retry key.
export function signedBody(body,signature){
 const sig=signature?.trim(),end=body.trimEnd()
 if(!sig||!end||end===sig||end.endsWith('\n'+sig))return body
 return end+'\n\n'+sig
}
