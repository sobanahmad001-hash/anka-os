export function contactReply(question,contact,activities=[],tasks=[],notes='') {
 const details=contact?.details||{}
 const q=question.toLowerCase()
 if (/notes?|pasted/.test(q)) return notes||'Paste the information into Call notes first.'
 if (/history|last call|activity/.test(q)) return activities.length?activities.slice(0,4).map(a=>a.kind+' · '+a.summary).join('\n'):'No activities recorded for this contact.'
 if (/callback|follow.?up|tasks?/.test(q)) return tasks.filter(t=>!t.completed_at).map(t=>t.title+(t.due_at?' · '+new Date(t.due_at).toLocaleString():'')).join('\n')||'No open follow-ups recorded.'
 if (/contact|phone|email|brief|prepare|company|calling|website/.test(q)) return [contact?.name,details.company_name,details.industry,details.phone,details.email,details.company_website,details.company_evidence&&('Recorded evidence: '+details.company_evidence),notes&&('Your notes: '+notes)].filter(Boolean).join('\n')||'Select a CRM contact or paste the call details into Call notes.'
 return 'I can show a call brief, contact details, recent activity, open follow-ups or your pasted notes. Web audits are a later capability.'
}
export function boundedPosition(x,y,width,height,viewportWidth,viewportHeight){
 return {left:Math.max(0,Math.min(x,viewportWidth-width)),top:Math.max(0,Math.min(y,viewportHeight-height))}
}
