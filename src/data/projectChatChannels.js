export const PROJECT_CHAT_CHANNELS = Object.freeze([
  Object.freeze({id:'project',label:'Project'}),
  Object.freeze({id:'branding',label:'Branding & Design'}),
  Object.freeze({id:'website',label:'Website'}),
  Object.freeze({id:'marketing',label:'Marketing'}),
])

// Card identity is selection state, never part of a conversation identity.
export function projectChatChannelKey(organizationId,projectId,channel) {
  if(!organizationId||!projectId||!PROJECT_CHAT_CHANNELS.some(row=>row.id===channel))throw Error('Exact project chat scope required')
  return [organizationId,projectId,channel].join(':')
}

export function owningProjectChat(detail) {
  const record=detail?.record
  if(!record?.id||!record.project_id||record.organization_id!==detail?.project?.organization_id||record.project_id!==detail?.project?.id)throw Error('Card project scope mismatch')
  // Use canonical ownership, not title inference or user-provided prompt text.
  const department=record.department_id||detail.workstream?.department_id||detail.stage?.accountable_department_id
  return ({design:'branding',branding:'branding',development:'website',marketing:'marketing'})[department]||'project'
}

export function projectChatCardPath(detail) {
  if(!['project_task','engagement_work_item'].includes(detail?.kind))throw Error('Canonical Work card required')
  const channel=owningProjectChat(detail)
  const query=new URLSearchParams({tab:'project-chat',channel,cardKind:detail.kind,cardId:detail.record.id})
  return `/sphere/workspace/projects/${encodeURIComponent(detail.record.project_id)}?${query}`
}

export function selectedProjectChatCard(records,scope,selection) {
  if(!selection?.cardId&&!selection?.cardKind)return null
  const row=records.find(record=>record.id===selection.cardId&&record.kind===selection.cardKind)
  if(!row||row.organization_id!==scope.organizationId||row.project_id!==scope.projectId)throw Error('Selected card is unavailable in this project')
  return row
}
