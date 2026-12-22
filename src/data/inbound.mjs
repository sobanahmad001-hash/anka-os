export const sources=['Website','Email','Phone','WhatsApp','Facebook','Instagram','LinkedIn','Referral']
export const stages=['New','Assigned','Contacted','Qualified','Discovery','Proposal','Negotiation','Won','Lost','Nurturing','Spam']
export const open=s=>!['Won','Lost','Spam'].includes(s)
export function summary(rows){
 const all=rows.filter(x=>x.stage!=='Spam'), answered=all.filter(x=>x.minutes!=null)
 const amount=arr=>arr.reduce((v,r)=>v+Number(r.amount||0),0)
 const wins=all.filter(x=>x.stage==='Won')
 return {total:all.length,won:wins.length,revenue:amount(wins),pipeline:amount(all.filter(r=>open(r.stage))),waiting:all.filter(r=>open(r.stage)&&r.minutes==null).length,response:answered.length?Math.round(answered.reduce((s,r)=>s+Number(r.minutes),0)/answered.length):null,qualified:all.filter(r=>r.qualified_at).length}
}
export function groups(rows,key){
 const m=new Map()
 for(const row of rows){const k=key(row)||'Unknown';if(!m.has(k))m.set(k,[]);m.get(k).push(row)}
 return [...m].map(([k,v])=>[k,summary(v)])
}
