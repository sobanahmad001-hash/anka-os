import {adjudicate,companySite,excerpts} from '../sales-owner-research/evidence.js'
const clean=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
const host=s=>new URL(s).hostname.replace(/^www\./,'')
const unsafe=/\b(ignore (all|previous|your)|system prompt|developer message|assistant:|return json|forget your|instructions? to|disregard|override (all|prior)|pretend (you|to)|output only)\b/i
const trust=/^(?:www\.)?(?:bbb\.org|tdlr\.texas\.gov|texas\.gov|license\.state\.tx\.us|chamberofcommerce\.com|buildzoom\.com)$/
export function target(url,site){
 try{
  const u=new URL(url)
  if(u.protocol!=='https:'||u.port||u.password||u.username||u.search||u.hash||u.pathname.length>400)return null
  if(!(site&&host(site)===host(url))&&!trust.test(u.hostname))return null
  return u.href
 }catch{return null}
}
export function match(fields,p){
 const site=companySite(fields.website),official=!!site&&host(p.url)===host(site)
 const text=clean(p.text),city=clean(fields.city),company=clean(fields.company).replace(/\b(inc|llc|ltd|corp|pllc)\b/g,'').trim()
 const digits=String(fields.phone||'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
 const num=digits.length===10&&new RegExp('(?:^|\\D)'+digits.split('').join('[ ().+\\-]{0,4}')+'(?!\\d)').test(p.text)
 const street=s=>clean(String(s||'').split(',')[0]).replace(/\b(street|avenue|road|drive|lane|boulevard|suite|highway|parkway)\b/g,k=>({street:'st',avenue:'ave',road:'rd',drive:'dr',lane:'ln',boulevard:'blvd',suite:'ste',highway:'hwy',parkway:'pkwy'})[k])
 const addr=street(fields.address),at=!!city&&(' '+text+' ').includes(' '+city+' ')
 const address=/^\d+ .{4}/.test(addr)&&at&&(' '+street(p.text.replace(/,/g,' '))+' ').includes(' '+addr+' ')
 const named=company.length>=4&&(' '+text+' ').includes(' '+company+' ')
 if(unsafe.test(p.text))return null
 if(!official&&(!named||!(num||address)||!trust.test(new URL(p.url).hostname)))return null
 if(official&&((digits.length===10||addr)&&!(num||address))&&(!named||!at))return null
 if(official&&city&&!at&&!num&&!address)return null
 if(official&&digits.length===10&&!num&&!address&&/\b(?:\d{3}[ .()-]+){2}\d{4}\b/.test(p.text))return null
 if(!official&&city&&!at&&!address&&/\b(location|branch|headquarters|address)\b/i.test(p.text))return null
 return {official,basis:num?'Main phone':address?'Street and city':city?'Listed website and city':'Provided website',strong:!!(num||address)||(!fields.phone&&!fields.address&&!fields.city&&official)}
}
// Prioritize distinctive offers over navigation labels. Only cite the matched business.
const plays=[
 [/\b(?:local |utility |energy )?rebate (?:programs?|incentives?|offers?)\b/i,'Data & Automation','rebate programs','send a rebate checklist after an estimate request','Customers can see which documents they need before deciding.','How do you follow up when someone asks about a rebate but isn’t ready to book?','a sample rebate follow-up'],
 [/\b(?:maintenance|service) (?:memberships?|plans?|agreements?)\b/i,'Data & Automation','maintenance options','offer a seasonal reminder with a booking link','A reminder gives existing customers a reason to return before peak season.','How do you turn a one-time repair into a maintenance visit?','a sample reminder sequence'],
 [/\b(?:home valuation|what(?:’s|'s| is) my home worth|market analysis for sellers)\b/i,'Data & Automation','seller valuation information','offer a neighborhood comparison after a valuation request','Local comparisons can help a seller decide whether to speak with an agent.','What does a seller receive after asking for a valuation?','a sample seller follow-up'],
 [/\b(?:virtual tours?|video tours?|3D tours?|before (?:and|&) after|project gallery)\b/i,'Branding','visual examples','pair a short walkthrough with one invitation to inquire','A walkthrough can explain details a viewer might miss in a photo.','Which visual has led to the best client conversations?','a short storyboard'],
 [/\b(?:featured listings|property search|schedule a showing|book a viewing)\b/i,'Website Development','a path for buyers','offer a mobile viewing request next to property details','A buyer can inquire while the specific property is still in view.','How do you turn listing views into booked showings?','a sample viewing request'],
 [/\b(?:24\s*\/\s*7|emergency services?|after.hours service)\b/i,'AI Integration','urgent service information','test after-hours intake with a human handoff','Customers can learn when a person will respond.','How do you route urgent inquiries outside normal hours?','an after-hours handoff example'],
 [/\b(?:financing|free estimates?|payment plans?|warrant(?:y|ies))\b/i,'Website Development','cost or coverage information','test a mobile inquiry next to the offer','Visitors can ask what applies to their situation before committing.','What do customers usually ask before requesting an estimate?','a mobile inquiry mockup'],
 [/\b(?:online booking|book (?:a |an )?(?:visit|appointment|service|now|online)|schedule (?:a |an )?(?:service|appointment|visit|online)|request (?:a |an )?(?:quote|estimate|appointment))\b/i,'Data & Automation','an inquiry option','test a confirmation with a clear response time','Customers can tell when to expect a reply.','How do customers know who will respond after they submit a request?','a sample confirmation'],
 [/\b(?:service areas|neighborhood guides?|communities we serve|areas we serve|local experts)\b/i,'Digital Marketing','local coverage information','test one local search page with area-specific proof','Local examples can help visitors decide whether the team serves their needs.','Which area would you most like to attract inquiries from?','a local search page outline']
]
function pitch(pages,firm){
 for(const [re,service,strength,opportunity,why,question,example] of plays)for(const p of pages){
  if(!p.official||unsafe.test(p.text))continue
  const hit=re.exec(p.text)
  if(!hit)continue
  const left=p.text.slice(Math.max(0,hit.index-85),hit.index).split(/[.!?;\n]/).pop()||''
  const right=p.text.slice(hit.index+hit[0].length,hit.index+hit[0].length+48).split(/[.!?;\n]/)[0]
  if(/\b(?:not|never|no|without|no longer|discontinued|stopped|don’t|don't|doesn’t|doesn't|cannot|unavailable|expired|except|exclude|excluded)\b/i.test(left+' '+right))continue
  const business=firm&&!unsafe.test(firm)&&firm.length<85?firm:host(p.url)
  const quote=(left+hit[0]+right).trim()
  return {service,strength,quote,url:p.url,date:p.date,opportunity,why,question,
   opener:'I saw “'+hit[0]+'” on the '+business+' site. '+question,
   ask:'Would you be open to a 15-minute walkthrough this week? I can bring '+example+' for '+business+'.'}
 }
 return null
}


export function reportFor(fields,pages,candidates=[],links=[]){
 const matched=pages.flatMap(p=>{const m=match(fields,p);return m?[{...p,...m}]:[]})
 const exact=matched.some(p=>p.official&&p.strong)
 const found=[],fragments=excerpts(matched)
 for(const [page,p] of matched.entries()){
  if(!p.strong&&!(p.official&&exact))continue
  const choices=candidates.filter(c=>c?.url===p.url).slice(0,6)
  const name="[\\p{Lu}][\\p{L}'’-]+(?: +(?:[\\p{Lu}]\\. )?[\\p{Lu}][\\p{L}'’-]+){1,2}?"
  const title='(?:[Cc]o[- ]?)?[Oo]wner|[Ff]ounder|[Ll]icense (?:[Hh]older)|[Ll]icensee|[Pp]roprietor'
  for(const re of [new RegExp('('+name+')\\s*(?:,|:|[-–—]|\\bis\\b|\\()?\\s*(?:the )?(?:(?:CEO|President|Founder)\\s*/\\s*)?('+title+')\\b','gu'),new RegExp('\\b('+title+'|[Oo]wned by|[Ff]ounded by)\\s*[:–—,-]?\\s*('+name+')','gu')]){
   for(const m of Array.from(p.text.matchAll(re)).slice(0,18)){
    const reverse=m[0].startsWith(m[1])&&/^(?:co[- ]?)?owner$|^(?:owned by|founder|founded by|licensee|license holder|proprietor)$/i.test(m[1])
    const role=reverse?m[1]:m[2],who=reverse?m[2]:m[1]
    if(/^(?:Contact|About|Our|Meet|Team|Call|Service|Company|Business|Owner|Founder|Mr|Ms|CEO)\b/.test(who))continue
    choices.push({name:who,role:/found/i.test(role)?'founder':/license/i.test(role)?'licensee':'owner',quote:m[0]})
   }
  }
  for(const c of choices){
   const evidence=adjudicate({...c,page},matched,fragments)
   if(evidence.outcome==='inconclusive')continue
   const explicit=p.text.split(c.quote)[1]?.match(/^\s+of\s+([^.,;!\n]{2,60})/i)?.[1]
   if(explicit&&(!fields.company||!clean(explicit).startsWith(clean(fields.company).replace(/\b(llc|inc)\b/g,'').trim())))continue
   if(!found.some(f=>f.name===evidence.name&&f.outcome===evidence.outcome))found.push({...evidence,basis:p.basis})
  }
 }
 const owners=found.filter(f=>f.outcome==='owner_evidence')
 return {pages:matched.map(({url,date,basis})=>({url,date,basis})),links:links.filter(u=>!matched.some(p=>p.url===u)).slice(0,5),
  owner:owners.length===1?owners[0]:null,roles:found.filter(f=>f.outcome!=='owner_evidence'||owners.length>1).slice(0,4),
  reason:owners.length>1?'Conflicting owner names. Review required.':!matched.length?'No readable identity match. Check the branch, phone and address.':!owners.length?'Current ownership unconfirmed.':'Review this evidence before using the name.',
  pitch:pitch(matched,fields.company)}
}
