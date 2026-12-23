const aliases = {
 name:['contact_name','agent_name','full_name'], company:['business_name','company_name','contractor_company_name','contractor_company','title','business','contractor_business_name'],
 industry:[],category:['categoryname','category_name','primary_category'],listing_id:[],review_group:[],hold_reason:[],other_emails:[], license:['license_number','license_no','license_','contractor_license_number','contractor_license','tdlr_number'],
 licensee:['license_holder','licensee_name','license_holder_name','contractor_full_name'], license_status:['license_state_status'],
 permit:['permit_number','permit_id','permit_num','permit_no'],permit_date:['issue_date','issued_date','permit_issue_date'],
 listing_rating:['totalscore','total_score','google_rating'],listing_reviews:['reviewscount','reviews_count','google_reviews'],
 place_id:['placeid','google_place_id'],website:['company_website','domain'], city:['business_city'], region:['state','state_code','business_state'], address:['business_address','street_address'],
 owner:['confirmed_owner','owner_name'], owner_source:['owner_source_url','owner_evidence_url'],
 main_phone:['phone','business_phone','company_phone','phoneunformatted','phone_number','contractor_phone'],
 direct_phone:['direct_line','direct_number'], public_email:['email','email_address','business_email'],
 verified_email:[],verification_source:['email_verification_url','verified_email_source'],research:['summary','research_summary','evidence'],sheet_note:['note','notes','lead_notes','contact_notes','comments','comment','remarks','remark','sales_notes','additional_notes','call_notes','follow_up_notes','focus_and_notes'],
 source_url:['source_link','google_maps_url','url','evidence_url','maps_url'],source_date:['observed_at','checked_at','scrapedat','retrieved_at','date_checked'],
 prospect_id:[],suppressed:[],do_not_call:[],do_not_contact:[],opt_out:[],dnc:[],unsubscribed:[],archived:[],suppression:[],blocked:[]
}
const clean = v=>String(v??'').trim()
export function parseProspects(rows,defaults) {
 const header=rows[0]?.map(v=>clean(v).toLowerCase().replace(/[^a-z0-9]+/g,'_'))||[]
 const data=rows.slice(1).filter(row=>row.some(v=>clean(v)))
 if(!data.length||data.length>1000)throw Error('Use 1 to 1,000 data rows per batch.')
 if(new Set(header.filter(Boolean)).size!==header.filter(Boolean).length)throw Error('Use distinct column names.')
 return data.map((row,index)=>{
  const entry={...defaults}
  for(const [key,names] of Object.entries(aliases)){
   const values=[key,...names].map(name=>clean(row[header.indexOf(name)])).filter(Boolean)
   if(['main_phone','direct_phone','region','public_email','company','do_not_call','do_not_contact'].includes(key)&&new Set(values).size>1)
    throw Error('Conflicting '+key.replaceAll('_',' ')+' fields on row '+(index+2)+'. Keep one value per field.')
   const found=key==='sheet_note'?[...new Set(values.filter(v=>!/^(?:n\/?a|none|unknown|not found|not available|[-–—]+)$/i.test(v)))].join('\n'):values[0]
   if(key==='sheet_note'&&found.length>3000)throw Error('Notes exceed 3,000 characters on row '+(index+2))
   if(found)entry[key]=found
  }
  if(entry.sheet_note&&!entry.research)entry.research=entry.sheet_note
  if(defaults.source==='Apify'&&!entry.company&&entry.name){entry.company=entry.name;delete entry.name}
  if(defaults.source==='License'&&!entry.licensee&&entry.name){entry.licensee=entry.name;delete entry.name}
  if(defaults.source==='Permit'){delete entry.name;delete entry.owner}
  if(entry.source_date)entry.source_date=entry.source_date.split('T')[0]
  if(!/^https?:\/\/[^\s]+$/i.test(entry.source_url)||!/^\d{4}-\d\d-\d\d$/.test(entry.source_date))throw Error('Check source URL and date on row '+(index+2)+'.')
  return entry
 })
}
export function prepareEvidence(entries,selected) {
 const seen=new Set()
 return entries.map((d,i)=>{
  const matches=selected.filter(r=>d.prospect_id ? r.id===d.prospect_id :
   ['license','place_id','main_phone','direct_phone','website','public_email'].some(k=>{
    const norm=v=>k.endsWith('phone')?clean(v).replace(/\D/g,'').replace(/^1(?=\d{10}$)/,''):clean(v).toLowerCase().replace(/^https?:\/\/(www\.)?/,'').replace(/\/$/,'')
    return norm(d[k])&&norm(d[k])===norm(r.person[k])
   }))
  if(matches.length!==1||seen.has(matches[0].id))throw Error('Row '+(i+2)+' needs one distinct selected prospect. Check the match or use prospect_id.')
  const r=matches[0];seen.add(r.id)
  if(d.source==='Hunter'&&!d.prospect_id)throw Error('Include prospect_id for every Hunter result.')
  return {...d,id:r.id,revision:r.revision}
 })
}
export function splitPlan(rows,agents,counts) {
 const distribution=agents.flatMap(a=>{
  const n=Number(counts[a.agent_id]||0)
  if(!Number.isInteger(n)||n<0||n>rows.length)throw Error('Use whole counts within the selection.')
  return Array(n).fill(a)
 })
 if(!rows.length||distribution.length!==rows.length)throw Error('Counts must total the selected leads.')
 return rows.map((r,i)=>({id:r.id,revision:r.revision,owner:r.owner,agent:distribution[i].agent_id}))
}
export function hunterEstimate(rows){
 const available=rows.filter(r=>['review','ready'].includes(r.state)&&!r.person.verified_email)
 const find=available.filter(r=>!r.person.public_email&&r.person.website&&(r.person.owner||r.person.name)).length
 const verify=available.filter(r=>r.person.public_email).length
 return {find,verify,skipped:rows.length-find-verify,credits:find+verify/2}
}

export function reviewMatch(row,channels,filters){
 const d=row.person
 if(filters.sector&&d.industry!==filters.sector)return false
 if(filters.city&&d.city!==filters.city)return false
 const rating=Number(d.listing_rating), reviews=clean(d.listing_reviews)
 const rated=rating>=1&&rating<=5
 const counted=/^[0-9]+$/.test(reviews)
 if(filters.google==='low'&&!(rated&&rating<4))return false
 if(filters.google==='few'&&!(counted&&Number(reviews)<10))return false
 if(filters.google==='unknown'&&rated)return false
 if(filters.google==='unmatched'&&(clean(d.place_id)||rated||counted))return false
 switch(filters.email){
  case 'verified':return channels.checked==='valid'
  case 'missing':return !channels.address
  case 'unchecked':return !!channels.address&&channels.checked!=='valid'
  case 'invalid':return channels.invalid
  default:return true
 }
}
