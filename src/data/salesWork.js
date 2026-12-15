export function queueItems(rows, now=Date.now()){
 return rows.map(r=>{
  const open=r.tasks.slice().sort((a,b)=>Number(b.category==='promise'&&Date.parse(b.due_at)<=now)-Number(a.category==='promise'&&Date.parse(a.due_at)<=now)||Date.parse(a.due_at)-Date.parse(b.due_at))
  const task=open[0], due=Date.parse(task?.due_at)
  const review=r.blocker||!r.owner_id||task?.category==='declined'
  const priority=review?6:r.reply?0:due<=now?(task.category==='promise'?1:2):!task&&!r.last_touch?3:task?4:5
  return {...r,task,priority,due,label:r.blocker||(!r.owner_id?'Unassigned':task?.category==='declined'?'Review decline':r.reply?'Reply waiting':task?.title||(!r.last_touch?'First contact':'Review next step'))}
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
