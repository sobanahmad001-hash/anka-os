import {visibleEvents} from './salesConversations.js'
import {open} from './inbound.mjs'

export const folders=['All conversations','Unread','Website inquiries','Emails','Calls & voicemail','Campaign replies','Inquiries','Incoming','Sent','Drafts','LinkedIn','WhatsApp','Handled','Today']
const time=at=>typeof at==='number'?at:Date.parse(at)||0
const recent=(a,b)=>time(b.at)-time(a.at)
const incoming=e=>['incoming','in','inbound'].includes(e.direction)
const social=e=>['LinkedIn','WhatsApp'].includes(e.kind)
export function threadEvents(card,actor,manager,archive=[]){
 const events=new Map(visibleEvents(card,actor,manager).map(e=>[e.id,e]))
 for(const a of archive){
  if(a.contact&&a.contact!==card.id)continue
  const event=events.get(a.id)
  // Only the mailbox-aware endpoint supplies email contents.
  if(a.kind==='Call'&&event)events.set(a.id,{...event,transcript:!!a.transcript})
  if(social(a))events.set(a.id,{...event,id:a.id,kind:a.kind,direction:a.direction,notes:a.notes||a.summary,at:a.at})
 }
 return [...events.values()].sort(recent)
}
function unread(e){
 if(e.inquiry)return open(e.inquiry.stage)&&!e.inquiry.responded
 if(e.reply)return !e.reply.resolved_at
 if(e.voice)return !e.voice.reviewed
 return incoming(e)&&!e.private
}
export function combine(events){
 const merged=new Map()
 for(const e of events){
  const key=(e.inquiry?'case:':e.reply?'reply:':'activity:')+e.id
  const old=merged.get(key)
  merged.set(key,old?{...old,...e,voice:old.voice||e.voice,transcript:old.transcript||e.transcript}:e)
 }
 return [...merged.values()].sort(recent)
}
export function inboxRows({actor,manager,cards=[],calls=[],inquiries=[],replies=[],logs=[],read=new Set(),drafts={}}){
 const groups=new Map()
 for(const card of cards){
  if(card.archived||!manager&&card.owner!==actor)continue
  groups.set(card.id,{...card,linked:true,events:threadEvents(card,actor,manager,logs.filter(a=>a.contact===card.id)),draft:drafts[card.id]})
 }
 function add(contact,event,name,company,owner){
  const id=contact||event.kind+':'+event.id
  if(!groups.has(id)){
   if(contact||!manager)return
   groups.set(id,{id,name,company,owner,events:[],linked:false})
  }
  groups.get(id).events.push(event)
 }
 for(const v of calls)add(v.contact,{kind:'Call',id:v.id,at:v.at,direction:'incoming',voice:v,
  outcome:v.voicemail?'Voicemail':v.answered?'Answered':'Missed call'},v.name||v.caller||'Private caller','Incoming call')
 for(const i of inquiries){
  if(!manager&&i.agent!==actor)continue
  add(i.contact,{kind:'Inquiry',id:i.request,inquiry:i,at:i.created_at,direction:'in',subject:i.payload?.service||i.payload?.notes||i.source+' inquiry'},
    i.payload?.name||i.payload?.email||'New inquiry',i.payload?.company_name||i.source,i.agent)
 }
 for(const r of replies)add(r.contact,{kind:'Campaign',id:r.id,reply:r,at:r.received_at,direction:'in',subject:r.subject||'Campaign reply'},r.peer||'Unknown sender',r.project)
 return [...groups.values()].map(c=>{
  const events=combine(c.events)
  return {...c,events,top:events[0],unseen:events.filter(e=>unread(e)&&!read.has(e.id)).map(e=>e.id)}
 })
}
export function filterInbox(rows,{folder='All conversations',query='',owner='',stage='All stages',source='All'}={}){
 const q=query.trim().toLowerCase()
 const result=[]
 for(const c of rows){
  if(owner&&(c.owner||'unassigned')!==owner)continue
  function match(e){
   switch(folder){
    case 'Unread':return c.unseen.includes(e.id)
    case 'Website inquiries':case 'Inquiries':{
     const i=e.inquiry
     return i&&(folder==='Website inquiries'?i.source==='Website':source==='All'||source===i.source)&&
      (stage==='All stages'||(stage==='Active'?open(i.stage):stage==='Unassigned'?!i.agent&&open(i.stage):stage===i.stage))
    }
    case 'Campaign replies':return e.reply&&!e.reply.resolved_at
    case 'Handled':return !!e.reply?.resolved_at
    case 'Calls & voicemail':return e.kind==='Call'
    case 'Emails':return e.kind==='Email'
    case 'Incoming':return incoming(e)
    case 'Sent':return e.kind==='Email'&&!e.private&&e.direction==='out'&&e.state==='accepted'
    case 'Today':return new Date(e.at).toDateString()===new Date().toDateString()
    default:return folder==='All conversations'||e.kind===folder
   }
  }
  const top=folder==='Drafts'?c.draft:c.events.find(match)
  if(!top&&!(folder==='All conversations'&&(q||c.draft)))continue
  if(q&&![c.name,c.company,c.email,c.phone,c.draft?.subject,...c.events.flatMap(e=>
   [e.subject,e.notes,e.outcome,e.reply?.campaign,e.reply?.peer,e.voice?.caller,...Object.values(e.inquiry?.payload||{})]
  )].some(s=>typeof s==='string'&&s.toLowerCase().includes(q)))continue
  result.push({...c,top:top||c.draft})
 }
 return result.sort((a,b)=>recent(a.top||{},b.top||{}))
}
