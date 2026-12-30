export const lanes={
 Prospecting:['New','Research ready','Contacted','Follow-up','Interested','Requested','Invited','Confirmed','Restricted'],
 Closing:['Discovery','Qualified','Proposal','Negotiation','Nurture','Lost'],
 Delivery:['Won','Owner approval','Onboarding','Returned','Kickoff']
}

export function prospectStage(row){
 if(row.declined||row.latest_outcome==='Do not call')return 'Restricted'
 if(row.latest_outcome==='Interested')return 'Interested'
 if(row.reply||row.tasks.some(t=>['retry','promise','nurture','interested'].includes(t.category)))return 'Follow-up'
 if(row.last_contact)return 'Contacted'
 if(row.intel?.state==='ready'||row.preparation?.state==='ready')return 'Research ready'
 return 'New'
}

export function reminder(row,now){
 const tasks=row.tasks.filter(t=>Date.parse(t.due_at)<=now)
 const p=tasks.find(t=>t.category==='promise')
 if(p){
  const recent=Date.parse(row.last_contact)>Date.parse(p.promised_at||p.due_at)
  return {rank:recent?1:0,reason:recent?'Check newer activity':'Promise due',due:p.due_at}
 }
 if(row.reply)return {rank:2,reason:'Reply waiting',due:row.reply}
 if(tasks.length)return {rank:3,reason:'Follow-up due',due:tasks[0].due_at}
 return {rank:6,reason:row.task?.title||'',due:row.task?.due_at}
}

function commercial(d){
 if(d.state==='lost')return 'Lost'
 if(d.state==='won')return d.accepted?'Kickoff':d.returned?'Returned':d.handed?'Onboarding':d.review_requested?'Owner approval':'Won'
 const stage=(d.milestone||d.stage||'').toLowerCase()
 return ({proposal:'Proposal',negotiation:'Negotiation',nurture:'Nurture'})[stage]||'Qualified'
}
const reminders={
 Won:'Prepare delivery handoff',Returned:'Revise scope and resubmit',
 'Owner approval':'Owner review required',Onboarding:'Awaiting delivery acceptance',Kickoff:'Kickoff created',
 Discovery:'Record qualification or a follow-up'
}

export function lifecycle(rows,deals,now){
 const records=[],seen=new Set(),byId=new Map((deals||[]).map(d=>[d.id,d]))
 function add(row,stage,meeting,deal,action){
  const note=reminder(row,now)
  const due=deal?.due||(meeting?.state==='pending'||meeting?.state==='accepted'?meeting.starts:null)
  let reason=action||reminders[stage]
  if(deal?.state==='open')reason=!deal.due?'Missing next step':Date.parse(deal.due)<=now?'Deal action due':'Next deal action'
  const urgent=reason&&['Missing next step','Deal action due','Revise scope and resubmit','Owner review required'].includes(reason)
  const rank=Math.min(note.rank,urgent||action?2:6)
  records.push({row,stage,deal,meeting,rank,due:note.rank<2?note.due:due||note.due,
   reason:[note.rank<6&&note.reason,reason].filter(Boolean).join(' · ')||note.reason||row.blocker||'Open contact'})
 }
 for(const row of rows){
  if(row.inactive)continue
  const meetings=row.meetings||[]
  let linked=false
  for(const m of meetings){
   const deal=byId.get(m.deal)
   if(!deal)continue
   linked=true
   if(seen.has(deal.id))continue
   seen.add(deal.id)
   add(row,commercial(deal),m,deal)
  }
  const active=meetings.filter(m=>['pending','accepted'].includes(m.state))
  for(const m of active){
   if(m.calendar_state==='sending')add(row,'Requested',m,null,'Verify pending send')
   else if(m.state==='pending')add(row,'Requested',m,null,Date.parse(m.starts)<=now?'Choose another time':Date.parse(m.hold_until)<=now?'Hold released · Recheck time':'Approval needed')
   else if(m.calendar_state==='declined')add(row,'Follow-up',m,null,'Guest declined · Agree next step')
   else if(Date.parse(m.ends)<=now)add(row,'Discovery',m,null,'Record attendance')
   else if(m.invite==='confirmed'||m.calendar_state==='accepted')add(row,'Confirmed',m,null,'Prepare discovery')
   else if(m.calendar_state||m.invite==='sent')add(row,'Invited',m,null,'Check RSVP')
   else add(row,'Requested',m,null,'Confirm guest invitation')
  }
  if(active.length||linked)continue
  const last=meetings[0]
  if(last?.state==='held'&&!last.deal)add(row,'Discovery',last)
  else if(['missed','cancelled'].includes(last?.state)&&!(Date.parse(row.last_contact)>Date.parse(last.ends)))add(row,'Follow-up',last,null,'Review meeting recovery')
  else add(row,prospectStage(row))
 }
 return records.sort((a,b)=>a.rank-b.rank||(Date.parse(a.due)||Infinity)-(Date.parse(b.due)||Infinity)||a.row.name.localeCompare(b.row.name))
}
