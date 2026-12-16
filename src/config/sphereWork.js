// Old record types remain intact. These entry points are retired together.
export const legacyWorkEnabled = false
export const projectWorkPath = id => id
  ? '/sphere/workspace/projects/' + encodeURIComponent(id) + '?tab=work&workView=list'
  : '/sphere/portfolio'

export function projectWorkTab(tab) {
  return ['project-tasks', 'engagement-work', 'planning'].includes(tab) ? 'work' : tab
}

export function assignmentTab(tab) {
  return ['tasks', 'engagement-work'].includes(tab) ? 'assignments' : tab
}

// IDs are unique within each source only. Keep the source on every link and action.
export function assignmentRows(tasks = [], workItems = []) {
  return [
    ...tasks.map(item => ({kind: 'project_task', item})),
    ...workItems.map(item => ({kind: 'engagement_work_item', item})),
  ].sort((a,b) => (a.item.due_date || '9999').localeCompare(b.item.due_date || '9999'))
}

export function assignmentSource(workspace, key) {
  const [kind, id, extra] = key.split(':')
  if (!id || extra !== undefined || workspace.project.archived_at) return null
  const rows = kind === 'project_task' ? workspace.projectTasks
    : kind === 'engagement_work_item' ? workspace.engagementWorkItems : []
  const source = rows?.find(row => row.id === id && row.project_id === workspace.project.id
    && row.organization_id === workspace.project.organization_id && !row.archived_at && !row.deleted_at
    && (kind === 'project_task' || (row.engagement_id && row.engagement_id === workspace.engagement?.id)))
  return source && Number(source.row_version) > 0 ? {kind, source} : null
}

// Each schedule entry points back to the original queue or assignment.
// Dates are calendar days from the same organization-scoped snapshot as My Work.
export function scheduleRows(workspace, today) {
  const rows = [
    ...assignmentRows(workspace.tasks, workspace.workItems),
    ...(workspace.requests || []).map(item => ({kind:'handoffs', item})),
    ...(workspace.deliverables || []).map(item => {
      const version = (item.deliverable_versions || []).reduce((latest, row) =>
        !latest || Number(row.version_number) > Number(latest.version_number) ? row : latest, null)
      return {kind:'deliverables', item, version}
    }),
  ]
  const closed = new Set(['done','cancelled','completed','declined','withdrawn','archived','delivered_published'])
  return rows.filter(({item,version}) => !closed.has(item.status) && !closed.has(version?.review_status)).map(({kind,item,version}) => {
    const day = (kind === 'handoffs' ? item.required_by : item.due_date)?.slice(0,10) || ''
    const status = ['blocked','on_hold'].includes(item.status) ? item.status : version?.review_status || item.status
    const reason = ['blocked','changes_required','changes_requested','revision_requested','needs_revision','rejected','on_hold'].includes(status)
      ? status.replaceAll('_',' ') : day && day < today ? 'overdue' : ''
    return {kind, item, day, reason, status, version:version?.version_number}
  }).sort((a,b) => (a.day || '9999').localeCompare(b.day || '9999'))
}

export function workOwner(row) {
  if (row.key.startsWith('page:')) return 'inventory'
  return row.ownerId || row.owner || 'unassigned'
}

export function workshopTarget(projectId, key) {
  const [cardKind,cardId,...rest] = key.split(':')
  if (!projectId || rest.length || !cardId || !['project_task','engagement_work_item','page'].includes(cardKind)) return ''
  return '/sphere/workspace/projects/'+encodeURIComponent(projectId)+'?'+new URLSearchParams({tab:'project-chat',cardKind,cardId})
}
