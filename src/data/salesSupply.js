// All projections are read-only. Assignment is a separate, revision-checked transaction.
function localDate(time,timezone){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time))
}
const active=m=>['pending','accepted'].includes(m.state)
export function forecast(a,rows){
 const zero={...a,today:0,need:0,held:0,fresh:0}
 if(!a.enabled||!a.day||!a.weekdays?.length||a.eligible===false)return zero
 const days=[]
 for(let i=0;i<36&&days.length<5;i++){
  const date=new Date(a.day+'T12:00Z')
  date.setUTCDate(date.getUTCDate()+i)
  if(a.weekdays.includes(date.getUTCDay()||7))days.push(date.toISOString().slice(0,10))
 }
 if(!days.length)return zero
 const busy=days.map(()=>new Set()),first=days.map(()=>new Set())
 const dayIndex=time=>time?days.findIndex(day=>day>=localDate(time,a.timezone)):0
 for(const r of rows){
  if(r.inactive||r.declined)continue
  const owned=r.owner_id===a.id
  const meetings=(r.meetings||[]).filter(active)
  for(const m of meetings)if((m.closer||r.owner_id)===a.id)busy[dayIndex(m.starts)]?.add(r.id)
  const tasks=r.tasks||[]
  for(const t of tasks)if(t.category!=='first'&&t.assignee===a.id)busy[dayIndex(t.due_at)]?.add(r.id)
  if(!owned)continue
  if(r.reply)busy[0].add(r.id)
  if(!r.reply&&!r.blocker&&!r.last_touch&&!r.last_contact&&!meetings.length&&r.details?.phone&&
   tasks.every(t=>t.category==='first'&&t.assignee===a.id))first[dayIndex(tasks[0]?.due_at)]?.add(r.id)
 }
 let spare=0,need=0,today=0
 const capacity=a.capacity??a.allowance
 days.forEach((day,i)=>{
  spare+=first[i].size
  const room=Math.max(0,capacity-busy[i].size-(day===a.day?(a.todayCalls||0):0))
  const gap=Math.max(0,room-spare)
  spare=Math.max(0,spare-room)
  need+=gap
  if(day===a.day)today=Math.min(a.remaining,gap)
 })
 return {...a,today,need,held:busy[0].size,fresh:first[0].size}
}

export function distribution(campaign,agents,stock){
 const {spec}=campaign
 const team=agents.filter(a=>a.enabled&&a.sector===spec.sector&&a.city?.toLowerCase()===spec.city.toLowerCase()&&(!spec.region||a.state===spec.region))
 const available=new Map()
 for(const p of stock)if(campaign.status==='live'&&p.campaign===campaign.id&&p.eligible&&p.state==='ready'&&!p.contact)available.set(p.id,p)
 const picks=[],assigned=new Map()
 for(const p of available.values()){
  const load=a=>assigned.get(a.id)||0
  const best=team.filter(a=>load(a)<a.today&&(!p.region||a.state===p.region)).sort((a,b)=>load(a)/a.today-load(b)/b.today)[0]
  if(!best)break
  assigned.set(best.id,load(best)+1)
  picks.push({id:p.id,revision:p.revision,agent:best.id,campaign:campaign.id})
 }
 const need=team.reduce((n,a)=>n+a.need,0)
 return {team,need,picks,ready:available.size,short:Math.max(0,need-available.size)}
}

export function reviewQueue(rows,queue){
 const work=new Map()
 for(const q of queue){
  if(!q.contact||work.has(q.contact)||!rows.some(r=>r.id===q.contact))continue
  work.set(q.contact,{id:q.contact,name:q.name,reason:q.newer?'Check newer activity':(q.kind||'Promise')+' due'})
 }
 for(const r of rows){
  if(work.has(r.id)||r.inactive||r.declined)continue
  const reason=r.reply?'Reply waiting':!r.owner_id?'Unassigned':r.last_contact&&!r.tasks?.length&&!r.meetings?.some(active)?'Check next action':''
  if(reason)work.set(r.id,{id:r.id,name:r.name,reason})
 }
 return [...work.values()]
}

export function campaignResults(campaign,stock,rows,deals){
 const contacts=new Map(stock.filter(p=>p.campaign===campaign.id&&p.contact).map(p=>[p.contact,p.since||campaign.started]))
 const held=new Set(),linked=new Set()
 for(const r of rows)if(contacts.has(r.id))for(const m of r.meetings||[]){
  if(m.business_pipeline!==campaign.pipeline||Date.parse(m.starts)<Date.parse(contacts.get(r.id)))continue
  if(m.state==='held')held.add(m.id)
  if(m.deal)linked.add(m.deal)
 }
 const qualified=(deals||[]).filter(d=>linked.has(d.id)&&d.qualified)
 return {held:held.size,qualified:qualified.length,won:qualified.filter(d=>d.state==='won').length}
}

// Shared territory agents have one workload, even if multiple services target the same city.
export function sharedCapacity(campaign,campaigns,agents){
 return agents.map(a=>{
  const group=campaigns.filter(c=>c.status==='live'&&c.spec.sector===a.sector&&c.spec.city.toLowerCase()===a.city?.toLowerCase()&&(!c.spec.region||c.spec.region===a.state))
  const index=group.findIndex(c=>c.id===campaign.id)
  if(index<0||group.length<2)return a
  const share=n=>Math.floor(n/group.length)+Number(index<n%group.length)
  return {...a,today:share(a.today),need:share(a.need)}
 })
}
