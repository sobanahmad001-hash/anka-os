import {brandingServiceSlugs} from './manualBranding.js'

export function isFoundationCard(row) {
  if (!row || !/^(project_task|engagement_work_item):/.test(row.key || '')) return false
  if (row.brandKind) return row.brandKind === 'brand_statement'
  if (row.evidencePhase) return row.evidencePhase === 'branding.positioning'
  return (['Branding & Design', 'Content'].includes(row.group)
    || row.group === 'Project' && row.key.startsWith('project_task:'))
    && /^(brand foundation|brand statement)$/i.test(row.title?.trim() || '')
}

export function foundationDestinations(workspace) {
  return (workspace.services || []).filter(service =>
    ['planned', 'active'].includes(service.status) && brandingServiceSlugs.has(service.service_catalog?.slug)
  ).flatMap(service => (workspace.workstreams || [])
    .filter(stream => stream.department_id === service.service_catalog.department_id)
    .map(stream => ({service, stream})))
}

// The existing card writer serializes matching deliverable titles per project.
// Recover its actual Work ID after success, a lost response, or a concurrent create.
export async function startFoundationCard(client, {project, destination, serviceIds = [destination.service.id], existingId, requestId, positioning}) {
  const card = async () => {
    const {data, error} = await client.from('brand_deliverable_cards').select('deliverable_id,work_item_id,work_items!inner(description,deleted_at)')
      .eq('organization_id', project.organization_id).eq('project_id', project.id)
      .in('engagement_service_id', serviceIds).eq('brand_kind', 'brand_statement').is('work_items.deleted_at', null)
    if (error) throw error
    if (data.length > 1) throw Error('Several brand statements exist. Refresh Work and select the one to edit.')
    return data[0] || null
  }
  const prior = await card()
  if (prior) return {row:prior, savedPositioning:false}
  const deliverableId = existingId || requestId
  let failure
  try {
    const result = await client.functions.invoke('work-items', {body:{
      action:'save_brand_deliverable_card', organizationId:project.organization_id,
      projectId:project.id, serviceId:destination.service.id, deliverableId, expectedRevision:null,
      plan:{brandKind:'brand_statement', title:'Brand foundation', workstream:destination.stream.id,
        brief:positioning, next:'Complete and review the brand foundation worksheet.', stage:'brief'},
    }})
    failure = result.error || result.data?.error
  } catch (error) {
    failure = error
  }
  const saved = await card()
  if (saved) return {row:saved, savedPositioning:saved.work_items?.description === positioning}
  throw Error(failure?.message || 'Could not confirm the foundation card. Retry to check for the saved record.')
}
