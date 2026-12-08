// Fail closed: formatting may change, but every approved nonempty line must survive.
export function assertApprovedWebsiteCopy(proposal,source){
 if(!source)return
 const text=JSON.stringify(proposal.content)
 for(const line of source.body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
  if(!text.includes(JSON.stringify(line).slice(1,-1)))throw Error('Approved Content wording was omitted or changed. Keep every nonempty source line verbatim in the design content.')
 }
}
