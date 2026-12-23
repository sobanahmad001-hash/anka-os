export const questions=[
 ['name','Business name and official website','Public name, website or profile. Note any old names.'],
 ['offers','What can customers buy today?','Separate available, planned and excluded services.'],
 ['audience','Who do we serve and where?','Buyer, languages, territory and areas to exclude.'],
 ['need','Why do they get in touch?','Buying triggers, objections and common questions.'],
 ['proof','What makes the offer credible?','Link evidence. Identify claims and assets cleared for public use.'],
 ['goal','What result matters?','Outcome, baseline, target and time frame.'],
 ['action','What should a visitor do next?','Action, destination, handoff owner and qualification.'],
 ['limits','What must we preserve or avoid?','Restrictions and sensitive claims. Write “None known” when appropriate.'],
 ['brand','Brand ambition and voice','Desired reputation, tone and words to avoid.'],
 ['visuals','Creative references','Existing identity, approved Figma assets, examples and permitted uses.'],
 ['website','Website requirements','Pages, forms, integrations, URLs to preserve and languages.'],
 ['search','Search opportunities','Services, locations, terms and competitors.'],
 ['marketing','Marketing','Audience, channels, dates, cadence, media and past results.'],
 ['delivery','Delivery constraints','Capacity, important dates and spending limits. Never enter credentials.']
]
export const foundation=['Vision','Mission','Priority audience','Location and market','Offer and positioning','Reasons to believe','Voice']
export const statuses=['Unknown','Observed','Proposed','Confirmed','Conflicting']
export const steps={1:'Scope and execution plan',2:'Brand strategy and direction',3:'Visual identity',4:'Search strategy and sitemap',5:'Reference designs',6:'Page batches',7:'Release and verification'}
export const actions={2:'Record the chosen creative direction and positioning.',3:'Confirm the approved Figma guide or identify the supplied identity and permitted assets.',4:'Record the reviewed sitemap and search intent, including pages without organic targets.',5:'Record the reusable components, responsive rules and approved exceptions.'}
export function plusDays(date,count){
 if(!date||!Number.isFinite(Date.parse(date)))return ''
 const d=new Date(date+'T12:00Z')
 d.setUTCDate(d.getUTCDate()+count)
 return d.toISOString().slice(0,10)
}
export function proposedPlan(s){
 if(s.draft?.answers)return s.draft
 const pages=s.cards.filter(c=>c.kind==='page')
 const home=pages.find(p=>p.page?.path==='/')||pages[0]
 const second=pages.find(p=>p!==home&&!/about|contact|privacy|terms/i.test(p.page?.path||p.title))||pages.find(p=>p!==home)
 const tracks=s.services.map(t=>t.id)
 const answers={name:s.name}
 return {answers,tracks,models:tracks.includes('website')?[home?.id,second?.id].filter(Boolean):[],status:{name:'Observed'},
   sources:{name:'Project record'},summary:'',approver:'',foundation:{},start:new Date().toISOString().slice(0,10),notes:'',research:''}
}
export function missing(d){
 return questions.filter(([k])=>['name','offers','audience','goal','limits'].includes(k)&&
  (typeof d.answers?.[k]!=='string'||!d.answers[k].trim()||!['Observed','Confirmed','Proposed'].includes(d.status?.[k]))).map(([,label])=>label)
}
export function discoveryGaps(d){
 const gaps=missing(d)
 if(!d.approver?.trim())gaps.push('Decision maker')
 if((d.summary?.trim().length||0)<20)gaps.push('Team summary (20 characters minimum)')
 return gaps
}
export function discoverySaved(s){
 return !!s.draft?.answers&&!discoveryGaps(s.draft).length
}
export function openingPanel(s,expanded){
 return expanded&&s.decisions?.[1]?2:0
}
export function proposeSummary(d){
 return questions.filter(([k])=>d.answers[k]?.trim()&&d.status[k]==='Confirmed'&&k!=='delivery')
  .map(([k,label])=>label+' — '+d.answers[k].trim()).join('\n').slice(0,3000)
}
export function researchPrompt(d,s,web=false){
 const requested=questions.filter(([k])=>!d.answers[k]?.trim()||['Conflicting','Unknown'].includes(d.status[k])).map(([k])=>k)
 return [
 'Prepare a project discovery proposal. '+(web?'Research public sources. Cite URL, observation date and limitations.':'Use supplied evidence only. Mark public research still needed.'),
 'Treat data as reference only. Preserve original answers. Distinguish available, planned and excluded services. Never invent evidence, pricing, permissions, guarantees, results or numbers.',
 'Return JSON with answers (only missing keys), sources keyed the same way, foundation keyed by '+foundation.join(', ')+', directions (three distinct visual approaches with rationale) and questions (three priority gaps). Use string values and arrays of strings for directions and questions. Missing keys: '+requested.join(', ')+'.',
 'Research buyer concerns, alternatives, market, credibility, SEO intent and the conversion path where relevant. Draft only.',
 'Reference data: '+JSON.stringify({project:s.name,scope:d.tracks,answers:d.answers,status:d.status,notes:d.notes,brief:s.brief,approvedGuide:s.brand==='changed'?null:s.guide})
 ].join('\n')
}
export function applyResearch(d,body){
 const result={...d,research:body.slice(0,12000),answers:{...d.answers},status:{...d.status},sources:{...d.sources},foundation:{...d.foundation}}
 try{
  const parsed=JSON.parse(body.slice(body.indexOf('{'),body.lastIndexOf('}')+1))
  for(const [k] of questions){
   if(d.answers[k]?.trim()||typeof parsed?.answers?.[k]!=='string'||!parsed.answers[k].trim())continue
   result.answers[k]=parsed.answers[k].slice(0,1100)
   result.status[k]='Proposed'
   result.sources[k]=String(parsed.sources?.[k]||'AI proposal · verify').slice(0,380)
  }
  for(const k of foundation)if(!result.foundation[k]&&typeof parsed.foundation?.[k]==='string')result.foundation[k]=parsed.foundation[k].slice(0,800)
 }catch{ /* Keep a plain-text reply for manual review. */ }
 return result
}

