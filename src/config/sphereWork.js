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
