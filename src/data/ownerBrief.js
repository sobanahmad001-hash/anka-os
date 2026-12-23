// Build a view over the original records. Keep contact details, private notes
// and staff identities out of the summary, including the chat reference.
import {steps,discoverySaved} from './sphereProduction.js'

export function decisionBrief({work,decisions,contacts,plans=[]},now){
 const rows=[],groups=new Map(),covered=new Set(),seen=new Set()
 const key=t=>JSON.stringify([t.type,t.id,t.kind,t.card])
 let independent=0
 for(const w of work){
  if(w.done||w.held)continue
  const {p,r,target}=w
  const reason=r.dependency||(r.requiresDesign&&r.visualWait)
  if(!r.dependency&&!r.delivery?.hold&&!r.approved&&(!r.visualWait||!r.copy))independent++
  const milestone=/^M([0-7])\b/.exec(reason||'')?.[1]
  if(!milestone)continue
  // Visual-only dependencies still allow copy to progress.
  if(r.dependency||r.copy)covered.add(key(target))
  const id=p.project+'/'+milestone
  if(!groups.has(id))groups.set(id,{p,milestone,items:new Set()})
  groups.get(id).items.add(key(target))
 }
 for(const p of plans){
  if(!p.decisions?.[1]&&!p.cards.length&&Object.hasOwn(p,'draft')){
   const saved=discoverySaved(p)
   rows.push({scope:'Sphere',tag:saved?'M1':'M0',level:1,at:null,target:{type:'project',id:p.project},
     title:p.name+' · '+(saved?'Review plan':'Discovery'),note:'Sphere manager · Check discovery and service scope before assigning work.'})
  }
 }
 for(const {p,milestone,items} of groups.values()){
  rows.push({scope:'Sphere',tag:'M'+milestone,level:1,at:null,target:{type:'project',id:p.project},
   title:p.name+' · '+(steps[milestone]||'Discovery'),note:'Sphere manager · '+(milestone==='3'&&p.brand==='changed'?'Compare changed frames. ':milestone==='1'&&!p.services?.length?'Check active services. ':'')+'Review once for '+items.size+' affected '+(items.size===1?'item':'items')+'. Recheck each item before release.'})
 }
 const sales=new Map(contacts.map(r=>[r.id,r]))
 for(const row of decisions){
  const {target,scope,tag,at}=row,id=key(target)
  if(covered.has(id)||seen.has(id))continue
  if(scope==='Sphere'){
   rows.push({...row,note:'Sphere manager · '+(tag==='Hold'?'Reconcile delivery history before proceeding.':row.note)})
  }else if(target.type==='contact'){
   const c=sales.get(target.id)
   if(!c)continue
   const past=['Needs closer','Prepare'].includes(tag)&&Date.parse(at)<now
   const due=c.tasks.filter(t=>t.category==='promise'&&Date.parse(t.due_at)<now)
   const promise=due.length>0
   const last=Math.max(0,...(c.history||[]).filter(h=>h.outcome).map(h=>Date.parse(h.occurred_at)||0))
   const date=promise?due[0].due_at:at
   const activity=Math.max(Date.parse(c.last_touch)||0,last)
   const later=date&&activity>=Date.parse(date)&&activity<=now
   const title=promise?'Check an outstanding promise':past?'Confirm a past meeting outcome':tag==='Overdue'?'Reconcile a follow-up':tag==='Reply waiting'?'Review an incoming reply':'Review an upcoming meeting'
   const action=later?'Later activity recorded. Check the outcome before contacting again.':promise?'Confirm delivery or agree a new date.':past||tag==='Overdue'?'Check the last outcome and correct the date if needed.':'Confirm the next action in Sales.'
   rows.push({...row,level:promise?0.5:past||later?3:row.level,title,tag:promise?'Promise':past?'Outcome':tag,at:date,note:'Sales manager · '+action})
  }else{
   rows.push({...row,title:['Handoff','Won'].includes(tag)?'Confirm delivery handoff':'Confirm the next deal action',note:'Sales manager · Review the deal and its agreed scope.'})
  }
  seen.add(id)
 }
 const order=r=>Date.parse(r.at)||Infinity
 rows.sort((a,b)=>a.level-b.level||order(a)-order(b))
 return {rows,independent,checked:now}
}

export function briefReference(brief,scope){
 return {checkedAt:new Date(brief.checked).toISOString(),timeZone:'Asia/Karachi',
  decisions:brief.rows.filter(r=>!scope||r.scope===scope).slice(0,3).map(({scope,title,note,at,tag})=>({scope,title,note,at,tag})),
  ...(scope==='Sales'?{}:{availableForPreparation:brief.independent})}
}

// Acknowledging a snapshot only saves opaque fingerprints on this device.
// It never closes an item, creates a task or approves a milestone.
export async function reviewIndex(brief){
 const hashes=await Promise.all(brief.rows.map(async r=>{
  const bytes=new TextEncoder().encode(JSON.stringify([r.target,r.tag,r.at,r.title,r.note]))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
 }))
 return {at:brief.checked,hashes}
}
export function changesSince(index,previous){
 if(!Array.isArray(previous?.hashes)||!Number.isFinite(previous.at)||previous.at>index.at)return null
 const old=new Set(previous.hashes),current=new Set(index.hashes)
 return {at:previous.at,added:index.hashes.filter(x=>!old.has(x)).length,absent:previous.hashes.filter(x=>!current.has(x)).length}
}
