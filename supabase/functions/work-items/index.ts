import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { namedKey } from '../_shared/googleOAuthTokens.ts'

type Json = Record<string, unknown>

const ACTIONS = new Set([
  'save', 'delete', 'add_dependency', 'remove_dependency',
  'acknowledge_automation_flag', 'generate_content_tasks', 'project_work_command', 'save_brand_deliverable_card', 'save_social_work_card', 'save_manual_seo_work', 'save_marketing_delivery_card', 'move',
  'update_project_task', 'transition_task', 'decide_project_task_change_proposal', 'set_timezone', 'schedule_marketing_calendar',
  'set_pipeline_evidence_phase', 'marketing_activity_batch', 'marketing_calendar_campaign',
])
const WORK_ITEM_TYPES = new Set(['task', 'bug', 'request'])
const PRIORITIES = new Set(['low', 'medium', 'high', 'urgent'])
const STATUSES = new Set(['not_started', 'in_progress', 'blocked', 'done'])
const CREATED_VIA = new Set(['manual', 'ai_chat_proposal', 'automation_rule', 'recurring_plan', 'quick_task_promotion', 'pipeline_plan'])
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function response(body: Json, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

function text(value: unknown, max = 20000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function optionalId(value: unknown) {
  return text(value, 80) || null
}

export function marketingActivityArgs(body: Json, organizationId: string, actorId: string) {
  const project=optionalId(body.projectId),engagement=optionalId(body.engagementId),request=optionalId(body.requestId)
  if(!project||!engagement||!request)throw new Error('Exact project, engagement and original request are required')
  if(body.action==='marketing_activity_batch'&&(!Array.isArray(body.rows)||body.rows.length<1||body.rows.length>100))throw new Error('Review between 1 and 100 activities')
  return {p_org:organizationId,p_project:project,p_engagement:engagement,p_request:request,p_actor:actorId,
    ...(body.action==='marketing_activity_batch'?{p_rows:body.rows}:{p_input:body.input})}
}

export function projectWorkCommandArgs(body: Json, organizationId: string, actorId: string) {
  const projectId = optionalId(body.projectId), engagementId = optionalId(body.engagementId)
  const serviceId = optionalId(body.activeServiceId), requestId = optionalId(body.requestId)
  if (!projectId || !engagementId || !serviceId || !requestId || body.expectedActorId !== actorId) return null
  return {p_organization_id: organizationId, p_project_id: projectId, p_engagement_id: engagementId,
    p_active_service_id: serviceId, p_request_id: requestId, p_command: body.command, p_actor_id: actorId}
}

export function pipelineEvidenceArgs(body: Json, organizationId: string, actorId: string) {
  const project = optionalId(body.projectId), engagement = optionalId(body.engagementId), item = optionalId(body.workItemId)
  if (!project || !engagement || !item || (body.phaseKey !== null && (typeof body.phaseKey !== 'string' || !body.phaseKey.trim()))) {
    throw new Error('Project, engagement, work card and an explicit evidence phase or null are required')
  }
  return {p_org:organizationId, p_actor:actorId, p_project:project, p_engagement:engagement, p_item:item,
    p_expected_version:expectedVersion(body.expectedRowVersion), p_phase_key:body.phaseKey}
}

export function projectTaskProposalDecisionArgs(body: Json, organizationId: string, actorId: string) {
  const projectId = optionalId(body.projectId)
  const proposalId = optionalId(body.proposalId)
  const decision = text(body.decision, 20)
  if (!projectId || !proposalId || !['approve', 'reject'].includes(decision)) return null
  return {
    p_organization_id: organizationId, p_project_id: projectId,
    p_proposal_id: proposalId, p_actor_id: actorId, p_decision: decision,
  }
}

export function marketingCalendarScheduleArgs(body: Json, organizationId: string, actorId: string) {
  const projectId = optionalId(body.projectId)
  const engagementId = optionalId(body.engagementId)
  const requestId = optionalId(body.requestId)
  const recordId = optionalId(body.recordId)
  const recordKind = text(body.recordKind, 40)
  const dueDate = optionalDate(body.dueDate)
  const startDate = body.startDate == null || body.startDate === '' ? null : optionalDate(body.startDate)
  if (!projectId || !engagementId || !requestId || !recordId || !dueDate
    || !['project_task', 'engagement_work_item'].includes(recordKind)
    || (body.startDate != null && body.startDate !== '' && !startDate)
    || (recordKind === 'project_task' && startDate)
    || (startDate && startDate > dueDate)) throw new Error('Complete date-only Marketing schedule required')
  return {
    p_organization_id: organizationId, p_project_id: projectId, p_engagement_id: engagementId,
    p_request_id: requestId, p_record_kind: recordKind, p_record_id: recordId,
    p_expected_row_version: expectedVersion(body.expectedRowVersion),
    p_start_date: startDate, p_due_date: dueDate, p_actor_id: actorId,
  }
}
export function selectedOrganizationId(input: Json) {
  const camelCase = optionalId(input.organizationId)
  const snakeCase = optionalId(input.organization_id)
  if (camelCase && snakeCase && camelCase !== snakeCase) throw new Error('Organization fields must match')
  return camelCase || snakeCase
}

type EngagementScopeQuery = {
  select: (columns: string) => EngagementScopeQuery
  eq: (column: string, value: string) => EngagementScopeQuery
  maybeSingle: () => Promise<{ data: { id: string, organization_id: string } | null, error: { message?: string, status?: number } | null }>
}
type EngagementScopeClient = { from: (table: string) => EngagementScopeQuery }

export async function requireGenerateContentScope(client: EngagementScopeClient, organizationId: string, engagementId: string) {
  const { data, error } = await client.from('engagements')
    .select('id, organization_id')
    .eq('id', engagementId)
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (error) throw Object.assign(new Error(error.message || 'Unable to verify engagement organization'), { status: error.status || 400 })
  if (!data || data.organization_id !== organizationId) {
    throw Object.assign(new Error('Engagement is unavailable in the active organization'), { status: 403 })
  }
  return data
}

function optionalDate(value: unknown) {
  const normalized = text(value, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null
}

function expectedVersion(value: unknown, required = true) {
  if (value == null && !required) return null
  const version = Number(value)
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('Expected row version is required')
  return version
}

export function staleWrite(error: unknown) {
  if (!error || typeof error !== 'object' || !('message' in error)) return null
  const message = String(error.message)
  const start = message.indexOf('{')
  const end = message.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    const parsed = JSON.parse(message.slice(start, end + 1)) as Json
    return parsed.code === 'stale_write' ? parsed : null
  } catch { return null }
}

export function normalizeWorkItemInput(input: Json) {
  const title = text(input.title, 240)
  const engagementId = optionalId(input.engagementId)
  const workItemType = text(input.workItemType, 20) || 'task'
  const priority = text(input.priority, 20) || 'medium'
  const status = text(input.status, 20) || 'not_started'
  if (!engagementId) throw new Error('Engagement is required')
  if (!title) throw new Error('Title is required')
  if (!WORK_ITEM_TYPES.has(workItemType)) throw new Error('Unsupported work item type')
  if (!PRIORITIES.has(priority)) throw new Error('Unsupported priority')
  if (!STATUSES.has(status)) throw new Error('Unsupported work item status')
  const startDate = optionalDate(input.startDate)
  const dueDate = optionalDate(input.dueDate)
  const createdVia = text(input.created_via, 20) || 'manual'
  if (startDate && dueDate && dueDate < startDate) throw new Error('Due date cannot be before start date')
  if (!CREATED_VIA.has(createdVia)) throw new Error('Unsupported created_via value')
  return {
    p_organization_id: optionalId(input.organizationId),
    p_work_item_id: optionalId(input.workItemId),
    p_engagement_id: engagementId,
    p_title: title,
    p_description: text(input.description),
    p_work_item_type: workItemType,
    p_priority: priority,
    p_status: status,
    p_assignee_id: optionalId(input.assigneeId),
    p_department_id: optionalId(input.departmentId),
    p_linked_artifact_id: optionalId(input.linkedArtifactId),
    p_linked_artifact_version_id: optionalId(input.linkedArtifactVersionId),
    p_linked_engagement_stage_instance_id: optionalId(input.linkedEngagementStageInstanceId),
    p_start_date: startDate,
    p_due_date: dueDate,
    p_position: Math.max(0, Number.isInteger(input.position) ? Number(input.position) : 0),
    p_parent_work_item_id: optionalId(input.parentWorkItemId),
    p_expected_row_version: expectedVersion(input.expectedRowVersion, Boolean(optionalId(input.workItemId))),
    p_created_via: createdVia,
  }
}

async function requireContext(request: Request) {
  const authorization = request.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) {
    throw Object.assign(new Error('Authentication required'), { status: 401 })
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const publishableKey = namedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  const secretKey = namedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !publishableKey || !secretKey) throw new Error('Function environment is incomplete')
  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: authorization } },
  })
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error } = await userClient.auth.getUser()
  if (error || !user) throw Object.assign(new Error('Authentication required'), { status: 401 })
  return { admin, user, userClient }
}

