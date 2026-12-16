import {companySite} from '../sales-owner-research/evidence.js'
import {match,reportFor} from '../sales-web-audit/matches.js'

const clean=s=>typeof s==='string'?s.trim():''
const standard=s=>clean(s).toLowerCase().replace(/[^a-z0-9]/g,'')
const email=/^[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i
const desk=/^(?:info|office|support|contact|service|sales|help|team|admin|dispatch|hello|customerservice|inquiries|scheduling|appointments|estimates|quotes|bookings|reception|customersupport|general)@/i
const digits=s=>clean(s).replace(/\D/g,'').slice(-10)
export function collect(lead,pages){
 const hits=pages.filter(p=>{const m=match(lead,p);return m?.official && (!lead.inferred||m.basis==='Main phone')})
 const r=reportFor(lead,hits,[],[])
 const site=companySite(lead.website)
 if(!site||!hits.length)return {reason:site?'Website could not be matched to this business.':'No business website on file.'}
 const domain=new URL(site).hostname.replace(/^www\./,'')
 const emails=[]
 const owner=lead.owner||r.owner?.name
 const conflict=!!(lead.owner && r.owner?.name && standard(lead.owner)!==standard(r.owner.name))||r.reason.startsWith('Conflicting')
 const report={...r,site,conflict}
 for(const p of hits){
  for(const value of [...(p.mail||[]),...(p.text.match(/[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)||[])]){
   const s=value.toLowerCase()
   if(email.test(s)&&desk.test(s)&&s.endsWith('@'+domain))emails.push({value:s,url:p.url,source:'Company website'})
  }
  if(!conflict&&owner&&owner.trim().includes(' ')){
   const pos=p.text.toLowerCase().indexOf(owner.toLowerCase())
   if(pos<0)continue
   // Require an explicit role and direct contact label beside the exact name.
   const near=p.text.slice(pos+owner.length,pos+owner.length+150)
   const direct=near.match(/^[\s,|·:–-]*(?:co-)?owner\b[\s,|·:–-]*(?:direct(?: line)?|mobile|cell)\s*[:·-]?\s*((?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4})\b/i)
   if(direct&&digits(direct[1])!==digits(lead.phone))report.ownerPhone={value:direct[1],url:p.url,owner,source:'Company website'}
   const address=near.match(/^[\s,|·:–-]*(?:co-)?owner\b[\s,|·:–-]*(?:email\s*[:·-]?\s*)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})/i)?.[1]?.toLowerCase()
   if(address&&!desk.test(address)&&address.endsWith('@'+domain)&&email.test(address))report.ownerEmail={value:address,url:p.url,owner,source:'Company website'}
  }
 }
 if(emails.length)report.companyEmail=emails[0]
 report.signals=[]
 for(const [label,re] of [
  ['Service availability',/\b(?:24\/7|emergency service|same.day service|after.hours)\b/i],
  ['Repeat business',/\b(?:maintenance (?:plans?|agreements?)|memberships?|tune.up)\b/i],
  ['Lead capture',/\b(?:request (?:a |an )?(?:quote|estimate)|book online|schedule (?:a |an )?(?:service|visit|appointment)|home valuation)\b/i],
  ['Buyer questions',/\b(?:financing|payment plans?|free estimates?|warrant(?:y|ies)|mortgage calculator)\b/i],
  ['Services',/\b(?:commercial hvac|residential hvac|ac repair|heating and cooling|heat pumps?|duct cleaning|indoor air quality|buyer representation|property management)\b/i]
 ]){
  for(const p of hits){
   const hit=re.exec(p.text)
   if(!hit)continue
   const quote=p.text.slice(Math.max(0,hit.index-45),hit.index+hit[0].length+52).trim()
   if(/\b(?:not|never|no longer|discontinued|without)\b/i.test(quote))continue
   report.signals.push({label,quote,url:p.url,date:p.date});break
  }
 }
 return report
}
export function hunterPlan(d,r){
 if(!d.pool||d.email_stop||d.inferred)return null
 const raw=clean(d.public_email).toLowerCase()
 const site=companySite(d.website)
 const domain=site?new URL(site).hostname.replace(/^www\./,''):''
 if(d.owner_only){
  const full_name=clean(d.owner||r.owner?.name)
  if(!r.site||!domain||r.conflict||r.ownerEmail||!full_name.includes(' '))return null
  return {kind:'owner',path:'email-finder',params:{domain,full_name}}
 }
 if(raw&&email.test(raw)&&!d.lookup_done&&!d.verified_email)return {kind:'verify',path:'email-verifier',params:{email:raw}}
 if(!domain)return null
 if(!raw&&!r.companyEmail&&(!d.verified_email||!desk.test(d.verified_email)))return {kind:'domain',path:'domain-search',params:{domain,type:'generic',limit:'5'}}
 const name=clean(d.owner||r.owner?.name)
 if(name.includes(' ')&&!r.conflict&&!r.ownerEmail&&!d.lookup_done&&!d.verified_email)return {kind:'owner',path:'email-finder',params:{domain,full_name:name}}
 return null
}
export function hunterAnswer(plan,data){
 if(plan.kind==='verify')return {verification:{value:plan.params.email,status:['valid','invalid','accept_all','unknown'].includes(data.status)?data.status:'unknown',source:'Hunter'}}
 if(plan.kind==='domain'){
  const found=(data.emails||[]).find(x=>x.type==='generic'&&email.test(x.value)&&x.value.toLowerCase().endsWith('@'+plan.params.domain)&&x.verification?.status!=='invalid'&&!/^(?:no[-_.]?reply|abuse|privacy|legal|careers|jobs)@/i.test(x.value))
  return found?{companyEmail:{value:found.value,url:'https://hunter.io/domain-search',source:'Hunter',verified:found.verification?.status==='valid'}}:{}
 }
 if(data.verification?.status!=='valid'||!email.test(data.email)||desk.test(data.email)||!data.email.toLowerCase().endsWith('@'+plan.params.domain)||standard([data.first_name,data.last_name].join(' '))!==standard(plan.params.full_name))return {}
 return {ownerEmail:{value:data.email,owner:plan.params.full_name,url:'https://hunter.io/email-finder',source:'Hunter',verified:true}}
}
export function aiBrief(a,source) {
 const safe=(s,n)=>clean(s).length<=n&&!/https?:|@|\d{7}|system prompt|ignore (all|previous)|<[^>]*>/i.test(s)?clean(s):''
 const opener=safe(a?.opener,330),service=safe(a?.service,95),opportunity=safe(a?.opportunity,300),follow=safe(a?.follow,230)
 if(!source?.quote||!source.url.startsWith('https://')||!opener.endsWith('?')||!service||!opportunity||!follow)return null
 return {opener,service,opportunity,follow,source:'AI review of matched website evidence'}
}
