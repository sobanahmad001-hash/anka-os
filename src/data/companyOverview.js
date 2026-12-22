// Owner only. Discard identities, employee dates, contact data and remote IDs.
export function companyOverview(data){
 if(!data || !Array.isArray(data.links)||!Array.isArray(data.work)||!Array.isArray(data.people)||!Number.isFinite(Date.parse(data.at)))throw Error('Unavailable')
 const current=t=>{const age=Date.parse(data.at)-Date.parse(t);return age>=0&&age<20*60000}
 const service=source=>{
  const last=data.connectors?.[source]
  const accounts=data.links.filter(l=>l.source===source&&l.kind==='account'&&l.remote)
  return {last:last||null,online:current(last),linked:accounts.length,current:accounts.filter(l=>current(l.observed)&&l.state?.status==='active').length}
 }
 const hr=service('hrm'),engineering=service('diversify')
 const mapped=new Set(data.links.filter(l=>l.source==='hrm'&&l.kind==='account'&&l.remote&&l.state?.status==='active'&&current(l.observed)).map(l=>l.target))
 const coverage={available:0,away:0,partial:0}
 for(const p of data.people)if(mapped.has(p.uid)&&Object.hasOwn(coverage,p.availability))coverage[p.availability]++
 const work=new Map(data.work.map(w=>[w.id,w]))
 const tasks=[]
 for(const link of data.links){
  if(link.source!=='diversify'||link.kind!=='task'||!link.remote)continue
  const w=work.get(link.target)
  const fresh=engineering.online&&current(link.observed)&&typeof link.state?.status==='string'&&!!link.state.status.trim()
  tasks.push({title:w?[w.name,w.label].filter(Boolean).join(' / '):'Source work unavailable',
   stage:w?.stage||'Unknown',status:fresh?link.state.status:'Check in Diversify',fresh,at:link.observed||null})
 }
 return {at:data.at,hr,engineering,coverage,tasks}
}

export async function readCompany(client,org,signal){
 const {data,error}=await client.rpc('anka_people',{p_org:org,op:'read'}).abortSignal(signal)
 signal.throwIfAborted()
 if(error)throw Error('Check access')
 return companyOverview(data)
}
export function handoffRows(deals){
 return (deals||[]).filter(d=>d.state==='won').map(d=>({title:d.name,id:d.id,
  state:d.accepted?'Accepted':d.handed?'Awaiting acceptance':'Confirm destination'}))
}