export async function handleRequest(request: Request) {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return response({ error: 'Method not allowed' }, 405)
  try {
    const body = await request.json() as Json
    const action = text(body.action, 40)
    if (!ACTIONS.has(action)) return response({ error: 'Unsupported action' }, 400)
    const { admin, user, userClient } = await requireContext(request)
    const organizationId = selectedOrganizationId(body)
    if (!organizationId) return response({ error: 'Active organization is required' }, 400)
    if (action === 'marketing_activity_batch' || action === 'marketing_calendar_campaign') {
      const args = marketingActivityArgs(body,organizationId,user.id)
      const {data,error}=await admin.rpc(action==='marketing_activity_batch'?'apply_marketing_activity_batch':'save_marketing_calendar_campaign',args)
      if(error)return response({error:error.message,code:error.code},error.code==='42501'?403:error.code==='40001'?409:400)
      return response({data})
    }
    if (action === 'set_pipeline_evidence_phase') {
      const {data,error} = await admin.rpc('set_work_item_pipeline_evidence_phase', pipelineEvidenceArgs(body, organizationId, user.id))
      if (error) return response({error:error.message}, error.code==='42501'?403:error.code==='40001'?409:400)
      return response({data})
    }
    if (action === 'save_social_work_card' || action === 'save_manual_seo_work' || action === 'save_marketing_delivery_card') {
      const {data,error} = await admin.rpc(action,{
        p_org:organizationId, p_actor:user.id, p_project:body.projectId, p_service:body.serviceId,
        p_card:body.cardId, p_revision:expectedVersion(body.expectedRevision,false), p_details:body.details,
      })
      if (error) return response({error:error.message},error.code==='42501'?403:error.code==='40001'?409:400)
      return response({data})
    }
    if (action === 'save_brand_deliverable_card') {
      const {data,error} = await admin.rpc('save_brand_deliverable_card',{
        p_organization:organizationId, p_actor:user.id, p_project:body.projectId, p_service:body.serviceId,
        p_deliverable:body.deliverableId, p_expected_revision:expectedVersion(body.expectedRevision,false), p_plan:body.plan,
      })
      if(error) return response({error: error.message}, error.code==='42501'?403:error.code==='40001'?409:400)
      return response({data})
    }
    if (action === 'project_work_command') {
      const args = projectWorkCommandArgs(body, organizationId, user.id)
      if (!args) return response({error: 'Exact project, engagement, service and original request required'}, 400)
      const {data, error} = await admin.rpc('apply_project_work_command', args)
      if (error) throw error
      return response({data})
    }
    if (action === 'schedule_marketing_calendar') {
      const args = marketingCalendarScheduleArgs(body, organizationId, user.id)
      const { data, error } = await admin.rpc('schedule_marketing_calendar_entry', args)
      if (error) throw error
      return response({ data })
    }
    if (action === 'update_project_task') {
      const taskId = optionalId(body.taskId)
      if (!taskId) return response({ error: 'Project Task is required' }, 400)
      const status = text(body.status, 40)
      if (!['backlog', 'ready', 'in_progress', 'blocked', 'ready_for_review', 'changes_required', 'done', 'cancelled'].includes(status)) return response({ error: 'Unsupported Project Task status' }, 400)
      const { data, error } = await admin.rpc('update_p5_project_task', {
        p_organization_id: organizationId, p_task_id: taskId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion), p_status: status,
        p_assigned_to: optionalId(body.assignedTo), p_due_date: optionalDate(body.dueDate),
        p_completion_evidence: text(body.completionEvidence), p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'transition_task') {
      const taskId = optionalId(body.taskId)
      if (!taskId) return response({ error: 'Project Task is required' }, 400)
      const status = text(body.status, 40)
      if (!['backlog', 'ready', 'in_progress', 'blocked', 'ready_for_review', 'changes_required', 'done', 'cancelled'].includes(status)) return response({ error: 'Unsupported Project Task status' }, 400)
      const { data, error } = await admin.rpc('transition_p5_project_task', {
        p_organization_id: organizationId, p_task_id: taskId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion), p_status: status,
        p_completion_evidence: text(body.completionEvidence), p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'decide_project_task_change_proposal') {
      const args = projectTaskProposalDecisionArgs(body, organizationId, user.id)
      if (!args) {
        return response({ error: 'Project, proposal, and human decision are required' }, 400)
      }
      const { data, error } = await admin.rpc('decide_project_task_change_proposal', args)
      if (error) throw error
      return response({ data })
    }
    if (action === 'move') {
      const workItemId = optionalId(body.workItemId)
      if (!workItemId) return response({ error: 'Work item is required' }, 400)
      const { data, error } = await admin.rpc('move_p5_work_item', {
        p_organization_id: organizationId, p_work_item_id: workItemId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion),
        p_target_status: text(body.targetStatus, 40), p_before_work_item_id: optionalId(body.beforeWorkItemId),
        p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'set_timezone') {
      const recordId = optionalId(body.recordId)
      if (!recordId) return response({ error: 'Timezone target is required' }, 400)
      const { data, error } = await admin.rpc('set_p5_planning_timezone', {
        p_organization_id: organizationId, p_record_kind: text(body.recordKind, 20),
        p_record_id: recordId, p_timezone: text(body.timezone, 120) || null, p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'generate_content_tasks') {
      const engagementId = optionalId(body.engagementId)
      if (!engagementId) return response({ error: 'Engagement is required' }, 400)
      await requireGenerateContentScope(userClient as unknown as EngagementScopeClient, organizationId, engagementId)
      const { data, error } = await admin.rpc('generate_content_page_work_items', {
        p_engagement_id: engagementId,
        p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'acknowledge_automation_flag') {
      const workItemId = optionalId(body.workItemId)
      if (!workItemId) return response({ error: 'Work item is required' }, 400)
      const { data, error } = await admin.rpc('acknowledge_p5_work_item_flag', {
        p_organization_id: organizationId,
        p_work_item_id: workItemId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion),
        p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'add_dependency' || action === 'remove_dependency') {
      const workItemId = optionalId(body.workItemId)
      const dependsOnWorkItemId = optionalId(body.dependsOnWorkItemId)
      if (!workItemId || !dependsOnWorkItemId) return response({ error: 'Both work items are required' }, 400)
      const { data, error } = await admin.rpc('mutate_p5_work_item_dependency', {
        p_organization_id: organizationId,
        p_action: action === 'add_dependency' ? 'add' : 'remove',
        p_work_item_id: workItemId,
        p_depends_on_work_item_id: dependsOnWorkItemId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion),
        p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    if (action === 'delete') {
      const workItemId = optionalId(body.workItemId)
      if (!workItemId) return response({ error: 'Work item is required' }, 400)
      const { data, error } = await admin.rpc('delete_p5_work_item', {
        p_organization_id: organizationId,
        p_work_item_id: workItemId,
        p_expected_row_version: expectedVersion(body.expectedRowVersion),
        p_actor_id: user.id,
      })
      if (error) throw error
      return response({ data })
    }
    const input = normalizeWorkItemInput(body)
    const { data, error } = await admin.rpc('save_p5_work_item', {
      ...input,
      p_actor_id: user.id,
    })
    if (error) throw error
    return response({ data })
  } catch (error) {
    console.error('Work Items failure', error)
    const stale = staleWrite(error)
    if (stale) return response({ error: stale }, 409)
    const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : 400
    return response(
      { error: error instanceof Error ? error.message : 'Unexpected Work Items error' },
      Number.isFinite(status) ? status : 400,
    )
  }
}

if (import.meta.main) Deno.serve(rejectOAuthClients(handleRequest))
