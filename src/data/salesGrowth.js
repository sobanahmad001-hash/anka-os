// Sales coaching for HVAC only. Observations and suggested discovery questions
// stay separate. A public page cannot establish traffic, spend or call volume.
export const offer='Growth & Marketing'
const included=[
 ['Website & design','A mobile-first site of up to 10 pages, design, ongoing management and call, form and tap-to-call tracking.','Which website inquiries turn into booked jobs?'],
 ['Local SEO','On-page and technical SEO, tracking 20–25 keywords and 10 service and location pages.','Which service and city need more calls outside peak season?'],
 ['Google Business Profile','Setup, optimization, weekly posts and consistent directory listings.','How do you track which calls come from your map listing?'],
 ['Organic Facebook & Instagram','Profile management, branded content, scheduling and replies. The client approves posts.','How do you turn recent jobs into posts that show homeowners your work?'],
 ['Reviews & reporting','Review requests, replies drafted for approval, a monthly report and review call.','How do you ask for reviews and connect them to incoming calls?']
]
export const extras='Optional only · Google Ads and Local Services Ads management (ad spend separate), AEO/GEO, additional location pages in packs of five and seasonal email reactivation.'
const focus={
 digit:0,different:0,booking:0,form:0,local:1,maps:2,social:3,reviews:4,rating:4,testimonial:4,hours:0,scheduler:0,area:1,service:1
}
export function hvacPlan(checks){
 return included.map(([name,scope,ask],i)=>({name,scope,ask,source:checks.find(c=>focus[c.kind]===i)}))
}

export function growthReply(q,b){
 if(!b?.plan)return null
 const targeted=/^(?:what|which|how|do|is|are|can|does|tell|explain|show|our|package|marketing|price|pricing|cost|add)/i.test(q)
 if(!targeted||!/\b(?:package|pricing|price|cost|offer|included?|covers?|add.ons?|our services|we sell|we provide|we charge|guarantee)\b/i.test(q))return null
 if(/their (?:price|pricing|services|offer)|they (?:charge|offer|sell)|competitor/i.test(q))return null
 const core=b.plan.map(x=>x.name+' · '+x.scope).join('\n')
 return {answer:[offer+' for HVAC',core,extras,'Confirm pricing against the approved proposal for their locations and scope. Never guarantee rankings or call volume.'].join('\n\n'),sources:[],search:false}
}

export function marketingBrief(b,row){
 if(b.industry!=='HVAC')return b
 const plan=hvacPlan(b.checks)
 const first=b.checks[0]
 const callback=row.task?.category==='promise'
 const matched=plan.find(x=>x.source&&x.source===first)
 const cue=b.quote||''
 const service=matched||(/maintenance|tune.up|replacement|install|emergency|repair/i.test(cue)?plan[1]:plan[0])
 const opener=/emergency|24\/7/i.test(cue)
  ?'When a homeowner needs an urgent repair, how do you track whether they called from Google Maps or your website?'
  :/maintenance|tune.up/i.test(cue)
  ?'Which areas would you like more tune-up calls from between peak seasons?'
  :'Where would you like more inbound service calls, and how do you know which channels are bringing them in?'
 const discovery=service.ask
 return {...b,plan,service:offer+' · '+service.name,
  angle:first?b.angle:cue?'Check whether the service promoted on the website generates calls in the areas they want to grow.':'Find out where they need a steadier flow of inbound HVAC calls.',
  label:first?b.label:cue?'Question based on saved evidence':'Discovery question',
  opener:callback||first?b.opener:opener,
  follow:first?b.follow:callback?opener:discovery}
}