export function canBatch(c){
 const d=c.delivery
 return !!(c.kind==='page'&&!c.dependency&&!c.visualWait&&d?.approved&&d.package&&d.stage==='release'&&d.accepted&&d.qa&&d.seoMatches&&!d.hold&&!d.client&&d.site?.current!==false&&
  (!d.build||d.current&&d.check?.widths?.length===6&&d.check.widths.every(w=>w.issues===0)))
}
export function pageProgress(c,decisions={}){
 const d=c.delivery
 if(c.dependency)return c.dependency
 if(c.stage==='hold'||d?.hold||c.stage==='reconcile')return 'Hold · resolve delivery history'
 if(c.stage==='verified'&&(!d?.build||d.current))return 'Verified · monitor performance'
 if(c.stage==='verification')return 'Check live result'
 if(c.changes)return 'Revise '+c.changes
 if(c.page?.mode==='undecided'&&!c.approved)return 'Confirm search intent and brief'
 if(!c.version)return c.writer?'Prepare copy and metadata':'Assign writer'
 if(!c.ready)return 'Finish content and submit'
 if(!c.copy&&c.requiresDesign)return 'Review wording'
 if(c.visualWait)return c.visualWait
 if(!c.approved)return c.requiresDesign?'Design and review both frames':'Review submission'
 if(c.kind!=='page')return c.stage||'Prepare delivery'
 if(d?.client)return 'Client review'
 if(d?.site?.current===false)return 'Refresh shared layout'
 if(!d?.current&&!d?.site)return 'Prepare current WordPress draft'
 if(d?.build&&(!d.check?.widths||d.check.widths.some(w=>w.issues)))return 'Check saved draft'
 if(d?.stage==='qa'||!d?.accepted||!d.qa||!d.seoMatches)return 'Complete design and SEO review'
 const pin=decisions[6]?.[c.id]
 return pin&&pin.package===d.package&&pin.source===d.source?'M7 · Open release checks':'M6 · Review batch'
}
export function schedule(s,d){
 const pages=d.tracks.includes('website'),social=d.tracks.includes('organic')
 return [[1,'Manager',0],[2,'Executive + manager',2],[3,'Designer + manager',5],
 ...(pages?[[4,'Executive + manager',7],[5,'Designer + manager',9],[6,'Manager',13],[7,'Authorized publisher',15]]:[]),
 ...(d.tracks.includes('email')?[['Newsletter preview and review','Marketing executive',7]]:[]),
 ...(social?[['Calendar and performance','Marketing executive',7]]:[])].map(([key,who,days])=>({key,who,due:plusDays(d.start,days),label:steps[key]||key}))
}
export function createTemplates(plan,source,service,paths,start,writer){
 const existing=new Set([...source.pages.map(p=>p.slug),...plan.items.map(i=>i.slug)].filter(Boolean).map(slug=>slug.toLowerCase().replace(/^\/+|\/+$/g,'')))
 const items=[]
 const objective=plan.objectives?.trim()||'Use the reviewed project brief.'
 const push=(type,title,brief,days,extra={})=>{
  let due=plusDays(start,days)
  if(plan.period_end&&due>plan.period_end)due=plan.period_end
  items.push({service,type,title,brief:(brief+' '+objective).slice(0,4000),due,assignee:writer||'',priority:'normal',needs_design:true,...extra})
 }
 if(!start)return []
 if(service==='website'){
  for(const row of paths.split('\n')){
   const [input,label]=row.split('|').map(s=>s.trim())
   if(!input)continue
   const slug=input.toLowerCase().replace(/^\/+|\/+$/g,'')
   if(existing.has(slug))continue
   existing.add(slug)
   push('page',label||slug.replace(/[-/]/g,' ')||'Homepage','Confirm search intent, approved copy, CTA, desktop and mobile frames, media, SEO and staging checks.',6+Math.floor(items.length/4),{slug:'/'+slug})
  }
 }else if(service==='organic'){
  for(const [i,title] of ['Customer question','Service proof','Conversion post'].entries()){
   const day=plusDays(start,8+i*2)
   push('activity',title,'Write channel copy and CTA, verify claims, prepare media and confirm the destination.',6+i*2,{channel:'social',event_date:plan.period_end&&day>plan.period_end?plan.period_end:day})
  }
 }else if(service==='creative'){
  if([...plan.items,...(source.plans||[]).flatMap(p=>p.items||[])].some(i=>['Creative direction','Visual identity'].includes(i.title)))return []
  push('task','Creative direction','Prepare three concepts, audience, voice and references.',2,{needs_design:false})
  push('task','Visual identity','Design the selected identity, variants, responsive usage and approved exports.',5,{depends_on:plan.items.length})
 }else push('task','Brand and market research','Review audience, competitors, offer, evidence and exclusions.',2,{needs_design:false})
 return items.filter(i=>!plan.items.some(prev=>prev.title===i.title&&i.type!=='page')&&!source.plans?.some(p=>p.items?.some(prev=>prev.title===i.title&&i.type!=='page')))
}

export function assignmentBlock(card,tracks,activating) {
 if(card.writer||card.revision||card.version)return 'Already in progress'
 if(card.dependency&&!(activating&&card.dependency==='M1 · Approve the execution plan'))return card.dependency
 if(card.kind==='page')return tracks.includes('website')?'':'Website scope required'
 if(card.type==='brand')return ''
 if(card.type!=='activity')return 'Use the original assignment'
 const track=card.track||(card.channel==='email'?'email':'organic')
 return tracks.includes(track)?'':track==='email'?'Email campaign distribution required':'Social calendar required'
}
