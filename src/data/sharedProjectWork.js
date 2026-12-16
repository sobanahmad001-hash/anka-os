import {calendarProgress} from './calendarProgress.js'
import {latestSchemaReview} from './websiteSchemaReview.js'
import { displayPageTitle, latestManualSeoReview, recordedNextAction } from './projectWorkPipeline.js'
import { supabase } from '../lib/supabase.js'
import { deliveryCalendarDate } from './marketingServiceDelivery.js'

async function pages(query, key = 'id') {
  const rows = []
  let cursor
  while (true) {
    let request = query().order(key).limit(250)
    if (cursor) request = request.gt(key, cursor)
    const {data, error} = await request
    if (error) throw error
    rows.push(...data)
    if (data.length < 250) return rows
    cursor = data.at(-1)[key]
  }
}

export async function readSharedWork(workspace, signal, {includePageAssets=true,includePipelineEvidence=false}={}) {
  const {project, engagement} = workspace
  const org = project.organization_id
  const scoped = (table, fields) => supabase.from(table).select(fields).eq('project_id',project.id).abortSignal(signal)
  const base = (table, fields) => scoped(table,fields).eq('organization_id',org)
  const services = new Map(workspace.services.filter(s=>['planned','active'].includes(s.status)).map(s=>[s.id,s]))
  const owners = new Map(workspace.teamMembers.map(m=>[m.id,m.name]))
  const projectPath = '/sphere/workspace/projects/'+project.id+'?'
  const ownerPath = params => projectPath+new URLSearchParams(params)
  async function inventory() {
    const rows=[]
    for(let offset=0;;){
      const {data,error}=await supabase.rpc('website_page_index',{p_org:org,p_project:project.id,p_offset:offset}).abortSignal(signal)
      if(error){if(error.code==='42501')return []; throw error}
      rows.push(...data.items)
      offset+=data.items.length
      if(!data.items.length || offset>=data.total)return rows
    }
  }
  const [work,tasks,brand,social,seo,delivery,website,progress]=await Promise.all([
    engagement?pages(()=>base('work_items',includePipelineEvidence?'id,title,department_id,status,assignee_id,due_date,row_version,pipeline_evidence_phase_key':'id,title,department_id,status,assignee_id,due_date').eq('engagement_id',engagement.id).is('deleted_at',null)):[],
    pages(()=>base('tasks','id,title,status,assigned_to,due_date,department_id').is('archived_at',null)),
    pages(()=>base('brand_deliverable_cards','work_item_id,deliverable_id,engagement_service_id,stage,brand_kind'),'work_item_id'),
    pages(()=>scoped('social_work_cards','id,work_item_id,engagement_service_id,stage,original_month,planned_date,scheduled_date,published_date')),
    pages(()=>scoped('seo_work_cards','id,work_item_id,service_id,state,month_start')),
    pages(()=>scoped('marketing_delivery_cards','id,work_item_id,service_id,period_id,stage,planned_date,scheduled_on,delivered_on')),
    inventory(),
    (async()=>{
      const result=await supabase.rpc('sphere_page_progress',{p_project:project.id}).abortSignal(signal)
      return result.error?{}:result.data||{}
    })()
  ])
  const overlays=new Map()
  function attach(c,group,serviceId,params,status,day){
    if(services.has(serviceId))overlays.set(c.work_item_id,{group,status,day,href:ownerPath(params),...(c.brand_kind?{brandKind:c.brand_kind,deliverableId:c.deliverable_id}:{})})
  }
  for(const c of brand)attach(c,'Branding & Design',c.engagement_service_id,{tab:'branding-work',deliverable:c.deliverable_id},c.stage)
  for(const c of social)attach(c,'Marketing',c.engagement_service_id,{tab:'marketing-work',source:'social',card:c.id,service:c.engagement_service_id,month:c.original_month.slice(0,7)},c.stage,c.published_date||c.scheduled_date||c.planned_date)
  for(const c of seo)attach(c,'Marketing',c.service_id,{tab:'marketing-work',source:'seo',card:c.id,service:c.service_id,month:c.month_start.slice(0,7)},c.state)
  for(const c of delivery)attach(c,'Marketing',c.service_id,{tab:'marketing-work',source:'delivery',card:c.id,service:c.service_id,period:c.period_id},c.stage,deliveryCalendarDate(c))
  const calendar = new Map((workspace.deliveryJourney?.calendar || []).map(row => [row.key, row]))
  const groups={development:'Website',design:'Branding & Design',content:'Content',marketing:'Marketing',website:'Website',web:'Website'}
  const websiteWork=new Set(website.flatMap(p=>(p.work||[]).map(w=>w.kind+':'+w.id)))
  function canonical(item,kind){
    const key=kind+':'+item.id
    const linked=progress[key]
    const responsible=linked?.owner||item.assignee_id||item.assigned_to
    const overlay=kind==='engagement_work_item'?overlays.get(item.id):null
    return {...(overlay?.brandKind?{brandKind:overlay.brandKind,deliverableId:overlay.deliverableId}:{}),key,title:item.title,rowVersion:item.row_version,evidencePhase:item.pipeline_evidence_phase_key,group:overlay?.group||(websiteWork.has(key)?'Website':groups[item.department_id]||item.department_id||'Project'),
      status:linked?.status||overlay?.status||calendarProgress(item.status,calendar.get(key)?.stage),workStatus:linked?.status||item.status,dueDate:item.due_date,day:overlay?.day||item.due_date,ownerId:responsible,owner:owners.get(responsible),
      href:overlay?.href||'/sphere/workspace/items/'+kind+'/'+item.id}
  }
  const pageRows=new Map(website.map(p=>[p.id,{key:'page:'+p.id,title:includePipelineEvidence?displayPageTitle(p.title):p.title,group:'Website',status:p.state||'Page',
    page:p,schemaReview:includePipelineEvidence?latestSchemaReview(p):null,manualSeoReview:includePipelineEvidence?latestManualSeoReview(p.brief,p.url):null,nextAction:recordedNextAction(p.brief),href:ownerPath({tab:'website-work',page:p.id})}]))
  const visible=work.filter(w=>w.id!==workspace.foldedFoundation||w.assignee_id||w.due_date||
    w.status!=='not_started'||w.title!=='Brand foundation'||overlays.has(w.id)||w.pipeline_evidence_phase_key)
  return [...visible.map(w=>canonical(w,'engagement_work_item')),...tasks.map(t=>canonical(t,'project_task')),...(includePageAssets?[...pageRows.values()]:[])]
}
