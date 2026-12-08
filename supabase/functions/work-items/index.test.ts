import { marketingActivityArgs, projectWorkCommandArgs, normalizeWorkItemInput, marketingCalendarScheduleArgs, projectTaskProposalDecisionArgs, requireGenerateContentScope, selectedOrganizationId, staleWrite, pipelineEvidenceArgs } from './index.ts'

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`)
}

function throws(run: () => unknown, pattern: RegExp) {
  try { run() } catch (error) {
    if (pattern.test(error instanceof Error ? error.message : String(error))) return
    throw error
  }
  throw new Error(`Expected error matching ${pattern}`)
}

Deno.test('evidence mapping requires an explicit decision and uses only the verified actor', () => {
  const body = {projectId:'p', engagementId:'e', workItemId:'i', expectedRowVersion:4, actorId:'other'}
  const args = pipelineEvidenceArgs({...body, phaseKey:'website.build'}, 'o', 'verified')
  equal(args.p_actor, 'verified')
  equal(args.p_expected_version, 4)
  equal(args.p_phase_key, 'website.build')
  equal(pipelineEvidenceArgs({...body, phaseKey:null}, 'o', 'verified').p_phase_key, null)
  throws(() => pipelineEvidenceArgs(body, 'o', 'verified'), /explicit evidence phase/)
  throws(() => pipelineEvidenceArgs({...body, phaseKey:null, expectedRowVersion:0}, 'o', 'verified'), /Expected row version/)
})

Deno.test('normalizes the fixed W1 work item fields', () => {
  const input = normalizeWorkItemInput({
    engagementId: 'engagement-1',
    title: '  Prepare launch QA  ',
    workItemType: 'task',
    priority: 'high',
    status: 'in_progress',
    parentWorkItemId: 'parent-1',
    assigneeId: '',
    startDate: '2026-08-29',
    dueDate: '2026-08-30',
    position: -4,
  })
  equal(input.p_title, 'Prepare launch QA')
  equal(input.p_assignee_id, null)
  equal(input.p_position, 0)
  equal(input.p_parent_work_item_id, 'parent-1')
  equal(input.p_expected_row_version, null)
})

Deno.test('requires a positive expected row version for existing work items', () => {
  equal(normalizeWorkItemInput({ organizationId: 'org', engagementId: 'e', workItemId: 'w', title: 'Task', expectedRowVersion: 7 }).p_expected_row_version, 7)
  throws(() => normalizeWorkItemInput({ organizationId: 'org', engagementId: 'e', workItemId: 'w', title: 'Task' }), /Expected row version/)
})

Deno.test('rejects unsupported vocabulary and impossible date ranges', () => {
  throws(() => normalizeWorkItemInput({ engagementId: 'e', title: 'Task', status: 'review' }), /Unsupported work item status/)
  throws(() => normalizeWorkItemInput({ engagementId: 'e', title: 'Task', startDate: '2026-09-02', dueDate: '2026-09-01' }), /Due date/)
})

Deno.test('supports work item created_via provenance normalization and validation', () => {
  const inputWithDefault = normalizeWorkItemInput({
    engagementId: 'e',
    title: 'Task default',
  })
  const inputWithAi = normalizeWorkItemInput({
    engagementId: 'e',
    title: 'Task from AI',
    created_via: 'ai_chat_proposal',
  })
  const invalidInput = () => normalizeWorkItemInput({
    engagementId: 'e',
    title: 'Bad',
    created_via: 'not_real',
  })
  equal(inputWithDefault.p_created_via, 'manual')
  equal(inputWithAi.p_created_via, 'ai_chat_proposal')
  equal(normalizeWorkItemInput({ engagementId: 'e', title: 'Recurring', created_via: 'recurring_plan' }).p_created_via, 'recurring_plan')
  equal(normalizeWorkItemInput({ engagementId: 'e', title: 'Promoted', created_via: 'quick_task_promotion' }).p_created_via, 'quick_task_promotion')
  throws(invalidInput, /Unsupported created_via/)
})

Deno.test('maps only exact database stale-write payloads', () => {
  const payload = staleWrite({ message: 'ERROR: {\"code\":\"stale_write\",\"recordKind\":\"project_task\",\"recordId\":\"task-1\",\"expectedRowVersion\":2,\"currentRowVersion\":3}' })
  equal(payload?.code, 'stale_write')
  equal(payload?.recordKind, 'project_task')
  equal(payload?.expectedRowVersion, 2)
  equal(staleWrite({ message: 'ordinary failure' }), null)
})

Deno.test('accepts Content Studio snake-case organization compatibility and rejects ambiguity', () => {
  equal(selectedOrganizationId({ organization_id: 'org-a' }), 'org-a')
  equal(selectedOrganizationId({ organizationId: 'org-a' }), 'org-a')
  equal(selectedOrganizationId({ organizationId: 'org-a', organization_id: 'org-a' }), 'org-a')
  throws(() => selectedOrganizationId({ organizationId: 'org-a', organization_id: 'org-b' }), /must match/)
})

Deno.test('content generation scopes the engagement to the selected organization', async () => {
  const filters: Array<[string, string]> = []
  const client = { from(table: string) {
    equal(table, 'engagements')
    const query = {
      select() { return query },
      eq(column: string, value: string) { filters.push([column, value]); return query },
      maybeSingle: async () => ({ data: { id: 'engagement-a', organization_id: 'org-a' }, error: null }),
    }
    return query
  } }
  await requireGenerateContentScope(client, 'org-a', 'engagement-a')
  equal(JSON.stringify(filters), JSON.stringify([['id', 'engagement-a'], ['organization_id', 'org-a']]))
})

Deno.test('content generation rejects an engagement outside the selected organization', async () => {
  const client = { from() {
    const query = { select() { return query }, eq() { return query }, maybeSingle: async () => ({ data: null, error: null }) }
    return query
  } }
  let rejected = false
  try { await requireGenerateContentScope(client, 'org-b', 'engagement-a') } catch (error) {
    rejected = true
    equal((error as { status?: number }).status, 403)
  }
  equal(rejected, true)
})

Deno.test('proposal decision binds the selected organization and authenticated actor', () => {
  const result = projectTaskProposalDecisionArgs({ projectId: 'project-a', proposalId: 'proposal-a', decision: 'approve' }, 'org-a', 'actor-a')
  equal(result?.p_organization_id, 'org-a')
  equal(result?.p_project_id, 'project-a')
  equal(result?.p_proposal_id, 'proposal-a')
  equal(result?.p_actor_id, 'actor-a')
  equal(result?.p_decision, 'approve')
  equal(projectTaskProposalDecisionArgs({ projectId: 'project-a', proposalId: 'proposal-a', decision: 'publish' }, 'org-a', 'actor-a'), null)
  equal(projectTaskProposalDecisionArgs({ projectId: '', proposalId: 'proposal-a', decision: 'reject' }, 'org-a', 'actor-a'), null)
})

Deno.test('Marketing calendar schedule pins a verified actor and date-only typed inputs', () => {
  const args = marketingCalendarScheduleArgs({
    projectId: 'project-a', engagementId: 'engagement-a', requestId: 'request-a',
    recordKind: 'engagement_work_item', recordId: 'work-a', expectedRowVersion: 7,
    startDate: '2026-09-21', dueDate: '2026-09-22',
    actorId: 'spoofed',
  }, 'org-a', 'verified-actor')
  equal(args.p_organization_id, 'org-a')
  equal(args.p_actor_id, 'verified-actor')
  equal(args.p_expected_row_version, 7)
  equal(args.p_start_date, '2026-09-21')
  equal(args.p_due_date, '2026-09-22')
  throws(() => marketingCalendarScheduleArgs({ projectId: 'p', engagementId: 'e', requestId: 'r',
    recordKind: 'project_task', recordId: 't', expectedRowVersion: 2,
    startDate: '2026-09-21', dueDate: '2026-09-22' }, 'org', 'actor'), /date-only/)
  throws(() => marketingCalendarScheduleArgs({ projectId: 'p', engagementId: 'e', requestId: 'r',
    recordKind: 'engagement_work_item', recordId: 'w', expectedRowVersion: 2,
    startDate: '2026-09-23', dueDate: '2026-09-22' }, 'org', 'actor'), /date-only/)
  throws(() => marketingCalendarScheduleArgs({ projectId: 'p', engagementId: 'e', requestId: 'r',
    recordKind: 'engagement_work_item', recordId: 'w', dueDate: '2026-09-22' }, 'org', 'actor'), /Expected row version/)
})

Deno.test('project work command binds authenticated actor and selected organization, ignoring body identity', () => {
 const args=projectWorkCommandArgs({projectId:'p',engagementId:'e',activeServiceId:'s',requestId:'r',actorId:'spoof',expectedActorId:'real-actor',organizationId:'spoof',command:{action:'create',title:'Reviewed',description:''}},'selected-org','real-actor')!
 equal(args.p_actor_id,'real-actor');equal(args.p_organization_id,'selected-org');equal(args.p_request_id,'r')
})
Deno.test('project work command requires the exact selected service and original request', () => {
 equal(projectWorkCommandArgs({projectId:'p',engagementId:'e',requestId:'r'},'org','actor'),null)
 equal(projectWorkCommandArgs({projectId:'p',engagementId:'e',activeServiceId:'s'},'org','actor'),null)
})

Deno.test('project work command rejects a changed signed-in actor before dispatch', () => {
 equal(projectWorkCommandArgs({projectId:'p',engagementId:'e',activeServiceId:'s',requestId:'r',expectedActorId:'old'},'org','new'),null)
})

Deno.test('calendar batches pin the verified actor and bounded exact scope',()=>{
 const args=marketingActivityArgs({action:'marketing_activity_batch',projectId:'p',engagementId:'e',requestId:'r',actorId:'spoofed',rows:[{title:'A'}]},'org','verified');
 equal(args.p_actor,'verified');equal(args.p_org,'org');equal(args.p_project,'p');equal(args.p_request,'r');
 throws(()=>marketingActivityArgs({action:'marketing_activity_batch',projectId:'p',engagementId:'e',requestId:'r',rows:[]},'org','verified'),/1 and 100/);
 throws(()=>marketingActivityArgs({action:'marketing_activity_batch',rows:[{}]},'org','verified'),/Exact project/);
});
