import {needsReview} from './salesDay.js'

export function navigation(manager,businesses=[]){
 const deals=manager||businesses.some(b=>b.rights?.includes('pricing'))
 return [['today',manager?'Overview':'My Day'],['communications','Inbox'],[manager?'assign':'leads','Leads'],['contacts','Contacts'],
  ...(deals?[['deals','Deals']]:[]),['calendar','Calendar'],
  ...(manager?[['activity','Reports'],['team','Team & settings']]:[]),['profile','My Profile']]
}

export function canWorkDeal(business,deal,actor){
 return deal.owner===actor&&business?.rights?.includes('pricing')===true
}

export function leadRows(rows,actor){
 return rows.filter(r=>!r.inactive&&r.owner_id===actor&&!r.declined&&!r.last_touch&&!r.reply&&
  !r.meetings?.length&&!r.tasks?.some(t=>t.category!=='first'||t.assignee!==actor))
}

export function exceptions(rows,now){
 const items=new Map()
 for(const row of rows){
  for(const t of row.tasks||[]){
   const time=Date.parse(t.due_at)
   if(!(time<=now)||!t.id)continue
   const rank=t.category==='promise'&&!needsReview(row,t)?0:needsReview(row,t)?1:3
   items.set(t.id,{row,id:t.id,rank,type:['Promise due','Review history','','Follow-up due'][rank],title:t.title,time})
  }
  if(row.reply){
   const time=Date.parse(row.reply),id='reply-'+row.id
   items.set(id,{row,id,rank:2,type:'Reply waiting',time,minutes:Math.max(0,Math.floor((now-time)/60000))})
  }
 }
 return [...items.values()].sort((a,b)=>a.rank-b.rank||a.time-b.time)
}

export function revenueByCurrency(deals){
 const seen=new Set(),totals=new Map()
 for(const d of deals){
  if(!d.qualified||!d.id||seen.has(d.id)||!['open','won'].includes(d.state)||
    !/^[A-Z]{3}$/.test(d.currency)||!/^\d+(\.\d{1,2})?$/.test(String(d.amount)))continue
  const cents=Math.round(Number(d.amount)*100)
  const group=totals.get(d.currency)||{currency:d.currency,won:0,open:0}
  if(!Number.isSafeInteger(group[d.state]+cents))continue
  seen.add(d.id)
  group[d.state]+=cents
  totals.set(d.currency,group)
 }
 return [...totals.values()]
}
