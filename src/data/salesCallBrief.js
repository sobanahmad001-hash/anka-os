import {auditBrief,industryFor} from './salesAudit.js'

const str=v=>typeof v==='string'?v.trim():''
const norm=v=>str(v).toLowerCase().replace(/^www\./,'')
export function link(value){
 const s=str(value)
 if(!s||/\s/.test(s)||(/^[a-z][a-z0-9+.-]*:/i.test(s)&&!/^https?:\/\//i.test(s)))return ''
 try{
  const url=new URL(/^https?:\/\//i.test(s)?s:'https://'+s)
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.port||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname))return ''
  return url.href
 }catch{return ''}
}
function zoneOK(v){
 if(!str(v))return false
 try{new Intl.DateTimeFormat('en-US',{timeZone:v});return true}catch{return false}
}
// Telephone regions are estimates. Never write inferred locations or zones to the CRM.
const regions={
 'Houston area, TX':['281','346','713','832'],
 'Dallas area, TX':['214','469','945','972'],
 'Austin area, TX':['512','737'],
 'North Texas':['940'],
 'Northeast Texas':['430','903']
}
export function prospectClock(d,now){
 let zone=[d.prospect_zone,d.timezone].find(zoneOK)
 let place=[str(d.city),str(d.state)].filter(Boolean).join(', ')||str(d.location)||str(d.address)
 let estimate=false
 if(!zone){
  const digits=str(d.phone).replace(/\D/g,'')
  const northAmerican=/^1\d{10}$/.test(digits)||(!str(d.phone).startsWith('+')&&digits.length===10)
  const area=northAmerican&&Object.keys(regions).find(k=>regions[k].includes(digits.slice(-10,-7)))
  if(!place&&area){zone='America/Chicago';place=area;estimate=true}
  else if(/^(austin|houston|dallas|san antonio|fort worth),\s*(tx|texas)$/i.test(place))zone='America/Chicago'
 }
 const time=zone?new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(now):''
 return {place,time,estimate,zone}
}

// An address can be public without being verified, and a deliverable mailbox
// does not prove ownership. Keep specific people separate from the front desk.
export function contactChannels(d,report={},owner='',conflict=false){
 const email=v=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(v))?str(v):''
 const digits=n=>str(n).replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
 const main=str(d.main_phone)||str(d.phone)
 const verified=email(d.verified_email)
 const check=report.verification
 const status=v=>v&&norm(v)===norm(check?.value)?check.status:v&&norm(v)===norm(verified)&&link(d.verification_source)?'valid':''
 const direct=x=>!conflict&&owner&&norm(x?.owner)===norm(owner)&&link(x?.url)?str(x.value):''
 const directPhone=direct(report.ownerPhone)
 const directEmail=email(direct(report.ownerEmail))
 const options=[
  [email(d.public_email),'Public email',link(d.source_url)],
  [email(report.companyEmail?.value),'Company email',link(report.companyEmail?.url)],
  [verified,'Contact email',link(d.verification_source)],
  [email(d.email),'Contact email','']
 ]
 const [address,label,url]=options.find(([v])=>v&&status(v)!=='invalid'&&norm(v)!==norm(directEmail))||[]
 const checked=status(address)||(address&&report.companyEmail?.verified&&norm(address)===norm(report.companyEmail.value)?'valid':'')
 return {main,address,label,url,checked,invalid:options.some(([v])=>status(v)==='invalid'),
  ownerPhone:digits(directPhone).length>=7&&digits(directPhone)!==digits(main)?directPhone:'',
  ownerEmail:status(directEmail)!=='invalid'?directEmail:'',
  alternate:str(d.direct_phone)&&digits(d.direct_phone)!==digits(main)&&digits(d.direct_phone)!==digits(directPhone)?str(d.direct_phone):''}
}

export function callBrief(row,audit){
 const d=row.details||{},p=row.preparation
 const firm=str(d.company_name)||str(d.company)
 const saved=link(d.company_website)||link(d.website)
 const report=row.intel?.report||{}
 const site=saved||link(report.site)
 const name=str(row.name)
 const industry=industryFor(str(d.industry)||str(d.category))
 const raw=report.pitch||(p?.state==='ready'?p.pitch:null)
 function matches(v){return !site||!v||norm(new URL(site).hostname)===norm(new URL(v).hostname)}
 const pitch=raw&&(!raw.url||link(raw.url))&&matches(link(raw.url))?raw:null
 const auditSite=link(audit?.site)
 const relevant=(!audit?.site||auditSite)&&(!audit?.industry||industryFor(audit.industry)===industry)&&matches(auditSite)&&(!firm||!str(audit?.firm)||norm(firm)===norm(audit.firm))
 const evidence=relevant&&Array.isArray(audit?.evidence)?audit.evidence.filter(e=>str(e?.text)&&(!e.url||link(e.url))):[]
 const ai=evidence.length&&str(audit?.hypothesis)?audit:null
 const candidates=relevant&&Array.isArray(audit?.identities)?audit.identities.filter(i=>i?.kind==='owner'&&str(i.value)&&link(i.url)&&matches(link(i.url))):[]
 for(const item of [report.owner,p?.owner]){
  if(str(item?.name)&&link(item.url)&&matches(link(item.url)))candidates.push({value:item.name,url:item.url})
 }
 const owner=str(d.owner)
 const owners=new Set([owner,...candidates.map(i=>i.value)].map(norm).filter(Boolean))
 const conflict=!!report.conflict||owners.size>1
 const listed=conflict?'':owner||str(candidates[0]?.value)
 const decision=str(d.decision_maker)||listed
 const channels=contactChannels(d,report,listed,conflict)
 const ownerURL=decision&&((norm(decision)===norm(owner)&&link(d.owner_source))||link(candidates.find(i=>norm(i.value)===norm(decision))?.url))
 const book=industry?auditBrief(industry,row,[str(d.brief),str(d.notes),str(pitch?.quote)].join(' '),row.history||[],row.tasks||[],{evidence}):null
 const topic=book?.topics[0]
 const angle=str(ai?.hypothesis)||str(pitch?.ai?.opportunity)||str(pitch?.opportunity)||str(pitch?.why)||topic?.offer||'Ask where a new inquiry can stall before suggesting a change.'
 const suggested=str(ai?.question)||str(pitch?.ai?.opener)||str(pitch?.opener)||topic?.question||'How does your team follow up when someone asks for a quote?'
 const callback=row.task?.category==='promise'
 const opener=callback?'Hi, I’m calling back from Anka Sphere as requested. Is now a good time to pick up where we left off?':suggested
 const service=str(ai?.service)||str(pitch?.ai?.service)||str(pitch?.service)||topic?.title||'Lead follow-up review'
 const src=ai?evidence[0]:pitch
 return {firm:firm||name||'Contact',contact:firm&&norm(firm)!==norm(name)&&norm(decision)!==norm(name)?name:'',
  decision,ownerURL,conflict,channels,listed,site,industry:industry||str(d.industry)||str(d.category),
  service,opener,angle,follow:callback?suggested:str(ai?.listen)||str(pitch?.ai?.follow)||str(pitch?.ask)||book?.close,
  label:ai?'AI audit':str(pitch?.ai?.opportunity)?'AI opportunity':pitch?'Website research':'Discovery prompt',
  quote:str(src?.text)||str(src?.quote),url:link(src?.url),date:str(src?.date)}
}

