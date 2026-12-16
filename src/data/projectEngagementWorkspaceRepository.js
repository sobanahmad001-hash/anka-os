import { supabase } from '../lib/supabase'

const PROJECT_FIELDS = 'id, organization_id, client_id, name, description, engagement_type, status, priority, health, owner_id, start_date, due_date, progress, portal_visible, scope_statement, exclusions, planning_timezone, archived_at'
const EMPTY = { data: [], error: null }

function assertProjectId(projectId) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new TypeError('A project id is required')
}

export async function fetchProjectEngagementSnapshot(projectId, organizationId, { signal } = {}) {
  if (typeof organizationId !== 'string' || !organizationId.trim()) throw new TypeError('organizationId is required')
  if (signal?.aborted) throw Object.assign(new Error('Workspace request aborted'), { name: 'AbortError' })

  function rows(result, name) {
    if (result.error) throw Object.assign(new Error(`Unable to load ${name}: ${result.error.message}`), {
      cause: result.error, status: result.status || result.error.status || result.error.statusCode,
    })
    const data = result.data || []
    const records = Array.isArray(data) ? data : [data]
    if (name !== 'profiles' && records.some(record => record.organization_id !== organizationId)) {
      throw Object.assign(new Error('Workspace record does not belong to the active organization.'), { status: 403, membershipMismatch: true })
    }
    return data
  }

  function row(result, name) {
    rows(result, name)
    return result.data && !Array.isArray(result.data) ? result.data : null
  }

assertProjectId(projectId)
  const project = row(await supabase.from('projects').select(PROJECT_FIELDS).eq('organization_id', organizationId).abortSignal(signal).eq('id', projectId).single(), 'project')
  if (!project) throw Object.assign(new Error('Project unavailable in the active organization.'), { status: 404 })
  const org = organizationId

  const [client, engagement, workstreams, tasks, milestones, deliverables, deliverableVersions, projectActivity, memberships, profiles, deliverableApprovals, pmConfirmations, lifecycleEvents] = await Promise.all([
    project.client_id ? supabase.from('clients').select('id, organization_id, name, company, industry, status, default_timezone').eq('organization_id', organizationId).abortSignal(signal).eq('id', project.client_id).eq('organization_id', org).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from('engagements').select('id, organization_id, project_id, brand_id, name, engagement_type, objective, status, lead_owner_id, start_date, target_date').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).maybeSingle(),
    supabase.from('workstreams').select('id, organization_id, project_id, department_id, name, status, owner_id').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).order('created_at'),
    supabase.from('tasks').select('id, organization_id, project_id, workstream_id, department_id, title, description, status, priority, assigned_to, acceptance_criteria, completion_evidence, due_date, created_at, row_version, archived_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).is('archived_at', null).order('due_date', { nullsFirst: false }).order('created_at').order('id'),
    supabase.from('milestones').select('id, organization_id, project_id, name, description, status, owner_id, target_date, position, archived_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).is('archived_at', null).order('position'),
    supabase.from('deliverables').select('id, organization_id, project_id, workstream_id, milestone_id, title, description, deliverable_type, status, owner_id, due_date, archived_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).is('archived_at', null).order('updated_at', { ascending: false }),
    supabase.from('deliverable_versions').select('id, organization_id, project_id, deliverable_id, version_number, title, change_summary, file_id, preview_metadata, client_approval_required, review_status, internal_reviewer_id, internal_reviewed_at, client_released_at, withdrawn_at, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).is('withdrawn_at', null).order('version_number', { ascending: false }),
    supabase.from('activity_events').select('id, organization_id, project_id, actor_id, action, target_type, target_id, metadata, occurred_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).eq('organization_id', org).order('occurred_at', { ascending: false }).limit(100),
    supabase.from('organization_memberships').select('organization_id, user_id').eq('organization_id', organizationId).abortSignal(signal).eq('organization_id', org).eq('member_kind', 'team').eq('status', 'active'),
    supabase.from('profiles').select('id, full_name').abortSignal(signal),
    supabase.from('approvals').select('id, organization_id, project_id, deliverable_id, deliverable_version_id, approval_type, decision, rationale, decided_by, decided_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).order('decided_at', { ascending: false }),
    supabase.from('deliverable_pm_confirmations').select('id, organization_id, project_id, deliverable_id, deliverable_version_id, confirmed_by, confirmed_state_version, confirmed_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).order('confirmed_at', { ascending: false }),
    supabase.from('deliverable_lifecycle_events').select('id, organization_id, project_id, deliverable_id, deliverable_version_id, event_type, actor_id, actor_kind, occurred_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).order('occurred_at', { ascending: false }),
  ])

  const extension = row(engagement, 'engagement extension')
  const engagementId = extension?.id
  const extensionQueries = engagementId ? [
    supabase.from('brands').select('id, organization_id, name, description, status').eq('organization_id', organizationId).abortSignal(signal).eq('id', extension.brand_id).eq('organization_id', org).maybeSingle(),
    supabase.from('engagement_services').select('id, organization_id, engagement_id, owner_id, target_date, status, service_catalog(id, name, department_id, slug, is_active)').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('activated_at'),
    supabase.from('engagement_stage_instances').select('id, organization_id, engagement_id, name, accountable_department_id, stage_kind, position, status').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('position'),
    supabase.from('engagement_stage_dependencies').select('organization_id, engagement_id, stage_instance_id, depends_on_stage_instance_id, dependency_kind, reason').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org),
    supabase.from('engagement_prerequisites').select('id, organization_id, engagement_id, prerequisite_key, description, status, satisfaction_method, target_stage_instance_id, prerequisite_stage_instance_id').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('recorded_at'),
    supabase.from('engagement_assets').select('id, organization_id, engagement_id, asset_kind, name, source_url, notes, supplied_by, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('created_at'),
    supabase.from('work_items').select('id, organization_id, project_id, engagement_id, department_id, work_item_type, parent_work_item_id, created_via, title, description, status, priority, assignee_id, start_date, due_date, position, row_version, recurring_occurrence_id, created_at, automation_flagged_at, linked_artifact_id, linked_artifact_version_id, linked_page_key, linked_page_path, linked_engagement_stage_instance_id, deleted_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('project_id', projectId).eq('organization_id', org).is('deleted_at', null).order('position').order('created_at').order('id'),
    supabase.from('artifacts').select('id, organization_id, project_id, engagement_id, engagement_stage_instance_id, artifact_type, title, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('project_id', projectId).eq('organization_id', org).order('created_at', { ascending: false }),
    supabase.from('artifact_approvals').select('id, organization_id, artifact_id, artifact_version_id, engagement_id, decision, notes, approved_by, approved_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('approved_at', { ascending: false }),
    supabase.from('engagement_events').select('id, organization_id, engagement_id, event_type, actor_id, payload, occurred_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).order('occurred_at', { ascending: false }).limit(100),
    supabase.from('engagement_pipeline_origins').select('engagement_id, organization_id, pipeline_template_id, pipeline_template_version_id, was_customized, customization_provenance, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('engagement_id', engagementId).eq('organization_id', org).maybeSingle(),
    supabase.from('project_pipeline_groups').select('id, organization_id, project_id, engagement_id, kind, name, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('project_id',projectId).eq('engagement_id',engagementId).order('created_at').order('id').limit(101),
  ] : Array.from({ length: 12 }, () => Promise.resolve(EMPTY))

  const [brand, services, stages, stageDependencies, prerequisites, engagementAssets, workItems, artifacts, artifactApprovals, engagementActivity, pipelineOriginResult, pipelineGroupsResult] = await Promise.all(extensionQueries)
  const taskIds = rows(tasks, 'Project Tasks').map(item => item.id)
  const workItemIds = rows(workItems, 'Engagement Work Items').map(item => item.id)
  const [taskDependencies, workItemDependencies] = await Promise.all([
    taskIds.length ? supabase.from('task_dependencies').select('id, organization_id, project_id, task_id, depends_on_task_id, dependency_type, note').eq('organization_id', organizationId).abortSignal(signal).eq('project_id', projectId).in('task_id', taskIds) : EMPTY,
    workItemIds.length ? supabase.from('work_item_dependencies').select('organization_id, work_item_id, depends_on_work_item_id, created_at').eq('organization_id', organizationId).abortSignal(signal).in('work_item_id', workItemIds) : EMPTY,
  ])
  const allWork = rows(workItems, 'Engagement Work Items')
  const foldedFoundation = await emptyFoundationDuplicate(allWork,
    rows(workItemDependencies, 'Engagement Work Item dependencies'), project, engagementId, signal)
  const pipelineOrigin = row(pipelineOriginResult, 'pipeline origin')
  const pipelineVersionResult = pipelineOrigin
    ? await supabase.from('pipeline_template_versions').select('id, organization_id, pipeline_template_id, version_number, name, description, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('id', pipelineOrigin.pipeline_template_version_id).eq('organization_id', org).maybeSingle()
    : EMPTY
  const pipelineVersion = row(pipelineVersionResult, 'pipeline template version')
  const pipelineTemplateResult = pipelineVersion
    ? await supabase.from('pipeline_templates').select('id, organization_id, slug, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('id', pipelineVersion.pipeline_template_id).eq('organization_id', org).maybeSingle()
    : EMPTY
  const artifactRows = rows(artifacts, 'artifacts')
  const artifactVersions = artifactRows.length
    ? await supabase.from('artifact_versions').select('id, organization_id, artifact_id, version_number, first_page_title:content->pages->0->>title, second_page_title:content->pages->1->>title, change_summary, data_classification, created_at').eq('organization_id', organizationId).abortSignal(signal).eq('organization_id', org).in('artifact_id', artifactRows.map((item) => item.id)).order('created_at', { ascending: false })
    : EMPTY
  return {
    project,
    client: row(client, 'client'),
    engagement: extension,
    brand: row(brand, 'brand'),
    workstreams: rows(workstreams, 'workstreams'), tasks: rows(tasks, 'Project Tasks'), milestones: rows(milestones, 'milestones'),
    deliverables: rows(deliverables, 'deliverables'), deliverableVersions: rows(deliverableVersions, 'deliverable versions'), projectActivity: rows(projectActivity, 'project activity'),
    deliverableApprovals: rows(deliverableApprovals, 'deliverable approvals'), pmConfirmations: rows(pmConfirmations, 'PM confirmations'), lifecycleEvents: rows(lifecycleEvents, 'deliverable lifecycle events'),
    memberships: rows(memberships, 'memberships'), profiles: rows(profiles, 'profiles'), services: rows(services, 'services'), stages: rows(stages, 'journey stages'),
    stageDependencies: rows(stageDependencies, 'stage dependencies'), prerequisites: rows(prerequisites, 'prerequisites'), engagementAssets: rows(engagementAssets, 'engagement assets'), workItems: allWork.filter(item=>item.id!==foldedFoundation), foldedFoundation,
    taskDependencies: rows(taskDependencies, 'Project Task dependencies'),
    workItemDependencies: rows(workItemDependencies, 'Engagement Work Item dependencies'),
    artifacts: artifactRows, artifactVersions: rows(artifactVersions, 'artifact versions'), artifactApprovals: rows(artifactApprovals, 'artifact approvals'), engagementActivity: rows(engagementActivity, 'engagement activity'),
    pipelineGroups: pipelineGroupsResult.error ? [] : rows(pipelineGroupsResult,'project pipeline groups'),
    pipelineGroupsState: !engagementId ? 'not_applicable' : pipelineGroupsResult.error ? 'unavailable' : (pipelineGroupsResult.data || []).length>100 ? 'limited' : 'available',
    pipelineOrigin,
    pipelineVersion,
    pipelineTemplate: row(pipelineTemplateResult, 'pipeline template'),
  }

}

// Fold a repeated manual start only while the first card has a saved asset and
// the later card is untouched. A failed read or ambiguous match keeps both.
async function emptyFoundationDuplicate(items, dependencies, project, engagementId, signal) {
  const matches=items.filter(w=>w.title==='Brand foundation'&&w.department_id==='design')
    .sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))
  if(matches.length!==2)return null
  const [first,second]=matches
  const gap=Date.parse(second.created_at)-Date.parse(first.created_at)
  if(!(gap>0&&gap<=5000)||first.description!==second.description||
    matches.some(w=>w.project_id!==project.id||w.engagement_id!==engagementId||w.created_via!=='manual'||
      w.assignee_id||w.due_date||w.start_date||w.parent_work_item_id||w.recurring_occurrence_id||
      w.linked_artifact_id||w.linked_artifact_version_id||w.linked_page_key||w.linked_page_path||
      w.linked_engagement_stage_instance_id||w.status!=='not_started'||Number(w.row_version)!==1)||
    items.some(w=>w.parent_work_item_id===second.id)||
    dependencies.some(d=>[d.work_item_id,d.depends_on_work_item_id].includes(second.id)))return null
  const scope={p_org:project.organization_id,p_project:project.id,p_card_kind:'engagement_work_item'}
  try {
    const [pin,other,files]=await Promise.all([
      supabase.rpc('work_primary_asset',{...scope,p_card_id:first.id}).abortSignal(signal),
      supabase.rpc('work_primary_asset',{...scope,p_card_id:second.id}).abortSignal(signal),
      supabase.rpc('list_work_card_assets',{...scope,p_card_id:second.id,p_search:'',p_offset:0}).abortSignal(signal),
    ])
    if(!pin.error&&pin.data?.id&&!other.error&&!other.data?.id&&!files.error&&files.data?.attached?.length===0)return second.id
  } catch (error) { if(signal?.aborted)throw error }
  return null
}
