// A brief can advance while its original Work card still has the default status.
// Never write a workflow label into the card or treat approval as publication.
const stages = new Map([
  ['Writing','writing'],
  ['In design','in_design'],
  ['Ready for review','ready_for_review'],
  ['Changes requested','changes_requested'],
  ['Reviewed','reviewed'],
])

export function calendarProgress(status, stage) {
  if (!['not_started','ready','in_progress'].includes(status)) return status
  return stages.get(stage) || status
}

export async function readBriefStages(client, projectId, signal) {
  try {
    let query = client.rpc('project_role_work',{p_project:projectId,p_action:'list'})
    if (signal) query = query.abortSignal(signal)
    const {data,error} = await query
    if (!error && Array.isArray(data) && !signal?.aborted) {
      return Object.fromEntries(data.filter(row => stages.has(row.status) &&
        ['project_task','engagement_work_item'].includes(row.kind)).map(row => [row.kind+':'+row.id,row.status]))
    }
  } catch (cause) {
    if (signal?.aborted) throw cause
  }
  return {}
}
