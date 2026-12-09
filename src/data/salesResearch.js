const playbooks={
 generic:{opener:'What happens after a customer first gets in touch?',listen:'Who owns the next step, response time, and where the customer journey slows down.',action:'Map an enquiry from first contact to its next milestone.',outcome:'Establish a response-time baseline and a named owner.'},
 real_estate:{opener:'When a buyer or seller asks about a listing or neighborhood, how does that enquiry reach the right agent?',listen:'Buyer versus seller intent, listing or locality, agent routing, and follow-up ownership.',action:'Trace one listing or neighborhood enquiry through agent assignment and follow-up.',outcome:'Measure time to agent response and appointments booked from enquiries.'},
 hvac:{opener:'When a warranty or service call arrives, how do you confirm coverage and get the right technician dispatched?',listen:'Warranty eligibility, equipment details, dispatch ownership, parts availability, and callback delays.',action:'Trace one warranty ticket from intake through coverage verification and dispatch.',outcome:'Measure dispatch time, missing equipment details, and repeat visits.'}
}

export function suggestPlaybook(industry=''){
 if(/real estate|realty|brokerage/i.test(industry))return 'real_estate'
 if(/hvac|heating|air conditioning/i.test(industry))return 'hvac'
 return 'generic'
}
export function prepareBrief(record,playbook=suggestPlaybook(record.details?.industry),match='unconfirmed',evidence=[],hypothesis=''){
 const guide=playbooks[playbook]||playbooks.generic
 return {company:record.name,playbook,match,evidence:match==='confirmed'?evidence:[],hypothesis:hypothesis.trim(),question:guide.opener,listen:guide.listen}
}
export function evidenceStatus(b){
 if(b.match==='ambiguous')return 'Ambiguous company match'
 if(b.match!=='confirmed')return 'Confirm company identity'
 if(!b.evidence.some(e=>e.role==='strength'))return 'Insufficient evidence for a strength'
 return 'Rep-reviewed evidence'
}
export function sourceLines(b){
 return b.evidence.map(e=>(e.role==='strength'?'Strength':'Observation')+' · '+e.text+' ('+e.date+', '+e.url+')')
}
export function auditDraft(b,call){
 const guide=playbooks[b.playbook]||playbooks.generic
 return [b.company+' — client audit draft','Evidence reviewed',...(sourceLines(b).length?sourceLines(b):['Insufficient public evidence.']), 'Prospect-confirmed answer',call.speaker+' · '+call.at+' · '+call.answer,'Prioritized actions','1. '+call.next,'Intended outcome: confirm completion and review the result with '+call.speaker+'.','2. '+guide.action,'Intended outcome: '+guide.outcome,'Assumptions to validate',b.hypothesis||'No additional hypothesis recorded.','Measurement','Agree a baseline, owner and review date before forecasting results.'].join('\n\n')
}
export function researchReply(question,brief,call){
 const q=question.toLowerCase()
 if(/cost|provider|search the web/.test(q))return 'Manual research mode. No provider request or charge. Add the URL and date of each source you reviewed.'
 if(/answer|confirm|said/.test(q))return call?.answer?call.speaker+' reported: '+call.answer:'No prospect-confirmed answer has been recorded.'
 if(/source|strength|evidence|observation/.test(q))return [evidenceStatus(brief),...sourceLines(brief)].join('\n')
 if(/next|handoff|appointment/.test(q))return call?.next?'Recorded next action: '+call.next:'Log the outcome, actual answer and next action after the call.'
 if(/listen|ask|open|pitch|brief/.test(q))return brief.question+'\nListen for: '+brief.listen
 return 'I can retrieve the saved evidence, call opener, listening cues, confirmed answer or next action. For a new factual question, review a source and save it with its date.'
}
