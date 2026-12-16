export function queueItems(rows, now=Date.now(),actor,manager=true){
 return rows.map(r=>{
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
 return [Number(outgoing),Number(outgoing&&d.outcome==='completed'&&d.duration_seconds>0),Number(row.kind==='Meeting'&&d.event==='accept'&&!!d.meeting)]
}

export function nextContact(rows,current,now,actor,manager){
 return eligibleCalls(queueItems(rows,now,actor,manager),now,actor).find(r=>r.id!==current)
}
export function eligibleCalls(rows,now,actor){
 return rows.filter(r=>r.owner_id===actor&&String(r.details?.phone||'').trim()&&
  !r.blocker&&!r.declined&&!r.waiting.length&&r.priority<=3&&(!r.task||r.due<=now)&&
  !['appointment','declined','proposal'].includes(r.task?.category)&&
  !r.meetings?.some(m=>['pending','accepted'].includes(m.state)))
}
export function meetingLabel(m){
 return m.state==='pending'?'Awaiting closer':m.state!=='accepted'?m.state:
  m.invite==='confirmed'&&m.link?'Prospect confirmed':'Closer accepted · awaiting confirmation'
}

