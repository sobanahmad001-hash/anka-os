export const starters={
  website:{label:'Website',type:'page',title:'Service page',brief:'Write and review copy, metadata and layout. Check the staged page before release.',needs_design:true},
  organic:{label:'Organic marketing',type:'activity',title:'Campaign post',brief:'Prepare a caption, creative and tracked destination. Check the approved package before scheduling.',needs_design:true},
  creative:{label:'Creative',type:'task',title:'Creative asset',brief:'Supply the creative brief, required formats and acceptance criteria.',needs_design:true},
  custom:{label:'Custom work',type:'task',title:'',brief:'',needs_design:false},
}

export function projectDraft(){
  return {stage:'identity',project:{type:'internal',name:'',description:'',due_date:'',start_date:'',scope:'',exclusions:''},
    client:{name:'',domain:'',email:'',brand_name:''}}
}

export function initialPlan(project) {
  return {objectives:project.description||'',exclusions:project.exclusions||'',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',
    ...(project.type==='retainer'?{period_start:project.start_date||'',period_end:project.due_date||'',renewal:'manual'}:{}),
    items:[]}
}

export function addStarter(plan,service,project) {
  const {type,title,brief,needs_design}=starters[service]
  const item={service,type,title,brief,needs_design,priority:'normal',due:plan.period_end||project.due_date||'',
    ...(type==='activity'?{channel:'social',event_date:plan.period_end||project.due_date||''}:{})}
  return {...plan,items:[...plan.items,item]}
}

export function removeItem(plan,index) {
  return {...plan,items:plan.items.filter((_,i)=>i!==index).map(item=>{
    const copy={...item}
    if(copy.depends_on===index)delete copy.depends_on
    else if(copy.depends_on>index)copy.depends_on--
    return copy
  })}
}

export function withoutBlanks(input) {
  return Object.fromEntries(Object.entries(input).filter(([,v])=>v!==undefined && v!==null && v!==''))
}

export function planInput(plan) {
  const services=Array.from(new Set(plan.items.map(i=>i.service)))
  return {...withoutBlanks(plan),services,items:plan.items.map(item=>{
    const result=withoutBlanks(item)
    if(result.page_id)delete result.slug
    return result
  })}
}

export function checkPlan(plan,source) {
  if (!plan.items.length) return 'Choose a starter to add work.'
  if (!plan.objectives.trim()) return 'Enter the objective and acceptance criteria.'
  try { new Intl.DateTimeFormat('en',{timeZone:plan.timezone}) }
  catch { return 'Choose a valid time zone.' }
  if (source.type==='retainer' && (!plan.period_start || !plan.period_end || plan.period_start>plan.period_end))
    return 'Choose a valid start and end for this period.'
  if(source.type==='retainer'&&source.periods?.some(p=>p.start<=plan.period_end && p.end>=plan.period_start))
    return 'This period overlaps a saved plan. Open existing work or choose another period.'
  const paths=new Set()
  for(const [index,item] of plan.items.entries()) {
    const label='Item '+(index+1)+' · '
    if(source.services?.find(s=>s.id===item.service)?.available===false)return label+'Ask an administrator to configure this service.'
    if (!item.title.trim() || !item.due) return label+'Add a title and work deadline.'
    if (source.type==='retainer'&&(item.due<plan.period_start || (item.event_date||item.due)>plan.period_end))return label+'Keep deadlines and activities inside this period.'
    if (item.assignee && !source.writers.some(w=>w.id===item.assignee)) return label+'Choose a current writer.'
    if (item.depends_on!=null && item.depends_on!=='' && (!Number.isInteger(item.depends_on)||item.depends_on<0||item.depends_on>=index))
      return label+'Choose an earlier assignment.'
    if (item.type==='activity' && item.event_date && item.event_date<item.due) return label+'The activity must follow or match the work deadline.'
    if (item.review_owner && !source.reviewers?.some(m=>m.id===item.review_owner)) return label+'Choose a current reviewer.'
    if (item.tracking_link) {
      try{
        const link=new URL(item.tracking_link)
        if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw Error()
      }catch{return label+'Enter a public tracking link without credentials.'}
    }
    if (item.type==='page') {
      if (!item.page_id && !item.slug?.trim()) return label+'Choose an existing page or give the new page a URL path.'
      const existing=source.pages.find(p=>p.id===item.page_id)
      if (existing?.planned) return label+'Open the existing assignment for this page.'
      if (!item.page_id && (!/^[A-Za-z0-9_./-]+$/.test(item.slug.trim()) || item.slug.includes('//') || item.slug.split('/').some(s=>s==='.'||s==='..')))return label+'Use a page path without a domain, query or parent directory.'
      if (item.page_id && !existing) return label+'Choose a current page.'
      const path=(existing?.slug||item.slug||'').trim().toLowerCase().replace(/^\/+|\/+$/g,'')
      if (paths.has(path)) return label+'This page already appears in the plan.'
      if (!existing && source.pages.some(p=>p.slug?.toLowerCase().replace(/^\/+|\/+$/g,'')===path))
        return label+'Choose the page already using this URL.'
      paths.add(path)
    }
  }
  return ''
}

