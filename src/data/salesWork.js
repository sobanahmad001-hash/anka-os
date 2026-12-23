export function queueItems(rows, now=Date.now(),actor,manager=true,includeInactive=false){
 return rows.filter(r=>includeInactive||!r.inactive).map(r=>{
  const waiting=manager?[]:r.tasks.filter(t=>t.assignee!==actor)
  const open=r.tasks.filter(t=>manager||t.assignee===actor).sort((a,b)=>Number(b.category==='promise'&&Date.parse(b.due_at)<=now)-Number(a.category==='promise'&&Date.parse(a.due_at)<=now)||Date.parse(a.due_at)-Date.parse(b.due_at))
  const task=open[0], due=Date.parse(task?.due_at)
  const review=r.blocker||!r.owner_id||task?.category==='declined'
  const paused=!task&&waiting.length>0
  const priority=review?6:paused?5:due<=now?(task.category==='promise'?0:2):r.reply?1:!task&&!r.last_touch?3:task?4:5
  return {...r,tasks:open,waiting,task,priority,due,label:r.blocker||(paused?'Waiting for team':null)||(!r.owner_id?'Unassigned':task?.category==='declined'?'Review decline':r.reply?'Reply waiting':task?.title||(!r.last_touch?'First contact':'Review next step'))}
 }).sort((a,b)=>a.priority-b.priority||a.due-b.due||a.name.localeCompare(b.name))
}
export function matches(row,query){
 const q=query.trim().toLowerCase(), d=row.details
 return !q||[row.name,d.email,d.company_name,d.phone,row.label].some(v=>String(v||'').toLowerCase().includes(q))||
 (/^[+() .0-9-]+$/.test(q)&&!!q.replace(/\D/g,'')&&String(d.phone||'').replace(/\D/g,'').includes(q.replace(/\D/g,'')))
}
export function localTime(date){
 if(!date)return ''
 const d=new Date(date)
 return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
export function receiptKey(actor,target,p){
 return JSON.stringify([actor,target,p])
}
export function callMetrics(row){
 const d=row.details||{}
 const outgoing=row.kind==='Call'&&['outgoing','out'].includes(d.direction)
 return [Number(outgoing),Number(outgoing&&['Telnyx','CallHippo'].includes(d.source)&&d.outcome==='completed'&&/^[1-9][0-9]*$/.test(String(d.duration_seconds))),Number(row.kind==='Meeting'&&d.event==='accept'&&!!d.meeting)]
}

export function nextContact(rows,current,now,actor,manager){
 return eligibleCalls(queueItems(rows,now,actor,manager),now,actor).find(r=>r.id!==current)
}
export function eligibleCalls(rows,now,actor){
 return rows.filter(r=>r.owner_id===actor&&String(r.details?.phone||'').trim()&&
  !(Date.parse(r.last_touch)>r.due)&&!r.blocker&&!r.declined&&!r.waiting.length&&r.priority<=3&&(!r.task||r.due<=now)&&
  !['appointment','declined','proposal'].includes(r.task?.category)&&
  !r.meetings?.some(m=>['pending','accepted'].includes(m.state)))
}
export function meetingLabel(m){
 if(['pending','accepted'].includes(m.state)){
  if(['queued','sending'].includes(m.calendar_state))return 'Google update pending · check invitation'
  if(m.calendar_state==='declined')return 'Prospect declined · follow up'
  if(m.calendar_state==='tentative')return 'Tentative · follow up'
  if(m.calendar_state==='needsAction')return 'Invited · awaiting RSVP'
  if(m.calendar_state&&m.calendar_state!=='accepted')return 'Calendar unconfirmed · check invitation before retrying'
 }
 return m.state==='pending'?'Awaiting closer':m.state!=='accepted'?m.state:
  m.invite==='confirmed'&&m.link?'Prospect confirmed':'Closer accepted · awaiting confirmation'
}


// All-time metrics, restricted to the active contacts returned by sales_work_board.
export function teamSummary(board,now=Date.now()){
 const rows=queueItems(board.rows||[],now,null,true)
 const meetings=rows.flatMap(r=>r.meetings||[])
 const calls=board.activity_totals||[],deals=board.deals||[]
 function performance(agent){
  const logs=calls.filter(a=>!agent||a.id===agent)
  const booked=meetings.filter(m=>(!agent||m.booked_by===agent)&&m.accepted_at&&m.state!=='cancelled')
  const owned=deals.filter(d=>d.qualified!==false&&(!agent||d.owner===agent))
  const won=owned.filter(d=>d.state==='won').length
  const decided=won+owned.filter(d=>d.state==='lost').length
  const inventory=rows.filter(r=>agent?r.owner_id===agent:!!r.owner_id)
  return {
   assigned:inventory.length,
   due:inventory.reduce((n,r)=>n+r.tasks.filter(t=>Date.parse(t.due_at)<=now&&!(Date.parse(r.last_touch)>Date.parse(t.due_at))&&(!agent||t.assignee===agent)).length,0),
   ready:inventory.filter(r=>r.tasks.every(t=>t.assignee===r.owner_id)&&eligibleCalls([r],now,r.owner_id).length).length,
   calls:logs.reduce((n,a)=>n+a.dialed,0),connected:logs.reduce((n,a)=>n+a.connected,0),
   interested:agent?logs.reduce((n,a)=>n+a.interested,0):(board.funnel||[]).reduce((n,f)=>n+f.interested,0),
   booked:booked.length,held:booked.filter(m=>m.state==='held').length,
   pending:meetings.filter(m=>m.state==='pending'&&(!agent||m.booked_by===agent)).length,
   won,decided,winRate:decided?Math.round(won*100/decided)+'%':'—'
  }
 }
 const money=new Map()
 let incomplete=0
 for(const d of deals){
  if(d.qualified===false||!['open','won'].includes(d.state))continue
  const currency=String(d.currency||'').trim().toUpperCase()
  if(!/^[A-Z]{3}$/.test(currency)||!/^\d+(?:\.\d{1,2})?$/.test(String(d.amount))||!Number.isSafeInteger(Math.round(Number(d.amount)*100))){incomplete++;continue}
  const group=money.get(currency)||{currency,open:0,won:0}
  group[d.state]+=Math.round(Number(d.amount)*100)
  money.set(currency,group)
 }
 return {total:performance(),agents:(board.agents||[]).map(a=>({...a,...performance(a.id)})),money:[...money.values()],incomplete}
}
