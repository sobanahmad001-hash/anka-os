// Keep the server's per-lead routing even for a mixed-territory batch.
// A suggestion never mutates a prospect or skips the confirmation screen.
export function suggestedSplit(plan, batch, rows, state, selectedIds = []) {
 if (!['ready','review'].includes(state)) return []
 const available = new Map(rows.filter(r=>r.state===state && !r.restriction && !r.archived && !r.owner).map(r=>[r.id,r]))
 const selection = new Set(selectedIds)
 const result = []
 for(const a of plan){
  if(!a.enabled || !Number.isInteger(a.remaining) || a.remaining<1)continue
  let left=a.remaining
  for(const p of a.items){
   if(left--<=0)break
   if(p.batch!==batch || p.state!==state || (selection.size&&!selection.has(p.id)))continue
   const r=available.get(p.id)
   if(!r)continue
   available.delete(p.id)
   result.push({id:r.id,revision:r.revision,...(state==='ready'?{agent:a.id,suggested:true}:{})})
  }
 }
 return result
}