const shiftDate=(day,offset)=>{
  const value=new Date(day+'T12:00:00Z')
  value.setUTCDate(value.getUTCDate()+offset)
  return value.toISOString().slice(0,10)
}

export function nextPeriod(input) {
  if(!input?.period_start || !input.period_end || input.period_end<input.period_start) return null
  const start=shiftDate(input.period_end,1)
  const monthly=input.period_start.endsWith('-01') && start.endsWith('-01') &&
    new Date(input.period_end).getUTCMonth()===new Date(input.period_start).getUTCMonth()
  const days=1+Math.round((Date.parse(input.period_end)-Date.parse(input.period_start))/86400000)
  const end=monthly?new Date(Date.UTC(+start.slice(0,4),+start.slice(5,7),0)).toISOString().slice(0,10):shiftDate(input.period_end,days)
  return {start,end,count:input.items.length}
}

// Serialize private snapshots so an older autosave cannot overwrite the receipt
// for a successful operation. Preserve the original revision after a failed save.
export function setupWriter(initial,write) {
  let revision=initial?.revision||0
  let saved=JSON.stringify(initial?.draft||{})
  let queue=Promise.resolve()
  return draft=>{
    const snapshot=JSON.stringify(draft)
    const save=async()=>{
      if(snapshot===saved)return
      if(new TextEncoder().encode(snapshot).byteLength>126976)throw new Error('Setup is too large. Split work across smaller batches.')
      const result=await write({revision,draft})
      if(!Number.isInteger(result?.revision))throw new Error('Setup was not confirmed. Reload before continuing.')
      revision=result.revision
      saved=snapshot
    }
    const pending=queue.then(save)
    queue=pending.catch(()=>{})
    return pending
  }
}

// A preview is an editable proposal. Never reuse campaign identifiers, links,
// page assignments or permissions from a previous period.
export function preparePeriod(input,source) {
  const period=nextPeriod(input)
  if(!period)return null
  const shift=day=>{
    const offset=Math.max(0,Math.round((Date.parse(day)-Date.parse(input.period_start))/86400000))
    const date=shiftDate(period.start,offset)
    return date>period.end?period.end:date
  }
  return {period_start:period.start,period_end:period.end,renewal:'manual',objectives:input.objectives,
    exclusions:input.exclusions||'',timezone:input.timezone,items:input.items.map(item=>{
      const next={...item,due:shift(item.due)}
      if(item.event_date)next.event_date=shift(item.event_date)
      if(!source.writers.some(w=>w.id===item.assignee))delete next.assignee
      if(!source.reviewers?.some(w=>w.id===item.review_owner))delete next.review_owner
      for(const key of ['page_id','slug','campaign_id','creative_id','tracking_link','review_date'])delete next[key]
      return next
    })}
}
