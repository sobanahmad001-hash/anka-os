export function parseCampaigns(value){
 return value.split('\n').map(s=>s.trim()).filter(Boolean)
}

export function campaignView(project,name){
 if(project.status!=='ready'||!project.business||!project.campaigns.includes(name))return null
 return {business:project.business,list:'campaign:'+name,q:'',owner:''}
}

// Use the existing viewer-filtered board. Never request extra rows for counts.
export function projectMetrics(project,board,actor,manager){
 if(!board?.rows||!board.signals)return null
 const ids=new Set(board.signals.filter(s=>s.pipeline===project.business&&project.campaigns.includes(s.campaign)).map(s=>s.contact))
 const contacts=board.rows.filter(r=>ids.has(r.id)&&!r.inactive&&(manager||r.owner_id===actor))
 const held=contacts.filter(r=>r.meetings?.some(m=>m.business_pipeline===project.business&&m.state==='held'))
 return {contacts:contacts.length,held:held.length}
}
