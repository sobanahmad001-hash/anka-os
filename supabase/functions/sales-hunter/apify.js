// Server-only. The caller authenticates the manager and binds run IDs to the organization.
const actor = 'nwua9Gu5YrADL7ZDj'
const states = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
const stateNames='Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming'.split('|')
const queries = new Map([['HVAC','HVAC contractor'],['U.S. Real Estate','Real estate agency']])
export function criteriaFor(input) {
  const {industry,state,limit}=input??{}
  const city=String(input?.city??'').trim().replace(/ +/g,' ')
  if (!queries.has(industry)||!states.includes(state)||!Number.isInteger(limit)||limit<1||limit>1000||
      (city && !/^[\p{L}\d][\p{L}\p{M}\d .’'\-]{0,79}$/u.test(city))) throw Error('Check the industry, state, city and listing limit.')
  return {industry,state,city,limit}
}
async function call(token,path,body) {
  if(typeof token!=='string'||!token.trim()||/\s/.test(token)) throw Error('Invalid Apify token.')
  let res
  try {
    res=await fetch('https://api.apify.com/v2/'+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(25000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined
    })
  } catch { throw Error(body?'Apify start unconfirmed. Check Runs before trying again.':'Apify unavailable. Check the connection.') }
  if(!res.ok) throw Object.assign(Error('Apify request failed ('+res.status+').'),{status:res.status})
  return await res.json().catch(()=>{throw Error('Invalid Apify response.')})
}
export async function apifyAccount(token) {
  // A scoped scraper token need not read private account information.
  const {data}=await call(token,'actors/'+actor+'/runs?limit=1')
  if(!Array.isArray(data?.items)) throw Error('Invalid run list.')
  return {connected:true}
}
export async function startApify(token,input) {
  const criteria=criteriaFor(input)
  const {industry,state,city,limit}=criteria
  const cap=limit*6/1000
  const {data}=await call(token,'actors/'+actor+'/runs?maxTotalChargeUsd='+cap,{
    searchStringsArray:[queries.get(industry)],locationQuery:[city,stateNames[states.indexOf(state)],'USA'].filter(Boolean).join(', '),
    maxCrawledPlacesPerSearch:limit,language:'en',scrapeContacts:true,
    maxReviews:0,maxImages:0,maximumLeadsEnrichmentRecords:0
  })
  if(!/^[a-zA-Z0-9]{10,32}$/.test(data?.id??'')||data.actId!==actor) throw Error('Check Apify Runs. Start could not be confirmed.')
  return {runId:data.id,status:data.status,criteria,cap}
}
const clean=v=>typeof v==='string'?v.trim().replace(/[\u0000-\u001f]/g,' ').slice(0,500):''
function link(value) {
  try {
    const u=new URL(value)
    if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password) return u.origin+u.pathname
  } catch { /* no website */ }
  return ''
}
export function mapPlaces(rows,c,date,runId) {
  const counts=new Map()
  const key=r=>clean(r?.title).toLowerCase().replace(/[^\p{L}\d]/gu,'')
  for(const r of rows) counts.set(key(r),(counts.get(key(r))||0)+1)
  return rows.map((r,i)=>{
    if(!clean(r?.title)) return null
    const emails=[...new Set((Array.isArray(r.emails)?r.emails:[]).map(clean).filter(e=>/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e)))]
    const place=clean(r.placeId), city=clean(r.city), category=clean(r.categoryName)
    const website=link(r.website),digits=clean(r.phoneUnformatted||r.phone).replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
    const phone=/^\d{10}$/.test(digits)?'+1'+digits:''
    const reasons=[]
    if(r.countryCode!=='US'||![c.state,stateNames[states.indexOf(c.state)]].includes(r.stateCode||r.state)) reasons.push('Check state')
    if(c.city&&city.toLowerCase()!==c.city.toLowerCase()) reasons.push('Check city')
    if(!(c.industry==='HVAC'?/HVAC|air conditioning|heating contractor/i:/real estate (agent|agency|broker)/i).test(category)) reasons.push('Check category')
    if(!phone) reasons.push('Check phone')
    if(r.permanentlyClosed||r.temporarilyClosed) reasons.push('Check closure')
    if(counts.get(key(r))>1) reasons.push('Repeated name')
    if(!place&&!phone&&!website&&!emails.length) return null
    return {company:clean(r.title),industry:c.industry,category,city,address:clean(r.address),main_phone:phone,
      website,...(Number.isFinite(r.totalScore)&&r.totalScore>=1&&r.totalScore<=5?{listing_rating:String(r.totalScore)}:{}),
      ...(Number.isSafeInteger(r.reviewsCount)&&r.reviewsCount>=0?{listing_reviews:String(r.reviewsCount)}:{}),
      place_id:place,listing_id:place||runId+'-'+i,public_email:emails[0]||'',other_emails:emails.slice(1,15).join(', '),
      source:'Apify',source_date:date,source_url:place?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(clean(r.title))+'&query_place_id='+encodeURIComponent(place):'https://console.apify.com/actors/runs/'+runId,
      review_group:reasons.length?'Hold':'Review',hold_reason:reasons.join(', ')}
  }).filter(Boolean)
}
export async function readApify(token,runId,input) {
  const c=criteriaFor(input)
  if(!/^[a-zA-Z0-9]{10,32}$/.test(runId)) throw Error('Invalid run.')
  const {data}=await call(token,'actor-runs/'+runId)
  if(data?.actId!==actor||data.id!==runId) throw Error('Unexpected Apify run.')
  const result={runId,status:data.status,items:[],cost:data.usageTotalUsd??null}
  if(data.status!=='SUCCEEDED') return result
  if(!/^[a-zA-Z0-9]{10,32}$/.test(data.defaultDatasetId)) throw Error('Invalid dataset.')
  const rows=await call(token,'datasets/'+data.defaultDatasetId+'/items?clean=true&limit='+c.limit+'&fields=title,city,state,stateCode,countryCode,address,categoryName,placeId,totalScore,reviewsCount,website,phone,phoneUnformatted,emails,permanentlyClosed,temporarilyClosed')
  if(!Array.isArray(rows)) throw Error('Invalid results.')
  result.items=mapPlaces(rows.slice(0,c.limit),c,new Date(data.finishedAt).toISOString().slice(0,10),runId)
  result.skipped=rows.length-result.items.length
  return result
}