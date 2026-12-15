export const views = {
  manager: ['Overview', 'Projects', 'Review', 'Calendar', 'Team', 'Results'],
  studio: ['My Day', 'Projects', 'Content', 'Calendar', 'Assets'],
  design: ['My Queue', 'Projects', 'Workshop', 'Assets'],
}
export const roles = {manager:'Marketing Manager',studio:'Content & Marketing',design:'Designer'}

export function workspaces(projects, manager) {
  const modes = []
  if (manager || projects.some(p => p.lanes.includes('manager'))) modes.push('manager')
  if (projects.some(p => p.lanes.includes('design'))) modes.push('design')
  if (projects.some(p => !p.lanes.includes('manager') && p.lanes.some(l => l==='content'||l==='marketing'))) modes.push('studio')
  return modes
}

export function projectsFor(projects,mode) {
  return projects.filter(p => mode === 'studio'
    ? p.lanes.some(l => l==='content'||l==='marketing')
    : p.lanes.includes(mode))
}

export function dayKey(date = new Date()) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
}

function nextStep(card, design, calendar) {
  const delivery=card.deliveries || []
  if (delivery.some(d=>d.state==='unknown')) return {status:'Check delivery',blocked:true,owner:'Marketing'}
  if (card.approved) {
    if (!calendar || design) return {status:'Approved',done:true}
    if (!delivery.length) return {status:'Ready to deliver',owner:'Marketing',ready:true}
    if (delivery.every(d=>d.state==='delivered')) return {status:'Delivered',done:true}
    if (delivery.some(d=>d.state==='planned')) return {status:'Planned',owner:'Marketing'}
    return {status:delivery.every(d=>d.state==='scheduled')?'Scheduled':'Awaiting confirmation',owner:'Marketing'}
  }
  if (design) {
    if (['done','cancelled'].includes(card.status)) return {status:card.status==='done'?'Completed':'Cancelled',done:true}
    if (card.changes) return {status:'Changes requested',changesDue:true,owner:'You'}
    if (card.design_status==='ready_for_internal_review') return {status:'Awaiting review',owner:'Manager'}
    return {status:card.design_number?'In design':'New assignment',owner:'You'}
  }
  const writer = card.writer_removed ? 'Reassign writer' : card.owner_name || (card.author?'Author':'Unassigned')
  if (card.change_target) return {status:'Changes requested',changesDue:true,owner:card.change_target==='design'? card.designer_name||'Designer':writer}
  if (!card.ready) return {status:card.writer_removed?'Assignment blocked':card.copy_number?'Writing':'Open',blocked:card.writer_removed,owner:writer}
  if (card.kind==='page' && !card.copy_approved) return {status:'Review copy',review:true,owner:'Manager'}
  if (card.needs_design) {
    if (!card.designer) return {status:'Assign designer',owner:'Manager',blocked:true,review:true}
    if (!card.matches_copy || !['ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published'].includes(card.design_status)) {
      return {status:card.design_number && !card.matches_copy?'Update for new copy':'In design',owner:card.designer_name || 'Designer'}
    }
  }
  return {status:card.needs_design?'Review design':'Review copy',review:true,owner:'Manager'}
}

export function buildQueue(projects,mode,actor,today=dayKey()) {
  const design = mode==='design'
  return projects.flatMap(project => (design?project.designs:project.cards).map(card => {
    const calendar=!design && ['project_task','engagement_work_item'].includes(card.kind)
    const reference=design&&card.kind==='project_task'?'design_assignment':card.kind
    const kind=card.source_kind||reference
    const sourceId=card.source_id||card.id
    const unread=project.unread?.find(u=>u.kind===kind && u.id===sourceId || (design&&u.task===card.id))
    const step=nextStep(card,design,calendar)
    const due=card.deadline||card.due||card.calendar_date
    const mine=design || (!card.writer_removed && ((card.change_assignee||card.assignee||card.author)===actor || (!card.assignee&&!card.author)))
    const late=Boolean(!step.done && due && due<today)
    const rank=step.changesDue?0:step.review?1:step.blocked||late?2:step.ready?3:step.done?6:mine?4:5
    return {
      project,card,design,calendar,sourceId,kind,due,late,mine,rank,...step,
      key:[mode,project.project_id,card.kind,card.id].join('/'),
      unread:unread?.unread||0,mentions:unread?.mentions||0,
    }
  })).sort((a,b)=>a.rank-b.rank ||
    ['urgent','high','normal'].indexOf(a.card.priority||'normal')-['urgent','high','normal'].indexOf(b.card.priority||'normal') ||
    (a.due||'9999').localeCompare(b.due||'9999') || a.card.title.localeCompare(b.card.title))
}

export function visibleQueue(rows,view,query,filter) {
  const term=query.trim().toLowerCase()
  const results=rows.filter(r=>{
    if (!([r.card.title,r.project.project_name,r.owner,r.status].some(t=>t?.toLowerCase().includes(term)))) return false
    if (filter==='attention') return r.late||r.blocked||r.changesDue
    if (filter==='messages') return r.unread>0
    if (filter==='review') return r.review
    if (filter==='delivery') return r.calendar && (r.ready || (r.card.deliveries?.length && !r.done))
    if (filter==='all') return true
    switch (view) {
      case 'Review':return r.review
      case 'Content':return !r.calendar
      case 'Calendar':return r.calendar
      case 'Results':return r.card.deliveries?.length
      case 'Assets':return r.card.design_number
      case 'My Day':return !r.done && (r.mine || r.ready || r.unread)
      default:return !r.done
    }
  })
  if (view==='Calendar'||filter==='delivery') results.sort((a,b)=>
    (a.card.deliveries?.find(d=>d.state!=='delivered')?.due||a.card.calendar_date||'9999')
      .localeCompare(b.card.deliveries?.find(d=>d.state!=='delivered')?.due||b.card.calendar_date||'9999'))
  return results
}
