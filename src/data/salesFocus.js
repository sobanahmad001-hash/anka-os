import {queueItems,eligibleCalls,matches} from './salesWork.js'
import {agentDay,needsReview} from './salesDay.js'

export function sourceLabel(value){
 return String(value||'').replace(/\s*[-·|,:#–—]*\s*\brow\s*[:#-]?\s*\d+\s*$/i,'').trim()||'Unspecified'
}
export const smart=[['today','My day'],['promises','Promises'],['replies','Replies'],['follow','Follow-ups'],['new','First contact'],['review','Needs review'],['all','All contacts']]
export function groupsFor(board,now,actor,manager,includeInactive=false){
 const signals=new Map()
 for(const item of board.signals||[]){
  if(!signals.has(item.contact))signals.set(item.contact,[])
  signals.get(item.contact).push(item)
 }
 return queueItems(board.rows,now,actor,manager,includeInactive).filter(r=>manager||r.owner_id===actor).map(r=>{
  const metrics=board.metrics?.[r.id]||{}
  const review=r.tasks.some(t=>needsReview(r,t)||t.category==='first'&&metrics.touched)||!!r.waiting.length||r.declined||!r.owner_id||!!r.blocker&&r.blocker!=='Check number'
  const promise=r.tasks.find(t=>t.category==='promise')
  const source=sourceLabel(r.details.source||r.details.acquisition_source)
  return {...r,metrics,source,review,promise,promiseDue:Date.parse(promise?.due_at)<=now,signals:signals.get(r.id)||[]}
 })
}
export function inList(r,list){
 switch(list){
 case 'all':return true
 case 'today':return !!r.reply||r.priority<=3||!!r.promise||r.review
 case 'promises':return !!r.promise
 case 'replies':return !!r.reply
 case 'follow':return r.tasks.some(t=>!['first','promise','appointment'].includes(t.category))
 case 'new':return !r.metrics.touched&&!r.reply&&!r.declined&&!r.meetings.length&&!r.tasks.some(t=>t.category!=='first')
 case 'review':return r.review
 default:return list.startsWith('campaign:')?r.signals.some(s=>s.campaign===list.slice(9)):list==='source:'+r.source
 }
}
export function visibleRows(rows,{list='today',q='',business='',owner=''}){
 const needle=q.trim().toLowerCase()
 const found=rows.filter(r=>{
  if(owner&&(r.owner_id||'unassigned')!==owner)return false
  const signals=business?r.signals.filter(s=>s.pipeline===business):r.signals
  if(business&&!signals.length||!inList({...r,signals},list))return false
  const d=r.details
  return matches(r,q)||[d.industry,d.location,d.city,d.state,d.source,d.brief,r.source,
   ...signals.flatMap(s=>[s.role,s.location,s.campaign,s.business,s.posted,s.source,s.sheet])].some(x=>String(x||'').toLowerCase().includes(needle))
 })
 // Keep due commitments visible even when the channel requires review.
 const rank=r=>r.promiseDue?0:r.reply?1:r.priority

 return list==='today'||list==='promises'?found.sort((a,b)=>rank(a)-rank(b)||a.due-b.due):found
}
export function focusRows(board,state,now,actor,manager){
 return visibleRows(groupsFor(board,now,actor,manager),state)
}
export function nextInList(board,state,now,actor,manager,current){
 const rows=focusRows(board,state,now,actor,manager)
 const eligible=manager?eligibleCalls(rows,now,actor):agentDay(rows,now,actor,current)
 const safe=eligible.filter(r=>r.id!==current&&!r.review&&!r.declined)
 const due=safe.find(r=>r.promise&&Date.parse(r.promise.due_at)<=now)
 if(due||state.list==='today')return due||safe[0]
 const start=rows.findIndex(r=>r.id===current)
 const ids=new Set(safe.map(r=>r.id))
 return [...rows.slice(start+1),...rows.slice(0,start)].find(r=>ids.has(r.id))
}
export function summaryByCampaign(rows){
 const groups=new Map()
 for(const row of rows){
  for(const s of row.signals){
   const key=JSON.stringify([s.pipeline,s.campaign])
   if(!groups.has(key))groups.set(key,{key,business:s.business,pipeline:s.pipeline,campaign:s.campaign,openings:0,contacts:new Map()})
   const group=groups.get(key)
   group.contacts.set(row.id,row)
   if(s.role)group.openings++
  }
 }
 return [...groups.values()].map(g=>{
  const contacts=[...g.contacts.values()]
  return {...g,contacts:contacts.length,companies:new Set(contacts.map(r=>(r.details.company_name||r.name).trim().toLowerCase())).size,
   unassigned:contacts.filter(r=>!r.owner_id).length,attempts:contacts.reduce((n,r)=>n+(r.metrics.attempts||0),0),
   connected:contacts.filter(r=>r.metrics.connected).length,review:contacts.filter(r=>r.review).length,
   held:contacts.filter(r=>r.meetings.some(m=>m.business_pipeline===g.pipeline&&m.state==='held')).length,
   qualified:contacts.filter(r=>r.meetings.some(m=>m.business_pipeline===g.pipeline&&m.deal)).length}
 })
}
export function sourceTotals(funnel){
 const totals=new Map()
 for(const f of funnel||[]){
  const source=sourceLabel(f.source)
  if(!totals.has(source))totals.set(source,{source})
  const group=totals.get(source)
  for(const [k,v] of Object.entries(f))if(typeof v==='number')group[k]=(group[k]||0)+v
 }
 return [...totals.values()]
}
