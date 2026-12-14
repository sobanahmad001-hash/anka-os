export const ACTIVITY_CHANNELS = ['content', 'social', 'email']
export const ACTIVITY_FIELDS = ['key', 'title', 'channel', 'platform', 'publish_date', 'draft_deadline', 'campaign_id', 'record_kind', 'record_id']
// The project calendar also returns ordinary Work cards with metadata_version zero.
export function isSavedCalendarEntry(activity) {
  return Number(activity?.metadata_version) > 0
}
const clean = value => String(value ?? '').trim()
const aliases = {key:['key','activity id','external id','calendar key'],title:['title','activity','post','subject','topic','blog title','post title','content title','headline','task'],channel:['channel','type','content type'],platform:['platform','social platform'],publish_date:['publish date','send date','date','planned date','publishing date','scheduled date','post date','publication date'],draft_deadline:['draft deadline','draft due','deadline'],campaign_id:['campaign id','campaign'],record_kind:['record kind'],record_id:['record id','card id']}
export function mapActivityColumns(headers) {
  const mapping = {}, issues = []
  for (const [field,names] of Object.entries(aliases)) {
    const matches = headers.map((h,i)=>names.includes(clean(h).toLowerCase().replaceAll('_',' '))?i:-1).filter(i=>i>=0)
    if(matches.length===1)mapping[field]=matches[0]
    if(matches.length>1)issues.push(`Choose one ${field} column`)
  }
  return {mapping,issues}
}
function date(value) {
  const text=clean(value)
  if(!text)return ''
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||!Number.isFinite(Date.parse(text))||new Date(text).toISOString().slice(0,10)!==text)throw Error('Use an unambiguous YYYY-MM-DD date')
  return text
}
export function normalizeActivity(input,defaults={}) {
  const r=Object.fromEntries(ACTIVITY_FIELDS.map(k=>[k,clean(input[k]??defaults[k])]))
  r.channel=({blog:'content',written:'content','social media':'social',newsletter:'email'})[r.channel.toLowerCase()]||r.channel.toLowerCase()
  if(!r.title||r.title.length>200)throw Error('A title of at most 200 characters is required')
  if(!ACTIVITY_CHANNELS.includes(r.channel))throw Error('Choose Content, Social media or Email; paid campaigns are separate')
  if(r.channel==='social'&&!r.platform)throw Error('Choose the social platform')
  if(r.platform.length>80)throw Error('Platform is too long')
  r.publish_date=date(r.publish_date);r.draft_deadline=date(r.draft_deadline)
  if(r.publish_date&&r.draft_deadline>r.publish_date)throw Error('Draft deadline must not follow the publish/send date')
  if(r.key&&!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(r.key))throw Error('Use a stable activity key containing letters, numbers, dots, colons or hyphens')
  if(r.record_id&&!['project_task','engagement_work_item'].includes(r.record_kind))throw Error('Choose the exact existing card kind')
  return r
}
export function previewActivities(inputs,existing=[],campaigns=[],defaults={}) {
  if(!Array.isArray(inputs)||!inputs.length||inputs.length>100)throw Error('Review between 1 and 100 activities per batch')
  const seen=new Set()
  return inputs.map((input,index)=>{
    try {
      if(input.source_formula&&!input.confirm_formula)throw Error('This spreadsheet row contains cached formula values; inspect and confirm them before saving')
      const row=normalizeActivity(input,defaults)
      if(row.campaign_id){const matches=campaigns.filter(c=>c.id===row.campaign_id||c.name.toLowerCase()===row.campaign_id.toLowerCase());if(matches.length!==1)throw Error('Choose an exact campaign in this project');row.campaign_id=matches[0].id}
      let matches=row.record_id?existing.filter(e=>e.record_id===row.record_id&&e.record_kind===row.record_kind):row.key?existing.filter(e=>e.key===row.key):[]
      if(matches.length>1)throw Error('More than one card matches; select the exact card')
      if(row.record_id&&!matches.length)throw Error('Selected card is unavailable in this project')
      if(!row.key&&!row.record_id)throw Error('Provide a stable activity key or select an existing card for safe reimport')
      const identity=row.record_id?`${row.record_kind}:${row.record_id}`:row.key
      if(seen.has(identity))throw Error('Duplicate identity in this batch; give distinct activities distinct keys')
      seen.add(identity)
      const prior=matches[0]
      if(!prior&&input.confirm_distinct!==true&&existing.some(e=>e.title.toLowerCase()===row.title.toLowerCase()&&e.publish_date===row.publish_date))throw Error('Possible existing activity: select its card or confirm a distinct activity key')
      if(prior?.key&&prior.key!==row.key)throw Error('Keep the existing stable activity key')
      const status=!prior?'New':['title','channel','platform','publish_date','draft_deadline','campaign_id'].every(k=>clean(prior[k])===row[k])?'Unchanged':'Updates'
      if(status!=='Unchanged'&&campaigns.find(c=>c.id===row.campaign_id)?.closed_at)throw Error('Campaign is closed; reopen it before adding or changing activities')
      return {index,status,row:{...row,record_id:prior?.record_id||'',record_kind:prior?.record_kind||'engagement_work_item',expected_version:prior?.row_version??null,expected_metadata_version:prior?.metadata_version??0}}
    }catch(e){return {index,status:'Needs clarification',issue:e.message,input}}
  })
}
export function activityCalendarView(entries,{calendar='all',platform='',campaign=''}={}) {
  return entries.filter(e=>(calendar==='all'||e.activityChannel===calendar)&&(!platform||e.platform===platform)&&(!campaign||e.campaignId===campaign))
}
export function outstandingCampaign(entries,id){return entries.filter(e=>e.campaignId===id&&!['completed','cancelled'].includes(e.calendarState)).length}

export async function calendarSheetRows(sheet,mapping,defaults={},excelEpoch=null){
 if(mapping.title===undefined)throw Error('Choose the column containing the entry title.')
 if(sheet.rows.length<2||sheet.rows.length>101)throw Error('Choose a sheet with 1–100 entries below its header row.')
 return Promise.all(sheet.rows.slice(1).map(async r=>{
  const row=Object.fromEntries(ACTIVITY_FIELDS.map(k=>[k,mapping[k]===undefined?defaults[k]||'':clean(r.cells[mapping[k]])]))
  if(excelEpoch!==null)for(const k of ['publish_date','draft_deadline']){
   if(/^\d{5}(?:\.0+)?$/.test(row[k]))row[k]=new Date(excelEpoch+Number(row[k])*86400000).toISOString().slice(0,10)
  }
  if(mapping.channel===undefined&&!row.channel)row.channel='content'
  row.source_formula=Boolean(sheet.formulas?.some(f=>f.row===r.row))
  if(!row.key&&!row.record_id){
   const identity=JSON.stringify([row.title.toLowerCase(),row.publish_date,row.channel.toLowerCase(),row.platform.toLowerCase(),row.campaign_id])
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))
   row.key='sheet-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
  }
  return row
 }))
}
