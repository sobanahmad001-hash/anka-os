import {growthReply,marketingBrief} from './salesGrowth.js'
import {callBrief,link} from './salesCallBrief.js'
import {contactReply} from './salesCallAssistant.js'

const plays={
 rating:['The website displays a review score','Reviews & reporting','I noticed the rating shown on your site. How do you keep recent feedback visible when someone is deciding who to call?','Which reviews best reflect the work you want more of?'],
 hours:['The site promotes fast service','Website call conversion','I noticed you advertise rapid service. What happens when a homeowner reaches out after hours?','Who picks up urgent requests when the office is closed?'],
 scheduler:['Online service request link','Booking and follow-up','I saw a service request link on your site. Does it confirm an appointment or start a request?','How do you follow up on unfinished bookings?'],
 service:['Dedicated service links','Local SEO','I saw the service options on your website. Which type of job would you like more of this month?','Which neighborhoods are a priority for that work?'],
 area:['Location pages linked from the website','Local SEO','I saw links to your service areas. Which area brings in your best jobs right now?','Where would you like to expand next?'],
 testimonial:['Review heading and quoted text','Website trust and reviews','I noticed the customer feedback section. Which recent project best shows what sets you apart?','How do you collect feedback once work is complete?'],
 form:['Estimate request and form on the same page','Website & design','I noticed your estimate request. Can you tell which pages bring in the most service requests?','Do you track calls and form submissions together?'],
 social:['Website links to a social profile','Organic Facebook & Instagram','I saw your social profile linked on the website. Which recent jobs do homeowners ask you about most?','Do you share completed work with the homeowner’s approval?'],
 maps:['Website links to Google Maps','Google Business Profile','I saw a Google Maps link on the site. How do you track calls from your listing?','Which service areas would you prioritize?'],
 digit:['Phone link is one digit short','Website call conversion','The phone number on your site has one more digit than the call link. Could I show you where they differ?','Can I send the two numbers side by side?'],
 different:['Phone link differs from the displayed number','Website call conversion','I noticed two different numbers on your website’s call button. Is that intentional for call tracking?','Which line should website callers reach?'],
 booking:['Booking link leads to Contact','Booking and follow-up','I followed the booking link to your contact page. How do customers know when their appointment is confirmed?','What happens to a request that comes in after hours?'],
 reviews:['Website mentions customer reviews','Website trust and reviews','I saw the review section mentioned on your site. How do you use customer feedback to help new customers choose you?','Do you ask for a review after each job?'],
 local:['Site mentions local coverage','Local search','I noticed your service coverage on the site. Which area would you most like to grow in?','Do customers find examples from their neighborhood?']
}
const order=['digit','different','booking','rating','hours','scheduler','service','area','form','testimonial','reviews','local','maps','social']
const areas=[
 ['Business identity',[], 'Confirm the business and who handles new inquiries.'],
 ['Website',['service','hours','scheduler','form'],'Which service would you like more inquiries for?'],
 ['Conversion',['digit','different','booking','scheduler','form'],'How does a request become a confirmed appointment?'],
 ['Reputation',['rating','testimonial','reviews'],'How do you collect and display recent customer feedback?'],
 ['Google Business Profile',['maps'],'Is the listing current, and can customers book from it?'],
 ['Local SEO',['area','local','service'],'Which service and city matter most this season?'],
 ['Social presence',['social'],'How do you show customers examples of recent work?'],
 ['Business consistency',['digit','different'],'Do your public listings and website use the same contact details?']
]
function evidenceView(row,b,pages,report,stale){
 const d=row.details||{}
 const page=pages.find(p=>['Main phone','Street and city','Listed website and city'].includes(p.basis))
 const identity=page&&{...page,proof:'Website matched by '+page.basis.toLowerCase()}
 const listing=(Array.isArray(d.prospect_sources)?d.prospect_sources:[]).find(x=>x?.source==='Apify'&&link(x.source_url))
 const rating=Number(d.listing_rating),count=Number(d.listing_reviews)
 const snapshot=listing&&rating>=1&&rating<=5&&Number.isSafeInteger(count)&&count>=0&&d.listing_reviews!=null
  ?{proof:'Imported listing · '+rating+' / 5 · '+count+' reviews',date:listing.source_date,url:link(listing.source_url)}:null
 const items=areas.map(([name,kinds,ask],index)=>{
  let item=b.checks.find(c=>kinds.includes(c.kind))
  if(index===0)item=identity
  if(index===3&&!item)item=snapshot
  if(index===7&&!item&&page?.basis==='Main phone')item={...page,proof:'Saved phone also appears on the website'}
  return {name,item,ask}
 })
 const strongest=b.checks[0]?.kind
 const strength=strongest==='digit'?'Check the number on a phone before mentioning this.':strongest==='different'?'Ask about call tracking before suggesting a fix.':strongest==='booking'?'Check how a request gets confirmed.':strongest==='rating'?'Website claim only. Confirm the current rating.':null
 const backups=[...new Set([b.follow,...b.checks.slice(1).map(c=>plays[c.kind][2]),areas[5][2],areas[2][2],areas[3][2]].filter(q=>q&&q!==b.opener))].slice(0,2)
 const status=row.blocker||row.declined?'Restricted':stale?'Recheck evidence':strongest?'Website evidence':b.url&&b.quote?'Saved observation':page?'Business matched':b.site?'Match unconfirmed':'Discovery only'
 return {areas:items,status,strength,backups,checked:report.checked||page?.date}
}

