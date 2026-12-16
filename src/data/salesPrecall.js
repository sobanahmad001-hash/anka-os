import {growthReply,marketingBrief} from './salesGrowth.js'
import {callBrief} from './salesCallBrief.js'
import {contactReply} from './salesCallAssistant.js'

const plays={
 form:['Estimate request and form on the same page','Website & design','I noticed your estimate request. Can you tell which pages bring in the most service requests?','Do you track calls and form submissions together?'],
 social:['Website links to a social profile','Organic Facebook & Instagram','I saw your social profile linked on the website. Which recent jobs do homeowners ask you about most?','Do you share completed work with the homeowner’s approval?'],
 maps:['Website links to Google Maps','Google Business Profile','I saw a Google Maps link on the site. How do you track calls from your listing?','Which service areas would you prioritize?'],
 digit:['Phone link is one digit short','Website call conversion','The phone number on your site has one more digit than the call link. Could I show you where they differ?','Can I send the two numbers side by side?'],
 different:['Phone link differs from the displayed number','Website call conversion','I noticed two different numbers on your website’s call button. Is that intentional for call tracking?','Which line should website callers reach?'],
 booking:['Booking link leads to Contact','Booking and follow-up','I followed the booking link to your contact page. How do customers know when their appointment is confirmed?','What happens to a request that comes in after hours?'],
 reviews:['Website mentions customer reviews','Website trust and reviews','I saw the review section mentioned on your site. How do you use customer feedback to help new customers choose you?','Do you ask for a review after each job?'],
 local:['Site mentions local coverage','Local search','I noticed your service coverage on the site. Which area would you most like to grow in?','Do customers find examples from their neighborhood?']
}
export function prepareBrief(row,audit,scan,deep){
 if(!scan?.report?.pages?.length&&deep?.report?.discovered)scan=deep
 const report=scan?.report||{}
 const verified=report.checks?.filter(c=>plays[c.kind]&&report.pages?.some(p=>p.url===c.url))||[]
 const current=row.intel?.report||{}
 const owner=report.owner||deep?.report?.owner
 const conflicting=owner&&current.owner&&owner.name?.toLowerCase()!==current.owner.name?.toLowerCase()
 const pitch=current.pitch?.ai&&!report.pitch?.ai?current.pitch:report.pitch||current.pitch
 const merged={...current,site:report.discovered||current.site,owner:owner||current.owner,conflict:current.conflict||conflicting||report.reason?.startsWith('Conflicting'),pitch}
 const base=callBrief({...row,intel:{report:merged}},audit)
 const busy='No problem. When would be a better time for a quick call?'
 const checks=verified.map(c=>({...c,title:plays[c.kind][0]}))
 const result={...base,busy,checks,scan,deep}
 const first=checks[0]
 if(!first)return marketingBrief(result,row)
 const [angle,service,question,follow]=plays[first.kind]
 const callback=row.task?.category==='promise'
 return marketingBrief({...result,angle,service,quote:first.proof,url:first.url,date:first.date,label:'Website observation',
  opener:callback?base.opener:question,follow:callback?question:follow,
  busy:first.kind==='digit'?'Of course. Could I email you the two numbers so you can check them later?':busy},row)
}

export function replyFor(q,b,row,activities,tasks,notes){
 const say=(answer,search=false,sources=[])=>({answer,search,sources})
 if(/^(hi|hello|hey|thanks|thank you)[!. ]*$/i.test(q))return say('Ask me for a call opener, proof or a public web search.')
 const offer=growthReply(q,b)
 if(offer)return offer
 if(/last (time|call|conversation)|discuss|history|activity|previous call/i.test(q))
  return say(contactReply('activity',row,activities,tasks,notes))
 if(/callback|follow.?up|tasks?/i.test(q))return say(contactReply('tasks',row,activities,tasks,notes))
 if(/\bnotes?\b/i.test(q))return say(notes||row?.details?.notes||'No notes yet.')
 if(!b)return say('Open a contact to see its research, or paste a public company domain to check it.')
 const r=b.scan?.report
 const proof=b.quote?[b.quote,b.date].filter(Boolean).join(' · '):''
 const source=b.url?[b.url]:[]
 if(/\bbusy\b|no time|in a meeting/i.test(q))return say(b.busy)
 if(/already (have|has|use)|agency|existing provider/i.test(q))return say('“That makes sense. Could I share one observation with your team?”\n'+(proof||b.follow||b.opener),false,source)
 if(/\b(?:use (?:that|those)|based on (?:that|those)|tell me more|why is that|can you expand|explain that|what do you mean|more detail|elaborate|how about)\b/i.test(q))
  return say('I’ll check that against public sources.',true)
 if(/\b(owner|owns|decision.maker|speak (?:to|with)|in charge|who runs)\b/i.test(q)){
  const msg=b.conflict?'Owner evidence conflicts. Confirm the right person first.':b.listed?b.listed+(b.ownerURL?' · public evidence, confirm their role':' · unverified'):b.decision?'Listed decision-maker · '+b.decision:'Ownership is unconfirmed. Ask who handles new customer inquiries.'
  return say([msg,b.channels.ownerEmail,b.channels.ownerPhone].filter(Boolean).join('\n'),!b.ownerURL,b.ownerURL?[b.ownerURL]:[])
 }
 if(/compet|facebook|instagram|social media|business profile|local listings|directories|review|google|rank|seo|deeper|research more|web search|look up|search (for|the)|compare/i.test(q)){
  const saved=b.deep?.report
  if(saved?.answer&&saved.question===q&&Date.parse(b.deep.started)>Date.now()-604800000)return say(saved.answer.text+'\nSaved web research · verify before quoting.',false,saved.answer.sources)
  return say(/review/i.test(q)?'A website mention doesn’t establish Google ratings or customer sentiment. I can look for public review evidence.':'I can look for public sources for '+b.firm+' and flag what still needs checking.',true)
 }
 if(/email|phone|number|contact details/i.test(q)&&!/issue|broken|button|problem|link/i.test(q))
  return say([b.firm,b.channels.main,b.channels.address,b.channels.ownerEmail,b.channels.ownerPhone].filter(Boolean).join('\n'),/email/i.test(q)?!b.channels.address:!b.channels.main)
 if(/proof|evidence|source|show me|prove|verify/i.test(q))
  return say(b.checks.map(c=>c.title+' · '+c.proof+' · '+c.date).join('\n')||proof||'No matched evidence yet. Use a discovery question.',false,b.checks.length?[...new Set(b.checks.map(c=>c.url))]:source)
 if(/another|alternative|different|what else|second|shorter/i.test(q)){
  const other=b.checks[1]
  return say(other?plays[other.kind][2]:b.follow||'What usually happens after someone requests a quote?',false,other?[other.url]:[])
 }
 if(/opening|opener|script|start|say|pitch|call|audit|brief|site|strongest|best|problem|issue|opportunity|business|service|sell/i.test(q))
  return say([b.angle,proof,'“'+b.opener+'”','Suggested service · '+b.service].filter(Boolean).join('\n'),false,source)
 return say(r?.pages?.length?'That isn’t in the saved website evidence. I can check public sources.':'I don’t have enough verified information yet. I can check public sources.',true)
}

export function queuePlan(ready,active){
 return ready.filter(r=>r.id!==active&&(r.details?.company_website||r.details?.website)).slice(0,12)
}
