export const views = {
  manager: ['Overview', 'Projects', 'Content', 'Design queue', 'Review', 'Calendar', 'Assets', 'Team', 'Operations', 'Results', 'Inventory', 'Reconcile'],
  studio: ['My Day', 'Projects', 'Content', 'Calendar', 'Assets'],
  design: ['My Queue', 'Projects', 'Workshop', 'Assets'],
}
export const roles = {manager:'Marketing Manager',studio:'Content & Marketing',design:'Designer'}

export function workspaces(projects, manager) {
  const modes = []
  if (manager || projects.some(p => p.lanes.includes('manager'))) modes.push('manager')
  if (projects.some(p => p.lanes.includes('design'))) modes.push('design')
  if (projects.some(p => !p.lanes.includes('manager') && p.lanes.some(l => l==='content'||l==='marketing'))) modes.push('studio')
  if(projects.some(p=>p.content_view&&p.lanes.includes("content")))return ["studio",...modes.filter(m=>m!=="studio")]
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
  if(card.item_type==='direct'&&card.dependency&&!['done','completed','cancelled','archived'].includes(card.status)){
    return {direct:true,dependency:card.dependency,blocked:true,status:'Waiting for '+card.dependency.title,owner:'Manager',nextAction:'View assignment'}
  }
  if (card.item_type==='direct') {
    const done=['done','completed','cancelled','archived'].includes(card.status)
    return {direct:true,done,blocked:card.status==='blocked',lane:card.lane,owner:'You',
      status:card.status.replaceAll('_',' '),nextAction:'View assignment'}
  }
  const delivery = card.deliveries || []
  const complete = status => ({status,done:true,nextAction:'View details'})
  const manager = (status,extra) => ({status,nextAction:status,owner:'Manager',lane:'manager',...extra})
  const marketing = (status,nextAction,extra) => ({status,nextAction,owner:'Marketing',lane:'marketing',...extra})
  if (card.review && ['linked','excluded'].includes(card.review.decision) && ['inventory','legacy'].includes(card.item_type))
    return {inventory:card.item_type==='inventory',legacy:card.item_type==='legacy',status:card.review.decision==='linked'?'Linked to work':'Outside scope',owner:'Manager',nextAction:'Review decision'}
  if (card.item_type==='inventory') return {inventory:true,status:'Inventory',owner:'Manager',nextAction:'Select for production'}
  if (card.item_type==='legacy') return {legacy:true,status:'Unmapped · '+(card.status||'Open').replaceAll('_',' '),owner:card.owner_name||'Manager',nextAction:'Inspect source'}
  if (card.dependency) return {dependency:card.dependency,blocked:true,status:'Blocked by '+card.dependency.title,owner:card.dependency.owner||'Manager'}
  if (!design && card.next_owner===null && card.ready && !card.approved && !card.change_target) {
    return {blocked:true,assignment:true,status:'Independent reviewer needed',owner:'Administrator',lane:'admin'}
  }
  const stage=card.execution_state
  if (!design && (['stale','reconcile'].includes(stage)||delivery.some(d=>['unknown','failed'].includes(d.state))))
    return manager(stage==='stale'?'Package changed':'Check delivery',{blocked:true,failure:true,nextAction:'Reconcile delivery'})
  if (!design && card.approved) {
    if (stage==='email') return manager('Email handoff',{ready:true,nextAction:'Review Reach campaign'})
    if (stage==='verified') return complete('Verified')
    if (stage==='hold') return manager('Release on hold',{blocked:true,implementation:true})
    if (stage==='client') return manager('Client decision',{client:true,nextAction:'Check client approval'})
    if (stage==='verification') return manager('Verification due',{verification:true,nextAction:'Verify release evidence'})
    if (stage==='release') return manager('Ready for release',{ready:true,nextAction:'Check release authority'})
    if (stage==='manual') return manager('Manual delivery required',{ready:true,nextAction:'Record delivery evidence'})
    if (stage==='qa') return manager('Staging QA',{implementation:true,nextAction:'Review staged checks'})
    if (card.kind==='page') return manager('Implementation',{implementation:true,nextAction:'Check implementation'})
    if (stage==='implementation') return manager('Publishing setup required',{blocked:true,nextAction:'Check destination'})
    if (stage==='package') return manager('Ready to deliver',{ready:true,nextAction:'Check approved package'})
    if (stage==='scheduled') return manager('Scheduled',{scheduled:true,verification:true,nextAction:'Verify publication'})
  }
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
    if (!card.designer) return manager('Assign designer',{assignment:true,blocked:true,changesDue:true})
    return {status:'Changes requested',changesDue:true,owner:designer,lane:'design',nextAction:'Revise design'}
  }
  if (!card.ready || card.change_target==='copy') {
    if (card.shared_manager&&!card.assignee) return {status:card.change_target==='copy'?'Changes requested':card.copy_number?'Writing':'Open',
      owner:'Shared managers',lane:'content',changesDue:card.change_target==='copy',nextAction:card.copy_number?'Continue writing':'Draft copy'}
    if (card.writer_removed) return manager('Assignment blocked',{nextAction:'Reassign writer',blocked:true,assignment:true})
    if (!card.assignee) return manager('Writer needed',{nextAction:'Assign a writer',assignment:true})
    if (card.change_target==='copy') return {status:'Changes requested',changesDue:true,owner:writer,lane:'content',nextAction:'Revise copy'}
    return {status:card.copy_number?'Writing':'Open',owner:writer,lane:'content',
      nextAction:card.copy_number?'Continue writing':'Draft copy'}
  }
  if ((card.kind==='page'||(card.needs_design && !(card.matches_copy && reviewStates.has(card.design_status)))) && !card.copy_approved) return manager('Review copy',{review:true})
  if (card.needs_design) {
    if (!card.designer) return manager('Assign designer',{assignment:true,blocked:true})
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
  if (step.dependency) return 'Blocked by prerequisites'
  if (step.assignment && actionable) return 'Assign an owner'
  if (step.implementation && actionable) return 'Implementation and QA'
  if (step.verification && actionable) return 'Verify delivery'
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

function queueCards(project,mode,actor) {
  if(mode==='design') return project.designs
  if(mode!=='studio'||!project.direct?.length) return project.cards
  const seen=new Set(project.cards.map(c=>c.kind+':'+c.id))
  const dependency=project.intake==='discovery'?{title:'project discovery'}:project.intake==='plan'?{title:'plan approval'}:null
  const direct=project.direct.filter(c=>c.assignee===actor && project.lanes.includes(c.lane)
    && !seen.has(c.kind+':'+c.id)).map(c=>({...c,item_type:'direct',dependency}))
  return [...project.cards,...direct]
}

export function buildQueue(projects,mode,actor,today=dayKey()) {
  const design = mode==='design'
  return projects.flatMap(project => queueCards(project,mode,actor).map(card => {
    const calendar=!design && (card.item_type?card.item_type==='activity':['project_task','engagement_work_item'].includes(card.kind))
    const reference=design&&card.kind==='project_task'?'design_assignment':card.kind
    const kind=card.source_kind||reference
    const sourceId=card.source_id||card.id
    const unread=project.unread?.find(u=>(u.kind===kind && u.id===sourceId) || (design&&u.task===card.id))
    const step=nextStep(card,design,calendar)
    const due=localDay(card.deadline||card.due)
    const nextDelivery=(card.deliveries||[]).filter(d=>d.state!=='delivered' && d.due)
      .map(d=>localDay(d.due)).filter(Boolean).sort()[0]
    const publication=nextDelivery || card.calendar_date
    const manages=mode==='manager' && project.lanes.includes('manager')
    const shared=manages&&card.shared_manager===true&&(!card.assignee||card.assignee===actor)
    const mine=design || shared || (!card.writer_removed && !!card.assignee && card.assignee===actor)
    const canWrite=!design && project.lanes.includes('content')
    const canDeliver=!design && project.lanes.includes('marketing')
    const excluded=step.inventory || step.legacy
    const ownerMatches=shared||!Object.hasOwn(card,'next_owner') || card.next_owner===actor
    if (!shared && card.next_owner_name && !step.done && !step.dependency) step.owner=card.next_owner_name
    const actionable=Boolean(!step.done && !step.direct && ownerMatches && !excluded && !step.dependency &&
      (!step.scheduled || (publication && publication<=today)) && (
      (step.lane==='manager' && manages) ||
      (step.lane==='design' && design) ||
      (step.lane==='content' && canWrite && mine) ||
      (step.lane==='marketing' && canDeliver)
    ))
    // An approved entry has passed its editorial deadline. Only the delivery
    // date can put it back at risk. Publication and work dates stay distinct.
    const target=!step.direct&&(step.lane==='marketing'||(calendar && card.approved))?publication:due
    const late=Boolean(!step.done && !excluded && target && target<today)
    const dueToday=Boolean(!step.done && !excluded && target===today)
    const rank=step.done?9:!actionable?(late||step.blocked?7:8):
      step.changesDue?0:late?1:card.priority==='urgent'?2:dueToday?3:step.blocked?4:step.review?5:6
    const nextAction=step.direct?'View manager updates':excluded || step.done || actionable ? step.nextAction :
      step.scheduled?'Await publication':step.owner==='Unassigned'?'Await assignment':'Waiting for '+step.owner
    const group=groupFor(mode,step,actionable,late,dueToday)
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

export function ownerKey(row) {
  if (row.card.next_owner) return row.card.next_owner
  if (row.dependency) return 'role:'+row.owner
  return (row.lane==='design'?row.card.designer:row.lane==='content'?row.card.assignee:null)||'role:'+row.owner
}

export function visibleQueue(rows,view,query='',filter='') {
  const term=query.trim().toLowerCase()
  const results=rows.filter(r=>{
    if (![r.card.title,r.project.project_name,r.owner,r.status,r.nextAction,r.group].some(t=>t?.toLowerCase().includes(term))) return false
    if (view==='Inventory') return r.inventory
    if (view==='Reconcile') return r.legacy
    if (r.inventory || r.legacy) return false
    if (view==='My Day' && ['attention','at-risk','blocked','late','changes','waiting'].includes(filter) && !(r.mine||r.actionable||r.unread||r.ready||r.lane==='marketing'&&r.project.lanes.includes('marketing')))return false
    if (filter==='waiting') return !r.done&&!r.actionable && (view!=='My Day'||r.mine||r.unread||r.ready||(r.lane==='marketing'&&r.project.lanes.includes('marketing')))
    if (filter==='at-risk') return r.late||r.blocked
    if (filter==='for-me') return r.actionable
    if (filter.startsWith('owner:')) return !r.done && ownerKey(r)===filter.slice(6)
    if (filter==='changes') return r.actionable&&r.changesDue&&!r.blocked
    if (filter==='mentioned') return r.mentions>0&&r.unread>0
    if (['assignment','late','blocked','implementation','client','failure','verification','ready'].includes(filter)) return !!r[filter]&&!r.done
    if (filter==='attention') return r.late||r.blocked||r.changesDue
    if (filter==='messages') return r.unread>0
    if (filter==='review') return r.review
    if (filter==='delivery') return r.ready || r.failure || r.verification || (r.calendar && r.card.deliveries?.length && !r.done)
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

// A linked design and its writing brief share a single row. Standalone designer
// tasks have status only here and never get a synthetic writing assignment.
export function managerDesignRows(project,rows){
  const tasks=project.design_queue||[]
  const relevant=rows.filter(r=>r.project.project_id===project.project_id&&!r.legacy&&!r.inventory&&!r.direct)
  const used=new Set()
  const items=tasks.map(t=>{
    const r=relevant.find(x=>x.card.design_task===t.id ||
      (t.source_id&&t.source_kind===x.kind&&t.source_id===x.sourceId))
    if(r)used.add(r.key)
    return {id:t.id,title:t.title,who:t.assignee||r?.card.designer_name||'Unassigned',
      state:r?.dependency?.title||r?.status||t.state?.replaceAll('_',' '),due:t.due||r?.target,
      key:r?.key,done:r?.done||['done','completed','cancelled','archived'].includes(t.state)}
  })
  for(const r of relevant){
    if(used.has(r.key)||!(r.card.design_task||r.card.designer||r.card.design_number||r.card.needs_design||r.kind==='page'))continue
    items.push({id:r.key,key:r.key,title:r.card.title,who:r.card.designer_name||
      (r.card.designer?'Designer':'Awaiting design handoff'),state:r.dependency?.title||r.status,due:r.target,done:r.done})
  }
  return items.sort((a,b)=>Number(!!a.done)-Number(!!b.done)||(a.due||'9999').localeCompare(b.due||'9999'))
}

// Group only common milestone prerequisites. Assignment-specific holds remain separate.
export function decisionGroups(projects,rows) {
  const groups=new Map()
  function collect(project,title,row) {
    const step=/^M([0-7])\b/.exec(title||'')?.[1]
    if(!step)return
    const key=project.project_id+'/'+step
    if(!groups.has(key))groups.set(key,{key,project,title,step,items:[]})
    if(row)groups.get(key).items.push(row)
  }
  for(const p of projects)collect(p,p.pipeline?.next||({discovery:'M0 · Complete discovery',plan:'M1 · Review execution plan'})[p.intake])
  for(const row of rows)if(!row.done&&!row.inventory&&!row.legacy)collect(row.project,row.dependency?.title,row)
  return [...groups.values()]
}

export function firstWeek(eligible,start) {
  const dated=eligible.filter(c=>c.date&&c.date>=start).sort((a,b)=>a.date.localeCompare(b.date))
  if(!dated.length)return []
  const sunday=new Date(dated[0].date+'T12:00:00Z')
  sunday.setUTCDate(sunday.getUTCDate()+(7-sunday.getUTCDay())%7)
  const end=sunday.toISOString().slice(0,10)
  return dated.filter(c=>c.date<=end).slice(0,50)
}

export function portableBrief(row,version,instructions) {
  const {card,due}=row
  const email=card.email_activity||card.channel==='email'
  return ['Prepare a draft for human review. Do not publish or send.',
    'Assignment: '+card.title,'Reference: '+row.sourceId,
    'Channel: '+(email?'email':card.channel||row.kind),
    due&&'Work due: '+due,card.calendar_date&&'Publication target: '+card.calendar_date,
    version,instructions.trim()||'Confirm the objective, audience, approved facts and call to action before drafting.',
    email?'Return: Subject, preview text, body, button label and destination for review.':'Return the finished draft to this assignment for review.',
  ].filter(Boolean).join('\n')
}
