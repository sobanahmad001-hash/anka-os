export const steps=[
 ['discovery','Run discovery meetings'],
 ['pricing','Qualify opportunities and record pricing'],
 ['proposal','Record proposals'],
 ['negotiation','Record negotiations'],
 ['close','Close won or lost deals'],
 ['handoff','Request delivery approval']
]

export function setStep(current,key,enabled){
 const selected=new Set(current)
 const parents={pricing:'discovery',proposal:'pricing',negotiation:'pricing',close:'pricing',handoff:'close'}
 if(enabled){
  for(let step=key;step;step=parents[step])selected.add(step)
 }else{
  selected.delete(key)
  for(const [child,parent] of Object.entries(parents))if(!selected.has(parent))selected.delete(child)
 }
 return steps.map(([step])=>step).filter(step=>selected.has(step))
}

export function meetingAccess(board,meeting,actor,manager){
 const business=board.businesses?.find(b=>b.id===meeting.business_pipeline)
 const mine=actor===meeting.closer
 const has=key=>mine&&(manager||business?.rights?.includes(key)===true)
 const discovery=has('discovery')
 const pricing=discovery&&has('pricing')
 const deals=manager?board.deals:board.my_deals
 const deal=deals?.find(d=>d.id===meeting.deal&&d.owner===actor)
 return {
  name:business?.name,discovery,pricing,
  decision:pricing&&deal?.state==='open',
  proposal:pricing&&has('proposal'),negotiation:pricing&&has('negotiation'),
  close:pricing&&has('close'),
  handoff:deal?.state==='won'&&pricing&&(manager?business?.rights?.includes('manage'):has('close')&&has('handoff'))&&!meeting.handoff_requested_at
 }
}