export function meetingBrief(row,meeting={},b=prepareBrief(row)){
 const last=row.history?.find(h=>h.summary||h.notes)
 return [
  b.firm+' · '+(b.conflict?'Verify decision-maker':b.decision?'Confirm role · '+b.decision:'Ask who makes the decision'),
  meeting.problem&&'Reason for meeting · '+meeting.problem,
  meeting.answer&&'Prospect’s answer · '+meeting.answer,
  last&&'Last conversation · '+(last.summary||last.notes),
  b.quote&&b.url?'Evidence · '+b.quote+(b.date?' · '+b.date:''):'No verified website finding. Start with discovery.',
  b.audit.strength,
  'Explore · '+b.service,
  ...b.audit.backups,
  'Next step · '+(meeting.next_step||'Agree on a priority, responsible person and follow-up date.')
 ].filter(Boolean)
}

export function prepareBrief(row,audit,scan,deep){
 const restricted=row.blocker||row.declined
 if(restricted){scan=null;deep=null;audit=null}
 const saved=restricted?{}:row.intel?.report||{}
 const current=saved.refresh_failed?{site:saved.site}:saved
 if(!scan?.report?.pages?.length&&deep?.report?.discovered)scan=deep
 const live=scan?.report?.pages?.length&&(!current.checked||!scan.started||Date.parse(scan.started)>=Date.parse(current.checked))
 const report=live?scan.report:current
 const site=link(row.details?.company_website)||link(row.details?.website)||link(report.discovered)||link(current.site)
 const host=u=>new URL(u).hostname.replace(/^www\./,'')
 const pages=(report.pages||[]).filter(p=>link(p.url)&&(!site||host(site)===host(link(p.url))))
 const verified=order.flatMap(kind=>{
  const item=report.checks?.find(c=>c.kind===kind&&c.proof&&pages.some(p=>p.url===c.url))
  return item?[item]:[]
 })
 const owner=report.owner||deep?.report?.owner
 const conflicting=owner&&current.owner&&owner.name?.toLowerCase()!==current.owner.name?.toLowerCase()
 const pitch=current.pitch?.ai&&!report.pitch?.ai?current.pitch:report.pitch||current.pitch
 const merged={...current,site:report.discovered||current.site,owner:owner||current.owner,conflict:current.conflict||conflicting||report.reason?.startsWith('Conflicting'),pitch}
 const base=callBrief({...row,intel:{report:merged}},audit)
 const busy='No problem. When would be a better time for a quick call?'
 const checks=verified.map(c=>({...c,title:plays[c.kind][0]}))
 const result={...base,busy,checks,scan,deep}
 function finish(value){
  const b=marketingBrief(value,row)
  return {...b,audit:evidenceView(row,b,pages,report,!live&&saved.refresh_failed)}
 }
 const first=checks[0]
 if(!first)return finish(result)
 const both=first.kind==='booking'&&checks.find(c=>c.kind==='scheduler'&&c.url===first.url)
 const [angle,service,question,follow]=both
  ?['Two ways to request service','Booking and follow-up',both.proof==='Housecall Pro service request form'?'I saw your contact page and Housecall Pro form. How do you track which requests turn into booked jobs?':'I saw both a contact page and a scheduling link. Which one turns more inquiries into confirmed jobs?','How do you follow up on requests that don’t turn into bookings?']
  :plays[first.kind]
 const callback=row.task?.category==='promise'
 return finish({...result,angle,service,quote:both?first.proof+' · '+both.proof:first.proof,url:first.url,date:first.date,label:'Website observation',
  opener:callback?base.opener:question,follow:callback?question:follow,
  busy:first.kind==='digit'?'Of course. Could I email you the two numbers so you can check them later?':busy})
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
 if(/meeting prep|handover|discovery meeting|prepare for (?:the )?meeting/i.test(q)){
  const m=row.meetings?.find(x=>['pending','accepted'].includes(x.state))
  return say(meetingBrief(row,m,b).join('\n'),false,b.url?[b.url]:[])
 }
 if(/talking points|backup questions|what should i ask/i.test(q))
  return say([b.opener,...b.audit.backups].join('\n'),false,b.url?[b.url]:[])
 if(/full audit|eight areas/i.test(q))
  return say(b.audit.areas.map(x=>x.name+' · '+(x.item?.proof||'Confirm · '+x.ask)).join('\n'),false,[...new Set(b.audit.areas.map(x=>x.item?.url).filter(Boolean))])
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
 return ready.filter(r=>r.id!==active&&(r.details?.company_website||r.details?.website||r.intel?.report?.site)).slice(0,12)
}
