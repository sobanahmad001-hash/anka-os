export const views = {
  manager: ['Overview', 'Projects', 'Review', 'Calendar', 'Assets', 'Team', 'Results'],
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

const reviewStates = new Set(['ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published'])
const priority = {urgent:0,high:1,normal:2}

// Routing follows the saved work stage. Ownership of an earlier step never transfers
// authority to approve, schedule, or inspect material outside the viewer's grants.
function nextStep(card,design,calendar) {
  const delivery = card.deliveries || []
  const complete = status => ({status,done:true,nextAction:'View details'})
  const manager = (status,extra) => ({status,nextAction:status,owner:'Manager',lane:'manager',...extra})
  const marketing = (status,nextAction,extra) => ({status,nextAction,owner:'Marketing',lane:'marketing',...extra})
  if (delivery.some(d=>d.state==='unknown')) return marketing('Check delivery','Check delivery status',{blocked:true})
  if (card.approved) {
    if (!calendar) return complete('Approved')
    if (!delivery.length) return marketing('Ready to deliver','Check approved package',{ready:true})
    const pending = delivery.filter(d=>d.state!=='delivered')
    if (!pending.length) return complete('Delivered')
    if (pending.some(d=>d.state==='planned')) return marketing('Planned','Check delivery plan')
    if (pending.every(d=>d.state==='scheduled')) return marketing('Scheduled','Verify publication',{scheduled:true})
    return marketing('Awaiting confirmation','Check publication status')
  }
  if (design) {
    if (['done','cancelled'].includes(card.status)) return complete(card.status==='done'?'Completed':'Cancelled')
    if (card.changes) return {status:'Changes requested',changesDue:true,owner:'You',lane:'design',nextAction:'Revise design'}
    if (reviewStates.has(card.design_status)) return manager('Awaiting review',{nextAction:'Review design'})
    return {status:card.design_number?'In design':'New assignment',owner:'You',lane:'design',
      nextAction:card.design_number?'Continue design':'Open brief'}
  }
  const writer = card.owner_name || (card.author?'Author':card.assignee?'Writer':'Unassigned')
  const designer = card.designer_name || 'Designer'
  if (card.change_target==='design') {
    if (!card.designer) return manager('Assign designer',{blocked:true,changesDue:true})
    return {status:'Changes requested',changesDue:true,owner:designer,lane:'design',nextAction:'Revise design'}
  }
  if (!card.ready || card.change_target==='copy') {
    if (card.writer_removed) return manager('Assignment blocked',{nextAction:'Reassign writer',blocked:true})
    if (card.change_target==='copy') return {status:'Changes requested',changesDue:true,owner:writer,lane:'content',nextAction:'Revise copy'}
    return {status:card.copy_number?'Writing':'Open',owner:writer,lane:'content',
      nextAction:card.copy_number?'Continue writing':'Draft copy'}
  }
  if (card.kind==='page' && !card.copy_approved) return manager('Review copy',{review:true})
  if (card.needs_design) {
    if (!card.designer) return manager('Assign designer',{blocked:true})
    if (!card.matches_copy || !reviewStates.has(card.design_status)) {
      const outdated=card.design_number && !card.matches_copy
      return {status:outdated?'Update for new copy':'In design',owner:designer,lane:'design',
        nextAction:outdated?'Update design for revised copy':'Prepare design'}
    }
  }
  return manager(card.needs_design?'Review design':'Review copy',{review:true})
}

function groupFor(mode,step,actionable,late,dueToday) {
  if (step.done) return 'Completed'
  if (!actionable) {
    if (mode==='manager') return late||step.blocked?'At risk':'With the team'
    return step.scheduled?'Scheduled':'Waiting'
  }
  if (step.review) return 'Review now'
  if (step.blocked) return 'Unblock work'
  if (step.changesDue) return 'Changes requested'
  if (step.lane==='marketing') return step.ready?'Ready for delivery':'Check delivery'
  if (late) return 'Overdue'
  if (dueToday) return 'Due today'
  if (mode==='design') return step.status==='New assignment'?'New briefs':'In progress'
  return 'Needs my action'
}

function localDay(value) {
  if (!value || value.length===10) return value
  const date=new Date(value)
  return Number.isFinite(date.getTime()) ? dayKey(date) : null
}

export function buildQueue(projects,mode,actor,today=dayKey()) {
  const design = mode==='design'
  return projects.flatMap(project => (design?project.designs:project.cards).map(card => {
    const calendar=!design && ['project_task','engagement_work_item'].includes(card.kind)
    const reference=design&&card.kind==='project_task'?'design_assignment':card.kind
    const kind=card.source_kind||reference
    const sourceId=card.source_id||card.id
    const unread=project.unread?.find(u=>(u.kind===kind && u.id===sourceId) || (design&&u.task===card.id))
    const step=nextStep(card,design,calendar)
    const due=localDay(card.deadline||card.due)
    const nextDelivery=(card.deliveries||[]).filter(d=>d.state!=='delivered' && d.due)
      .map(d=>localDay(d.due)).filter(Boolean).sort()[0]
    const publication=nextDelivery || card.calendar_date
    const writer=(card.change_target==='copy' && card.change_assignee)||card.assignee||card.author
    const mine=design || (!card.writer_removed && (!writer || writer===actor))
    const manages=mode==='manager' && project.lanes.includes('manager')
    const canWrite=!design && project.lanes.includes('content')
    const canDeliver=!design && project.lanes.includes('marketing')
    if (manages && step.lane==='content' && !writer) {
      step.nextAction='Assign a writer'
      step.owner='Manager'
      step.assignment=true
    }
    const actionable=Boolean(!step.done && (
      (step.lane==='manager' && manages) ||
      (step.lane==='design' && design) ||
      (step.lane==='content' && canWrite && mine) ||
      (step.lane==='marketing' && canDeliver && (!step.scheduled || (publication && publication<=today)))
    ))
    // An approved entry has passed its editorial deadline. Only the delivery
    // date can put it back at risk. Publication and work dates stay distinct.
    const target=step.lane==='marketing'?publication:due
    const late=Boolean(!step.done && target && target<today)
    const dueToday=Boolean(!step.done && target===today)
    const rank=step.done?9:!actionable?(late||step.blocked?7:8):
      step.changesDue?0:late?1:card.priority==='urgent'?2:dueToday?3:step.blocked?4:step.review?5:6
    const nextAction=step.done || actionable ? step.nextAction :
      step.scheduled?'Await publication':step.owner==='Unassigned'?'Await assignment':'Waiting for '+step.owner
    const group=step.assignment?'Assign a writer':groupFor(mode,step,actionable,late,dueToday)
    return {
      project,card,design,calendar,sourceId,kind,due,publication,target,late,dueToday,mine,rank,...step,
      actionable,nextAction,group,
      key:[mode,project.project_id,card.kind,card.id].join('/'),
      unread:unread?.unread||0,mentions:unread?.mentions||0,
    }
  })).sort((a,b)=>a.rank-b.rank ||
    (priority[a.card.priority]??2)-(priority[b.card.priority]??2) ||
    (a.target||'9999').localeCompare(b.target||'9999') || a.card.title.localeCompare(b.card.title))
}

function calendarKey(row) {
  return [row.due,row.publication,row.card.calendar_date].filter(Boolean).sort()[0] || '9999'
}

export function visibleQueue(rows,view,query='',filter='') {
  const term=query.trim().toLowerCase()
  const results=rows.filter(r=>{
    if (![r.card.title,r.project.project_name,r.owner,r.status,r.nextAction,r.group].some(t=>t?.toLowerCase().includes(term))) return false
    if (filter==='attention') return r.late||r.blocked||r.changesDue
    if (filter==='messages') return r.unread>0
    if (filter==='review') return r.review
    if (filter==='delivery') return r.calendar && (r.ready || (r.card.deliveries?.length && !r.done))
    if (filter==='all') return true
    switch (view) {
      case 'Review':return r.review
      case 'Content':return !r.calendar
      case 'Calendar':return r.calendar || r.due
      case 'Results':return r.card.deliveries?.length
      case 'Assets':return r.card.design_number
      case 'My Day':return !r.done && (r.actionable || r.mine || r.ready || r.unread || (r.lane==='marketing' && r.project.lanes.includes('marketing')))
      default:return !r.done
    }
  })
  if (view==='Calendar') results.sort((a,b)=>calendarKey(a).localeCompare(calendarKey(b)))
  if (filter==='delivery') results.sort((a,b)=>(a.publication||'9999').localeCompare(b.publication||'9999'))
  return results
}
