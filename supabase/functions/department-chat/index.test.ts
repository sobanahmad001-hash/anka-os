import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1.0.14'
import {
  CHAT_MARKETING_ARTIFACT_TYPE_SET,
  freshChatPriceAvailable,
  attachmentContentDisposition,
  sha256AttachmentBytes,
  ENABLED_DEPARTMENTS,
  confirmProposal,
  departmentChatExecutionMetadata,
  departmentChatExternalEndpoint,
  freezeDepartmentChatContext,
  hasDepartmentChatAuthority,
  handleRequest,
  isDepartmentChatArtifactType,
  marketingArtifactResponseFormat,
  outputText,
  proposeArtifact,
  resolveContentProposalLanguage,
  proposeWorkItem,
  rejectProposal,
  requireDepartmentEngagement,
  resolveSingleOpenAiModel,
  resolveApprovedWorkshopModel,
  selectApprovedModelConfiguration,
  selectSingleOpenAiModel,
  safeAttemptReason,
  validateUnsentDepartmentChatDraft,
  selectedDepartmentChatSourceIds,
  boundedDepartmentChatContext,
  approvedSourceVersions,
} from './index.ts'

import { contextChatAction } from './contextChatActions.ts'

Deno.test('owner-private conversation list pages by stable activity order within exact owner and organization', async () => {
  const calls: Array<[string, unknown, unknown?]> = []
  const organizationId = 'a0000000-0000-4000-8000-000000000001'
  const actorId = 'b0000000-0000-4000-8000-000000000001'
  const query: any = {
    select() { return query },
    eq(key: string, value: unknown) { calls.push(['eq', key, value]); return query },
    is(key: string, value: unknown) { calls.push(['is', key, value]); return query },
    order(key: string, options: { ascending: boolean }) { calls.push(['order', key, options.ascending]); return query },
    range(from: number, through: number) {
      calls.push(['range', from, through])
      return Promise.resolve({ data: Array.from({ length: 51 }, (_, i) => ({ id: String(i) })), error: null })
    },
  }
  const admin = { from(table: string) { calls.push(['from', table]); return query } }
  const rows = await contextChatAction('list_context_conversations', admin as any,
    { context_kind: 'organization', offset: 50 }, actorId, organizationId, { role: 'contributor' })
  assertEquals((rows as Array<unknown>).length, 51)
  assertEquals(calls.some(call => call[0] === 'range' && call[1] === 50 && call[2] === 100), true)
  assertEquals(calls.some(call => call[0] === 'eq' && call[1] === 'organization_id' && call[2] === organizationId), true)
  assertEquals(calls.some(call => call[0] === 'eq' && call[1] === 'owner_id' && call[2] === actorId), true)
  assertEquals(calls.filter(call => call[0] === 'order').map(call => call[1]),
    ['last_activity_at', 'id'])
})

Deno.test('P9B requires distinct exact version identities and rejects implicit or truncated source input', () => {
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
  assertEquals(selectedDepartmentChatSourceIds(undefined), [])
  assertEquals(selectedDepartmentChatSourceIds(ids), ids)
  assertThrows(() => selectedDepartmentChatSourceIds([...ids, ids[0]]))
  assertThrows(() => selectedDepartmentChatSourceIds(['not-a-version']))
  assertThrows(() => selectedDepartmentChatSourceIds(Array(6).fill(ids[0])))
  assertThrows(() => selectedDepartmentChatSourceIds('all-approved'))
  const payload = { content: 'x'.repeat(70001) }
  assertThrows(() => boundedDepartmentChatContext(payload))
  assertEquals(boundedDepartmentChatContext({ content: 'exact' }), '{"content":"exact"}')
})

Deno.test('P9B source catalog omits content and exact selection rechecks every approved identity', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const missing = '22222222-2222-4222-8222-222222222222'
  const calls: Array<{ select?: string, count?: string, filters: Array<[string, unknown]>, limit?: number }> = []
  let catalogCount = 1
  const reader = {
    from(table: string) {
      assertEquals(table, 'artifact_approvals')
      const call: { select?: string, count?: string, filters: Array<[string, unknown]>, limit?: number } = { filters: [] }
      calls.push(call)
      const query: any = {
        select(value: string, options?: { count?: string }) { call.select = value; call.count = options?.count; return query },
        eq(key: string, value: unknown) { call.filters.push([key, value]); return query },
        in(key: string, value: unknown) { call.filters.push([key, value]); return query },
        neq(key: string, value: unknown) { call.filters.push([key, value]); return query },
        order() { return query },
        limit(value: number) { call.limit = value; return query },
        then(resolve: any) {
          return Promise.resolve({ data: [{
            artifact_id: 'artifact', artifact_version_id: id, approved_at: '2026-09-01T00:00:00Z',
            artifacts: { artifact_type: 'vision', title: 'Brand vision' },
            artifact_versions: { id, version_number: 2, content: { body: 'Exact' } },
          }], error: null, count: call.count ? catalogCount : null }).then(resolve)
        },
      }
      return query
    },
  }
  const catalog = await approvedSourceVersions(reader as any, 'engagement', 'content', 'organization')
  assertEquals(catalog.length, 1)
  assertEquals(calls[0].select?.includes('content'), false)
  assertEquals(calls[0].limit, 501)
  assertEquals(calls[0].count, 'exact')
  assertEquals(calls[0].filters.some(([key, value]) => key === 'engagement_id' && value === 'engagement'), true)
  assertEquals(calls[0].filters.some(([key, value]) => key === 'artifact_versions.ai_use_allowed' && value === true), true)
  const selected = await approvedSourceVersions(reader as any, 'engagement', 'content', 'organization', [id])
  assertEquals(selected[0].content, { body: 'Exact' })
  assertEquals(calls[1].select?.includes('content'), true)
  await assertRejects(() => approvedSourceVersions(reader as any, 'engagement', 'content', 'organization', [id, missing]))
  catalogCount = 2
  await assertRejects(() => approvedSourceVersions(reader as any, 'engagement', 'content', 'organization'))
})

Deno.test('P9A preserves exact unsent text but never persists consent, model, or file selections', () => {
  const draft = validateUnsentDepartmentChatDraft({
    prompt: '  Write this exactly  ', proposal_mode: 'answer',
    attachment_ids: ['untrusted-file'], model_configuration_id: 'stale-model', safe: true,
  }, 'content')
  assertEquals(draft.p_prompt, '  Write this exactly  ')
  assertEquals(draft.p_proposal_mode, 'answer')
  assertEquals(Object.hasOwn(draft, 'attachment_ids'), false)
  assertEquals(Object.hasOwn(draft, 'model_configuration_id'), false)
  assertEquals(Object.hasOwn(draft, 'safe'), false)
})

Deno.test('P9A rejects blank, oversized, and unsupported draft intent without truncation', () => {
  assertThrows(() => validateUnsentDepartmentChatDraft({ prompt: '  ', proposal_mode: 'answer' }, 'content'))
  assertThrows(() => validateUnsentDepartmentChatDraft({ prompt: 'x'.repeat(8001), proposal_mode: 'answer' }, 'content'))
  assertThrows(() => validateUnsentDepartmentChatDraft({ prompt: 'text', proposal_mode: 'script' }, 'content'))
  assertThrows(() => validateUnsentDepartmentChatDraft({ prompt: 'text', proposal_mode: 'artifact', artifact_type: 'development_code' }, 'content'))
  assertThrows(() => validateUnsentDepartmentChatDraft({ prompt: 'text', proposal_mode: 'work_item', work_item_type: 'impossible', priority: 'medium' }, 'design'))
})
Deno.test('CHAT-3 download disposition is ASCII-safe and preserves UTF-8 without header injection', () => {
  assertEquals(
    attachmentContentDisposition('quote" slash\\ line\r\n résumé.txt'),
    'attachment; filename="quote_ slash_ line__ r_sum_.txt"; filename*=UTF-8\'\'quote%22%20slash%5C%20line%0D%0A%20r%C3%A9sum%C3%A9.txt',
  )
  assertEquals(attachmentContentDisposition(''), 'attachment; filename="attachment"; filename*=UTF-8\'\'')
})

Deno.test('CHAT-3 attachment hashing copies into an ArrayBuffer-backed WebCrypto input', async () => {
  assertEquals(
    await sha256AttachmentBytes(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})

Deno.test('B02 Content proposal language follows explicit, approved-brand, organization, then require-selection precedence', () => {
  const context = [{ artifact_type: 'vision', content: { language: 'Arabic' } }]
  assertEquals(resolveContentProposalLanguage({ language: 'Urdu' }, context, { default_language: 'French' }, 'discovery'), 'Urdu')
  assertEquals(resolveContentProposalLanguage({}, context, { default_language: 'French' }, 'audience'), 'Arabic')
  assertEquals(resolveContentProposalLanguage({}, [], { default_language: 'French' }, 'vision'), 'French')
  assertEquals(resolveContentProposalLanguage({}, [], {}, 'content'), null)
  assertThrows(() => resolveContentProposalLanguage({}, [], {}, 'discovery'), Error, 'Select a language')
})
import { contentArtifactResponseFormat } from '../_shared/contentArtifacts.ts'
import { departmentChatProfile } from '../_shared/departmentChatProfiles.ts'
import { createDurableDepartmentChatAnswerStream } from '../_shared/departmentChatResponseStream.ts'
import { developmentChatArtifactResponseFormat } from '../_shared/developmentChatArtifacts.ts'
import {
  CHAT_DESIGN_ARTIFACT_TYPE_SET,
  designArtifactResponseFormat,
  validateDesignSystemArtifact,
} from '../_shared/designSystemArtifacts.ts'

const ORGANIZATION_ID = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'

// Executes the real request, authorization, context, connector and RPC boundaries.
// The query double honors predicates; RPC results are synthetic, not SQL execution.
function selectedOrganizationFixture(options: {projectMessageProjection?: boolean} = {}) {
  const readinessEnv = new Map<string, string>()
  const rows: Record<string, any[]> = {}
  const queries: Array<{ table: string, filters: Array<[string, unknown]> }> = []
  const rpcCalls: Array<{ name: string, args: any }> = []
  let providerCalls = 0
  const providerRequests: RequestInit[] = []
  const backgroundTasks: Promise<void>[] = []
  let beginReplay = false
  let beginError: any = null
  let providerFailure = ''
  let modelDispatchError: any = null
  const events: string[] = []
  for (const org of ['A', 'B', 'C']) {
    const add = (table: string, value: any) => (rows[table] ||= []).push({ organization_id: org, ...value })
    add('organizations', { id: org, status: 'active', settings: { ai_monthly_budget_microusd: 100 } })
    if (org !== 'C') add('organization_memberships', { user_id: 'actor', status: 'active', member_kind: 'team', role: 'contributor', department_id: 'development' })
    add('engagements', { id: 'engagement-' + org, client_id: 'agency-' + org, project_id: 'project-' + org, brand_id: 'brand-' + org, status: 'active' })
    add('agency_clients', { id: 'agency-' + org, canonical_client_id: 'client-' + org })
    add('clients', { id: 'client-' + org })
    add('projects', { id: 'project-' + org, client_id: 'client-' + org, archived_at: null })
    add('brands', { id: 'brand-' + org, client_id: 'agency-' + org })
    add('engagement_services', { id: 'service-' + org, engagement_id: 'engagement-' + org, status: 'active', service_catalog: { department_id: 'development' } })
    add('engagement_stage_instances', { id: 'stage-' + org, engagement_id: 'engagement-' + org, accountable_department_id: 'development' })
    add('integration_connections', { id: 'connector-' + org, status: 'verified', provider: 'openai', archived_at: null,
      secret_name: 'SYNTHETIC', public_config: { model_id: 'offline' },
      integration_connection_departments: { department_id: 'development' },
      integration_connection_engagements: { engagement_id: 'engagement-' + org, department_id: 'development' } })
    for (const departmentId of ['content', 'design', 'marketing']) {
      add('department_chat_model_configurations', {
        id: `model-configuration-${org}-${departmentId}`,
        connector_connection_id: 'connector-' + org, department_id: departmentId,
        model_id: 'offline', display_name: 'Offline fixture', is_default: true,
        revoked_at: null, verified_at: '2026-09-11T00:00:00Z',
      })
    }
    add('department_chat_proposals', { ...pendingProposal, id: 'proposal-' + org, organization_id: org,
      engagement_id: 'engagement-' + org, project_id: 'project-' + org, proposer_id: 'actor', connector_connection_id: 'connector-' + org })
    add('department_chat_conversations', {
      id: 'conversation-' + org, project_id: 'project-' + org, engagement_id: 'engagement-' + org,
      department_id: 'development', owner_id: 'actor', title: 'Private thread', state: 'active',
      last_activity_at: '2026-09-10T00:00:00Z',
    })
  }
  const admin: any = {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      let selectedColumns: string[] | null = null
      const entry = { table, filters }; queries.push(entry)
      const path = (row: any, key: string) => key.split('.').reduce((value, field) => value?.[field], row)
      const result = (single = false) => {
        const matching = (rows[table] || []).filter(row => filters.every(([key, value]) => path(row, key) === value))
        const projected = options.projectMessageProjection && table==='department_chat_messages' && selectedColumns
          ? matching.map(row=>Object.fromEntries(selectedColumns!.filter(key=>key in row).map(key=>[key,row[key]]))) : matching
        return { data: single ? projected[0] || null : projected, error: null, count: matching.length }
      }
      const query: any = {
        select: (columns: string) => { selectedColumns=columns.split(',').map(key=>key.trim()); if (table === 'profiles' && columns.split(',').map(x => x.trim()).includes('email')) throw new Error('column profiles.email does not exist'); return query },
        eq: (key: string, value: unknown) => { filters.push([key, value]); return query },
        is: (key: string, value: unknown) => { filters.push([key, value]); return query },
        // No dated/approved rows are present in this fixture.
        gte: () => query, in: () => query, neq: () => query, order: () => query, limit: () => query,
        single: async () => result(true), maybeSingle: async () => result(true),
        then: (resolve: any) => Promise.resolve(result()).then(resolve),
      }
      return query
    },
    async rpc(name: string, args: any) {
      rpcCalls.push({ name, args })
      events.push('rpc:' + name)
      if (name === 'assert_context_chat_organization_model') {
        const model = (rows.context_chat_organization_models || []).find(row =>
          row.id === args.p_configuration_id && row.organization_id === args.p_organization_id
          && row.revoked_at === null)
        const connection = (rows.integration_connections || []).find(row =>
          row.id === model?.connector_connection_id && row.organization_id === args.p_organization_id
          && row.status === 'verified' && row.archived_at === null)
        const mappingExists = ['integration_connection_engagements', 'integration_connection_departments']
          .some(table => (rows[table] || []).some(row =>
            row.connection_id === connection?.id && row.organization_id === args.p_organization_id))
        const verifiedModels = connection?.public_config?.verified_model_ids
        const listed = connection?.public_config?.model_id === model?.model_id
          || (Array.isArray(verifiedModels) && verifiedModels.includes(model?.model_id))
        return model && connection && !mappingExists && listed
          ? { data: null, error: null }
          : { data: null, error: { code: '23514', message: 'Selected model is unavailable' } }
      }
      if (name === 'get_workshop_execution_readiness') return { data: rows.activation_readiness?.[0] || null, error: null }
      if (name === 'get_ai_spend_guard_readiness') return { data: rows.spend_readiness?.[0] || { spend_guard_mode: null, spend_tracking_configured: false, local_monthly_cap_configured: false, external_provider_limit_verified: false, spend_readiness_status: 'spend_tracking_unconfigured', reconciliation_sources: [] }, error: null }
      if (name === 'read_project_chat_spend_policy') return {data:rows.project_chat_spend_policy?.[0] || {mode:'guarded'},error:null}
      if (name === 'read_project_chat_allowance' || name === 'read_new_project_chat_allowance') return { data: rows.project_chat_allowance?.[0] || {status:'inactive'}, error:null }
      if (name === 'assert_department_chat_model_dispatch' && modelDispatchError) {
        return { data: null, error: modelDispatchError }
      }
      if (['begin_department_chat_turn_with_attachments','start_engagement_chat_turn'].includes(name) && beginError) return { data: null, error: beginError }
      if (name === 'reserve_workshop_chat_budget') return { data: { status: 'reserved', reservation_id: 'reservation-B' }, error: null }
      if (name === 'claim_workshop_chat_dispatch') return { data: {
        status: 'claimed', must_not_submit: false, claim_id: 'claim-B',
        provider: 'openai', connector_connection_id: 'connector-B',
        model_configuration_id: 'model-configuration-B-content', model_id: 'offline',
      }, error: null }
      if (name === 'complete_workshop_chat_answer_with_budget') return { data: {
        conversation_id: args.p_conversation_id, user_message_id: args.p_message_id,
        assistant_message_id: 'assistant-B', ai_run_id: 'run-answer-B',
        model_configuration_id: args.p_model_configuration_id, replayed: false,
      }, error: null }
      if (name === 'mark_workshop_chat_outcome_unknown') return { data: {
        message_id: args.p_message_id, status: 'unknown', must_not_submit: true,
      }, error: null }
      if (name === 'can_access_department_chat_conversation') {
        const conversation = (rows.department_chat_conversations || []).find(row =>
          row.id === args.p_conversation_id && row.organization_id === args.p_organization_id
          && row.project_id === args.p_project_id && row.engagement_id === args.p_engagement_id
          && row.department_id === args.p_department_id)
        const organization = (rows.organizations || []).find(row =>
          row.id === args.p_organization_id && row.status === 'active')
        const membership = (rows.organization_memberships || []).find(row =>
          row.organization_id === args.p_organization_id && row.user_id === args.p_actor_id
          && row.member_kind === 'team' && row.status === 'active'
          && (row.department_id === args.p_department_id
            || ['system_owner', 'operations_admin', 'executive'].includes(row.role)))
        const engagement = (rows.engagements || []).find(row =>
          row.id === args.p_engagement_id && row.organization_id === args.p_organization_id
          && row.project_id === args.p_project_id && row.status !== 'cancelled')
        const project = (rows.projects || []).find(row =>
          row.id === args.p_project_id && row.organization_id === args.p_organization_id
          && row.archived_at === null)
        const service = (rows.engagement_services || []).find(row =>
          row.organization_id === args.p_organization_id && row.engagement_id === args.p_engagement_id
          && row.status === 'active' && row.service_catalog?.department_id === args.p_department_id)
        const shared = (rows.department_chat_conversation_shares || []).some(row =>
          row.conversation_id === args.p_conversation_id && row.organization_id === args.p_organization_id
          && row.recipient_id === args.p_actor_id && row.revoked_at === null)
        const currentContributor = Boolean(organization && membership && engagement && project && service)
        return { data: Boolean(conversation && currentContributor && (conversation.owner_id === args.p_actor_id || shared)), error: null }
      }
      if (name === 'search_department_chat_conversations') {
        const organization = (rows.organizations || []).find(row => row.id === args.p_organization_id && row.status === 'active')
        const membership = (rows.organization_memberships || []).find(row =>
          row.organization_id === args.p_organization_id && row.user_id === args.p_actor_id
          && row.member_kind === 'team' && row.status === 'active'
          && (row.department_id === args.p_department_id
            || ['system_owner', 'operations_admin', 'executive'].includes(row.role)))
        const engagement = (rows.engagements || []).find(row =>
          row.id === args.p_engagement_id && row.organization_id === args.p_organization_id
          && row.project_id === args.p_project_id && row.status !== 'cancelled')
        const project = (rows.projects || []).find(row =>
          row.id === args.p_project_id && row.organization_id === args.p_organization_id && row.archived_at === null)
        const service = (rows.engagement_services || []).find(row =>
          row.organization_id === args.p_organization_id && row.engagement_id === args.p_engagement_id
          && row.status === 'active' && row.service_catalog?.department_id === args.p_department_id)
        if (!organization || !membership || !engagement || !project || !service) return { data: [], error: null }
        const query = String(args.p_query || '').toLowerCase()
        const result = (rows.department_chat_conversations || []).filter(conversation => {
          if (conversation.organization_id !== args.p_organization_id || conversation.project_id !== args.p_project_id
            || conversation.engagement_id !== args.p_engagement_id || conversation.department_id !== args.p_department_id) return false
          if (!args.p_include_archived && conversation.state !== 'active') return false
          const shared = (rows.department_chat_conversation_shares || []).some(row =>
            row.conversation_id === conversation.id && row.organization_id === conversation.organization_id
            && row.project_id === conversation.project_id && row.engagement_id === conversation.engagement_id
            && row.department_id === conversation.department_id && row.owner_id === conversation.owner_id
            && row.recipient_id === args.p_actor_id && row.revoked_at === null)
          if (conversation.owner_id !== args.p_actor_id && !shared) return false
          if (args.p_before_last_activity_at && !(conversation.last_activity_at < args.p_before_last_activity_at
            || (conversation.last_activity_at === args.p_before_last_activity_at && conversation.id > args.p_before_id))) return false
          if (!query) return true
          return String(conversation.title).toLowerCase().includes(query)
            || (rows.department_chat_messages || []).some(message =>
              message.conversation_id === conversation.id && message.organization_id === conversation.organization_id
              && String(message.body).toLowerCase().includes(query))
        }).sort((left, right) => String(right.last_activity_at).localeCompare(String(left.last_activity_at))
          || String(left.id).localeCompare(String(right.id))).slice(0, args.p_limit).map(conversation => ({
            ...conversation,
            access_role: conversation.owner_id === args.p_actor_id ? 'owner' : 'recipient',
            has_pending_run: (rows.department_chat_messages || []).some(message =>
              message.conversation_id === conversation.id && message.status === 'pending'),
            has_failed_run: (rows.department_chat_messages || []).some(message =>
              message.conversation_id === conversation.id && ['failed', 'unknown'].includes(message.status)),
          }))
        return { data: result, error: null }
      }
      if (name === 'save_department_chat_proposal_with_execution_metadata'
        || name === 'save_department_chat_conversation_proposal_with_execution_metadata') {
        const runId = 'run-B'
        const proposalId = 'saved-B'
        rows.ai_runs = (rows.ai_runs || []).filter(row => row.id !== runId)
        rows.ai_runs.push({
          id: runId, organization_id: args.p_organization_id, provider: 'openai',
          model: args.p_model_id, capability: 'action_proposal', status: 'completed',
          department_chat_model_configuration_id: args.p_model_configuration_id,
          context_manifest: {
            approved_artifact_version_ids: args.p_context_artifact_version_ids,
            selected_model_id: args.p_model_id, actual_model_id: args.p_actual_model_id,
            requested_tools: args.p_requested_tools, executed_tools: args.p_executed_tools,
          },
          created_at: '2026-09-13T11:00:00Z',
        })
        if (args.p_conversation_id) {
          rows.department_chat_proposals = (rows.department_chat_proposals || [])
            .filter(row => row.id !== proposalId)
          rows.department_chat_proposals.push({
            id: proposalId, organization_id: args.p_organization_id,
            conversation_id: args.p_conversation_id, proposal_kind: args.p_proposal_kind,
            target_key: args.p_target_key, preview_payload: args.p_preview_payload,
            status: 'pending', accepted_artifact_version_id: null,
          })
          ;(rows.department_chat_messages ||= []).push({
            id: 'assistant-proposal-B', organization_id: args.p_organization_id,
            project_id: args.p_project_id, engagement_id: args.p_engagement_id,
            department_id: args.p_department_id, conversation_id: args.p_conversation_id,
            owner_id: 'actor', author_id: null, role: 'assistant', body: args.p_output_text,
            status: 'completed', ai_run_id: runId, proposal_id: proposalId,
            sequence: 2, created_at: '2026-09-13T11:00:00Z',
            finished_at: '2026-09-13T11:00:01Z',
          })
        }
        return { data: { status: 'pending', proposal_id: proposalId, ai_run_id: runId }, error: null }
      }
      return { data: ['begin_department_chat_turn_with_attachments','start_engagement_chat_turn'].includes(name) ? {
          message: { id: 'message-B', status: 'pending' }, replayed: beginReplay,
        }
        : name === 'complete_department_chat_answer' ? {
          conversation_id: args.p_conversation_id, user_message_id: args.p_message_id,
          assistant_message_id: 'assistant-B', ai_run_id: 'run-answer-B',
          model_configuration_id: args.p_model_configuration_id, replayed: false,
        }
        : name === 'reject_department_chat_proposal' ? { outcome: 'rejected' }
        : { outcome: 'accepted', artifact_version_id: 'version-B' }, error: null }
    },
  }
  const request = (body: any) => handleRequest(new Request('http://offline/department-chat', {
    method: 'POST', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), {
    clients: { admin, userClient: { from: admin.from.bind(admin), auth: { getUser: async () => ({ data: { user: { id: 'actor' } }, error: null }) } } as any },
    contextChatPaidExecutionEnabled: false,
    readinessEnv: name => readinessEnv.get(name),
    fetcher: (async (_url, init) => {
      providerCalls++
      providerRequests.push(init || {})
      events.push('provider')
      if (providerFailure === 'network') throw new TypeError('connection reset after dispatch')
      if (providerFailure === 'stream-drop') throw new TypeError('connection reset after dispatch')
      if (providerFailure === 'stream-failed') return new Response('{}', { status: 503 })
      if (providerFailure === '408' || providerFailure === '504') return new Response(JSON.stringify({ error: { message: 'gateway timeout' } }), { status: Number(providerFailure) })
      if (providerFailure === '400') return new Response(JSON.stringify({ error: { message: 'rejected' } }), { status: 400 })
      const requestBody = JSON.parse(String(init?.body || '{}'))
      if (requestBody.metadata?.anka_claim_id) return new Response(JSON.stringify({
        id: 'response-B', status: 'completed', model: 'offline',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Offline answer' }] }],
        usage: { input_tokens: 7, output_tokens: 2 },
      }))
      if (requestBody.stream === true) {
        const events = providerFailure === 'stream-drop'
          ? ['data: {"type":"response.output_text.delta","delta":"Partial"}\n\n']
          : providerFailure === 'stream-failed'
          ? ['data: {"type":"response.failed","response":{"status":"failed"}}\n\n']
          : [
            'data: {"type":"response.output_text.delta","delta":"Offline "}\n\n',
            'data: {"type":"response.output_text.delta","delta":"answer"}\n\n',
            'data: {"type":"response.completed","response":{"output_text":"Offline answer","model":"offline-actual","usage":{"input_tokens":7,"output_tokens":2}}}\n\n',
          ]
        return new Response(new ReadableStream({
          start(controller) {
            for (const event of events) controller.enqueue(new TextEncoder().encode(event))
            controller.close()
          },
        }), { headers: { 'Content-Type': 'text/event-stream' } })
      }
      const generated = requestBody.text?.format?.schema
        ? schemaFixture(requestBody.text.format.schema)
        : 'Offline work item description'
      if (requestBody.text?.format?.name === 'anka_design_system_draft') {
        generated.color_tokens[0].value = '#123456'
      }
      return new Response(JSON.stringify({
        output_text: typeof generated === 'string' ? generated : JSON.stringify(generated),
        model: 'offline-actual', usage: { input_tokens: 7, output_tokens: 2 },
      }))
    }) as typeof fetch,
    waitUntil: promise => { backgroundTasks.push(promise) },
    proposal: { estimatedCost: () => 0,
      resolveSingleOpenAiModel: (client, engagement, department, organization, _credential, selected) =>
        resolveSingleOpenAiModel(client, engagement, department, organization, () => 'synthetic-key', selected),
      resolveApprovedWorkshopModel: async (_client, _engagement, _department, _organization, _credential, selected) => {
        if (selected && selected !== 'model-configuration-B-content') throw new Error('Selected Workshop model is stale')
        return { provider: 'openai', connectorId: 'connector-B', configurationId: 'model-configuration-B-content',
          model: 'offline', credential: 'synthetic-key', displayName: 'Offline fixture',
          approvedModels: [{ configuration_id: 'model-configuration-B-content', model_id: 'offline', is_default: true }] }
      },
      workshopEnv: { get: name => name === 'WORKSHOP_CHAT_PAID_EXECUTION_ENABLED' ? 'true'
        : name === 'N6_OPENAI_MODEL_PRICING_JSON' ? JSON.stringify([{
          model_id: 'offline', verified_at: new Date().toISOString(),
          source_url: 'https://developers.openai.com/api/docs/pricing',
          input_usd_per_million: 1, cached_input_usd_per_million: 1,
          cache_write_usd_per_million: 1, output_usd_per_million: 1,
        }]) : undefined },
    },
  })
  return {
    rows, queries, rpcCalls, request, events, admin, providerRequests, backgroundTasks, readinessEnv,
    providerCalls: () => providerCalls,
    setBeginReplay: (value: boolean) => { beginReplay = value },
    setBeginError: (value: any) => { beginError = value },
    setProviderFailure: (value: string) => { providerFailure = value },
    setModelDispatchError: (value: any) => { modelDispatchError = value },
  }
}

Deno.test('authenticated private chat readiness reports disabled paid execution without contacting a provider', async () => {
  const fixture = selectedOrganizationFixture()
  const result = await fixture.request({ action: 'get_context_chat_readiness', organization_id: 'B' })
  assertEquals(result.status, 200)
  const readiness = (await result.json()).data
  assertEquals(readiness.paid_execution_enabled, false)
  assertEquals(readiness.spend_tracking_configured, false)
  assertEquals(readiness.spend_guard_mode, null)
  assertEquals(readiness.model_status, 'model_not_selected')
  assertEquals(fixture.providerCalls(), 0)
})

Deno.test('new context conversations stay owner-private and selected-organization scoped', async () => {
  const fixture = selectedOrganizationFixture()
  const conversationId = 'a0000000-0000-4000-8000-000000000001'
  fixture.rows.department_chat_conversations.push({
    id: conversationId, organization_id: 'B', context_kind: 'organization',
    project_id: null, engagement_id: null, department_id: null,
    owner_id: 'actor', title: 'OS conversation', state: 'active', next_sequence: 1,
  })
  const allowed = await fixture.request({
    action: 'get_context_conversation', organization_id: 'B', conversation_id: conversationId,
  })
  assertEquals(allowed.status, 200, await allowed.clone().text())
  const denied = await fixture.request({
    action: 'get_context_conversation', organization_id: 'A', conversation_id: conversationId,
  })
  assertEquals(denied.status, 404)
  fixture.rows.department_chat_conversations.push({
    id: 'a0000000-0000-4000-8000-000000000002', organization_id: 'B',
    context_kind: 'department_private', project_id: null, engagement_id: null,
    department_id: 'design', owner_id: 'actor', title: 'Private Design', state: 'active',
  })
  const wrongDepartment = await fixture.request({
    action: 'get_context_conversation', organization_id: 'B',
    conversation_id: 'a0000000-0000-4000-8000-000000000002',
  })
  assertEquals(wrongDepartment.status, 403)
  assertEquals(fixture.providerCalls(), 0)
})

Deno.test('P9 model selection accepts only an approved verified configuration identity', () => {
  const configurations = [
    { id: 'configuration-default', model_id: 'verified-default', display_name: 'Default', is_default: true },
    { id: 'configuration-other', model_id: 'verified-other', display_name: 'Other', is_default: false },
    { id: 'configuration-fabricated', model_id: 'browser-invented', display_name: 'Invented', is_default: false },
  ]
  assertEquals(selectApprovedModelConfiguration(
    configurations, ['verified-default', 'verified-other'], 'content', 'configuration-other',
  ).model, 'verified-other')
  assertEquals(selectApprovedModelConfiguration(
    configurations, ['verified-default'], 'content',
  ).configurationId, 'configuration-default')
  assertThrows(() => selectApprovedModelConfiguration(
    configurations, ['verified-default', 'verified-other'], 'content', 'configuration-stale',
  ), Error, 'stale or no longer approved')
  assertThrows(() => selectApprovedModelConfiguration(
    [{ id: 'configuration-fabricated', model_id: 'browser-invented' }],
    ['verified-default'], 'content', 'configuration-fabricated',
  ), Error, 'No administrator-approved model')
})

Deno.test('Workshop selects only an exact verified provider model and rejects stale selections', async () => {
  const records: Record<string, Record<string, unknown>[]> = {
    integration_connections: [
      { id: 'openai-connector', provider: 'openai', secret_name: 'ANKA_OPENAI_TEST',
        public_config: { model_id: 'openai-verified' } },
      { id: 'anthropic-connector', provider: 'anthropic', secret_name: 'ANKA_ANTHROPIC_TEST',
        public_config: { verified_model_ids: ['claude-verified'] } },
    ],
    department_chat_model_configurations: [
      { id: 'openai-selection', connector_connection_id: 'openai-connector',
        model_id: 'openai-verified', is_default: true },
      { id: 'claude-selection', connector_connection_id: 'anthropic-connector',
        model_id: 'claude-verified', is_default: false },
      { id: 'unverified-selection', connector_connection_id: 'anthropic-connector',
        model_id: 'browser-invented', is_default: false },
    ],
  }
  const admin = { from(table: string) {
    const query = {
      select() { return query }, eq() { return query }, in() { return query },
      is() { return query }, order() { return query },
      then(resolve: (value: unknown) => void) { return Promise.resolve({ data: records[table], error: null }).then(resolve) },
    }
    return query
  } }
  const credential = (name: string) => name.endsWith('_TEST') ? 'synthetic-key' : undefined
  const selected = await resolveApprovedWorkshopModel(admin as any, 'engagement', 'content',
    'organization', credential, 'claude-selection')
  assertEquals(selected.provider, 'anthropic')
  assertEquals(selected.model, 'claude-verified')
  assertEquals(selected.approvedModels.length, 2)
  await assertRejects(() => resolveApprovedWorkshopModel(admin as any, 'engagement', 'content',
    'organization', credential, 'unverified-selection'), Error, 'stale or unavailable')
})

Deno.test('P9 stale model dispatch is rejected before provider call with no fallback', async () => {
  const fixture = selectedOrganizationFixture()
  Object.assign(fixture.rows.organization_memberships.find(row => row.organization_id === 'B'), {
    department_id: 'content', role: 'contributor',
  })
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  fixture.setModelDispatchError({ code: '23514', message: 'stale' })
  const response = await fixture.request({
    action: 'propose_work_item', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content',
    title: 'No paid retry', work_item_type: 'task', priority: 'medium',
    prompt: 'Do not dispatch', prompt_safe_for_ai: true,
    model_configuration_id: 'model-configuration-B-content',
  })
  assertEquals(response.status, 409)
  assertEquals((await response.json()).outcome, 'stale')
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'mark_department_chat_turn_dispatched'), false)
})

const selectedPreview = { action: 'propose_artifact', organization_id: 'B', engagement_id: 'engagement-B',
  department_id: 'development', artifact_type: 'technical_brief', engagement_stage_instance_id: 'stage-B',
  prompt: 'Offline fixture', prompt_safe_for_ai: true }

Deno.test('selected B succeeds through real request boundaries with every read, save and attempt scoped to B', async () => {
  const fixture = selectedOrganizationFixture()
  const response = await fixture.request(selectedPreview)
  assertEquals(response.status, 200)
  assertEquals(fixture.providerCalls(), 1)
  for (const { table, filters } of fixture.queries) {
    assertEquals(filters.some(([key, value]) => key === (table === 'organizations' ? 'id' : 'organization_id') && value === 'B'), true, table)
  }
  const save = fixture.rpcCalls.find(call => call.name === 'save_department_chat_proposal_with_execution_metadata')!
  assertEquals(save.args.p_organization_id, 'B')
  assertEquals(save.args.p_engagement_id, 'engagement-B')
  assertEquals(save.args.p_project_id, 'project-B')
  assertEquals(save.args.p_connector_connection_id, 'connector-B')
  assertEquals(save.args.p_engagement_stage_instance_id, 'stage-B')
  assertEquals(fixture.rpcCalls.filter(call => call.name === 'record_department_chat_attempt').every(call =>
    call.args.p_organization_id === 'B' && !JSON.stringify(call.args).includes('Offline fixture')), true)
})

Deno.test('P9B source actions require current conversation access and return content only for an exact preview', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
  const id = '11111111-1111-4111-8111-111111111111'
  fixture.rows.artifact_approvals = [{
    organization_id: 'B', engagement_id: 'engagement-B',
    artifact_id: 'artifact-B', artifact_version_id: id, approved_at: '2026-09-01T00:00:00Z',
    artifacts: { engagement_id: 'engagement-B', artifact_type: 'vision', title: 'Exact vision' },
    artifact_versions: { id, version_number: 2, content: { body: 'PRIVATE_EXACT_CONTENT' }, ai_use_allowed: true, data_classification: 'internal' },
  }]
  const scope = { organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
    department_id: 'content', conversation_id: 'conversation-B' }
  const listing = await fixture.request({ action: 'list_source_versions', ...scope })
  assertEquals(listing.status, 200, await listing.clone().text())
  const listed = (await listing.json()).data
  assertEquals(listed.length, 1)
  assertEquals(Object.hasOwn(listed[0], 'content'), false)
  const preview = await fixture.request({ action: 'preview_source_version', ...scope, artifact_version_id: id })
  assertEquals(preview.status, 200, await preview.clone().text())
  assertEquals((await preview.json()).data.content, { body: 'PRIVATE_EXACT_CONTENT' })
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').status = 'suspended'
  const revoked = await fixture.request({ action: 'preview_source_version', ...scope, artifact_version_id: id })
  assertEquals(revoked.status, 403)
  assertEquals(fixture.providerCalls(), 0)
})

Deno.test('saved conversations list and open only the current actor exact B work context', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  const conversation = fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B')
  conversation.department_id = 'content'
  fixture.rows.department_chat_conversations.push({
    ...conversation, id: 'conversation-other', owner_id: 'other-user', title: 'Must stay private',
  })
  fixture.rows.department_chat_messages = []

  const scope = {
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content',
  }
  const listed = await fixture.request({ action: 'list_conversations', ...scope })
  assertEquals(listed.status, 200)
  assertEquals((await listed.json()).data.map((item: any) => item.id), ['conversation-B'])

  const opened = await fixture.request({ action: 'get_conversation', ...scope, conversation_id: 'conversation-B' })
  assertEquals(opened.status, 200)
  assertEquals((await opened.json()).data.conversation.owner_id, 'actor')
  const expiry = fixture.rpcCalls.find(call => call.name === 'expire_department_chat_pending_turns')!
  assertEquals(expiry.args.p_conversation_id, 'conversation-B')
  assertEquals(expiry.args.p_organization_id, 'B')
})

Deno.test('conversation search returns only current permitted matches with bounded stable cursors and no text leak', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const base = fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B')
  Object.assign(base, { id: 'conversation-a', department_id: 'content', title: 'Owner planning', last_activity_at: '2026-09-12T03:00:00Z' })
  fixture.rows.department_chat_conversations.push(
    { ...base, id: 'conversation-b', owner_id: 'creator', title: 'Shared planning', last_activity_at: '2026-09-12T02:00:00Z' },
    { ...base, id: 'conversation-c', owner_id: 'other', title: 'Private planning', last_activity_at: '2026-09-12T01:00:00Z' },
    { ...base, id: 'conversation-d', owner_id: 'revoker', title: 'Revoked planning', last_activity_at: '2026-09-12T00:00:00Z' },
  )
  fixture.rows.department_chat_conversation_shares = [
    { organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content', conversation_id: 'conversation-b', owner_id: 'creator', recipient_id: 'actor', revoked_at: null },
    { organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content', conversation_id: 'conversation-d', owner_id: 'revoker', recipient_id: 'actor', revoked_at: '2026-09-12T04:00:00Z' },
  ]
  fixture.rows.department_chat_messages = [
    { organization_id: 'B', conversation_id: 'conversation-a', body: 'needle owner body', status: 'pending' },
    { organization_id: 'B', conversation_id: 'conversation-b', body: 'needle shared body', status: 'failed' },
    { organization_id: 'B', conversation_id: 'conversation-c', body: 'needle private body', status: 'completed' },
    { organization_id: 'B', conversation_id: 'conversation-d', body: 'needle revoked body', status: 'completed' },
  ]
  const scope = { organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content' }
  const first = await fixture.request({ action: 'search_conversations', ...scope, query: 'needle', limit: 1 })
  assertEquals(first.status, 200)
  const firstBody = await first.json()
  assertEquals(firstBody.data.items.map((item: any) => item.id), ['conversation-a'])
  assertEquals(firstBody.data.items[0].has_pending_run, true)
  assertEquals(firstBody.data.next_cursor, { last_activity_at: '2026-09-12T03:00:00Z', id: 'conversation-a' })
  assertEquals(JSON.stringify(firstBody).includes('needle owner body'), false)
  assertEquals(JSON.stringify(firstBody).includes('conversation-c'), false)
  assertEquals(JSON.stringify(firstBody).includes('conversation-d'), false)

  const second = await fixture.request({
    action: 'search_conversations', ...scope, query: 'needle', limit: 1,
    before_last_activity_at: firstBody.data.next_cursor.last_activity_at,
    before_id: firstBody.data.next_cursor.id,
  })
  const secondBody = await second.json()
  assertEquals(secondBody.data.items.map((item: any) => item.id), ['conversation-b'])
  assertEquals(secondBody.data.items[0].has_failed_run, true)
  assertEquals(secondBody.data.next_cursor, null)
  const rpc = fixture.rpcCalls.find(call => call.name === 'search_department_chat_conversations')!
  assertEquals(rpc.args.p_limit, 2)
  assertEquals(rpc.args.p_actor_id, 'actor')
})

Deno.test('conversation search reveals no matches after current contributor access is removed', async () => {
  const fixture = selectedOrganizationFixture()
  const membership = fixture.rows.organization_memberships.find(row => row.organization_id === 'B')
  membership.department_id = 'content'
  membership.status = 'suspended'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  Object.assign(fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B'), {
    department_id: 'content', title: 'Secret needle',
  })
  const response = await fixture.request({
    action: 'search_conversations', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content', query: 'needle',
  })
  assertEquals(response.status, 403)
  assertEquals(JSON.stringify(await response.json()).includes('Secret needle'), false)
})

Deno.test('conversation search rejects unbounded text, pages, and incomplete cursors before its RPC', async () => {
  for (const invalid of [
    { query: 'x'.repeat(161) },
    { query: 'planning', limit: 26 },
    { query: 'planning', before_id: 'conversation-a' },
    { query: 'planning', before_last_activity_at: 'not-a-time', before_id: 'conversation-a' },
  ]) {
    const fixture = selectedOrganizationFixture()
    fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
    fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
    Object.assign(fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B'), { department_id: 'content' })
    const response = await fixture.request({
      action: 'search_conversations', organization_id: 'B', project_id: 'project-B',
      engagement_id: 'engagement-B', department_id: 'content', ...invalid,
    })
    assertEquals(response.status, 400)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'search_department_chat_conversations'), false)
    assertEquals(fixture.providerCalls(), 0)
  }
})

Deno.test('conversation transcript returns only persisted timestamp and authorized run metadata', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  Object.assign(fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B'), { department_id: 'content' })
  fixture.rows.department_chat_messages = [{
    id: 'message-B', organization_id: 'B', conversation_id: 'conversation-B', author_id: 'actor',
    role: 'user', body: 'Recorded request', status: 'completed', error_code: '', ai_run_id: 'run-B',
    proposal_id: null, client_request_id: 'request-B', sequence: 1,
    created_at: '2026-09-12T01:02:03Z', finished_at: '2026-09-12T01:02:04Z',
  }]
  fixture.rows.ai_runs = [{
    id: 'run-B', organization_id: 'B', provider: 'openai', model: 'selected-model',
    capability: 'department_chat_answer', status: 'completed',
    department_chat_model_configuration_id: 'model-configuration-B-content',
    context_manifest: {
      approved_artifact_version_ids: ['source-version-B'],
      selected_model_id: 'selected-model', actual_model_id: 'actual-model',
      requested_tools: [], executed_tools: [],
    },
    created_at: '2026-09-12T01:02:03Z',
  }]
  fixture.rows.artifact_approvals = [{
    organization_id: 'B', engagement_id: 'engagement-B',
    artifact_id: 'source-artifact-B', artifact_version_id: 'source-version-B',
    artifacts: { artifact_type: 'content', title: 'Authorized source', engagement_id: 'engagement-B' },
    artifact_versions: { id: 'source-version-B', version_number: 4, ai_use_allowed: true, data_classification: 'internal' },
  }]
  const response = await fixture.request({
    action: 'get_conversation', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content', conversation_id: 'conversation-B',
  })
  assertEquals(response.status, 200)
  const message = (await response.json()).data.messages[0]
  assertEquals(message.created_at, '2026-09-12T01:02:03Z')
  assertEquals(message.run.selected_model, {
    configuration_id: 'model-configuration-B-content',
    model_id: 'offline',
    display_name: 'Offline fixture',
  })
  assertEquals(message.run.recorded_model_id, 'selected-model')
  assertEquals(message.run.actual_model_id, 'actual-model')
  assertEquals(message.run.requested_tools, [])
  assertEquals(message.run.executed_tools, [])
  assertEquals(message.run.source_versions, [{
    artifact_id: 'source-artifact-B', artifact_version_id: 'source-version-B',
    artifact_type: 'content', title: 'Authorized source', version_number: 4,
  }])
  assertEquals('context_manifest' in message.run, false)
  assertEquals(JSON.stringify(message).includes('fabricated'), false)
})

Deno.test('a suspended owner cannot open or reply through the service-role access boundary', async () => {
  const fixture = selectedOrganizationFixture()
  const membership = fixture.rows.organization_memberships.find(row => row.organization_id === 'B')
  membership.status = 'suspended'
  const scope = {
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
    department_id: 'development', conversation_id: 'conversation-B',
  }
  const access = await fixture.admin.rpc('can_access_department_chat_conversation', {
    p_conversation_id: 'conversation-B',
    p_organization_id: 'B',
    p_project_id: 'project-B',
    p_engagement_id: 'engagement-B',
    p_department_id: 'development',
    p_actor_id: 'actor',
  })
  assertEquals(access.data, false)
  const opened = await fixture.request({ action: 'get_conversation', ...scope })
  assertEquals(opened.status, 403)
  const reply = await fixture.request({
    action: 'propose_work_item', ...scope, client_request_id: 'suspended-owner-request',
    title: 'Blocked', work_item_type: 'task', priority: 'medium',
    prompt: 'This must not dispatch.', prompt_safe_for_ai: true,
  })
  assertEquals(reply.status, 403)
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'begin_department_chat_turn_with_attachments'), false)
})

Deno.test('an active internal recipient can list, open, and reply without becoming the owner', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  const conversation = fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B')
  conversation.department_id = 'content'
  conversation.owner_id = 'creator'
  fixture.rows.department_chat_conversation_shares = [{
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
    department_id: 'content', conversation_id: 'conversation-B', owner_id: 'creator',
    recipient_id: 'actor', revoked_at: null,
  }]
  fixture.rows.department_chat_messages = []
  const scope = {
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content',
  }
  const listed = await fixture.request({ action: 'list_conversations', ...scope })
  assertEquals(listed.status, 200)
  assertEquals((await listed.json()).data[0].access_role, 'recipient')
  const opened = await fixture.request({ action: 'get_conversation', ...scope, conversation_id: 'conversation-B' })
  assertEquals(opened.status, 200)
  assertEquals((await opened.json()).data.sharing.can_manage, false)
  const reply = await fixture.request({
    action: 'propose_work_item', ...scope, conversation_id: 'conversation-B',
    client_request_id: 'recipient-request', title: 'Collaborative reply',
    work_item_type: 'task', priority: 'medium', prompt: 'Reply as the actual author.',
    prompt_safe_for_ai: true,
  })
  assertEquals(reply.status, 200, await reply.clone().text())
  assertEquals(fixture.rpcCalls.find(call => call.name === 'begin_department_chat_turn_with_attachments')!.args.p_actor_id, 'actor')
})

Deno.test('revocation removes later recipient reads and replies before provider dispatch', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const conversation = fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B')
  conversation.department_id = 'content'
  conversation.owner_id = 'creator'
  fixture.rows.department_chat_conversation_shares = [{
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
    department_id: 'content', conversation_id: 'conversation-B', owner_id: 'creator',
    recipient_id: 'actor', revoked_at: '2026-09-10T01:00:00Z',
  }]
  const scope = {
    organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
    department_id: 'content', conversation_id: 'conversation-B',
  }
  const opened = await fixture.request({ action: 'get_conversation', ...scope })
  assertEquals(opened.status, 404)
  const reply = await fixture.request({
    action: 'propose_work_item', ...scope, client_request_id: 'revoked-request',
    title: 'Blocked', work_item_type: 'task', priority: 'medium',
    prompt: 'This must not dispatch.', prompt_safe_for_ai: true,
  })
  assertEquals(reply.status, 404)
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'begin_department_chat_turn_with_attachments'), false)
})

Deno.test('saved work-item turn reserves once and uses the atomic conversation proposal wrapper', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'

  const response = await fixture.request({
    action: 'propose_work_item',
    organization_id: 'B',
    project_id: 'project-B',
    engagement_id: 'engagement-B',
    department_id: 'content',
    conversation_id: 'conversation-B',
    client_request_id: 'request-B',
    title: 'Saved request',
    work_item_type: 'task',
    priority: 'medium',
    prompt: 'Keep this creator-private.',
    prompt_safe_for_ai: true,
  })
  assertEquals(response.status, 200)
  assertEquals(fixture.providerCalls(), 1)
  const begin = fixture.rpcCalls.find(call => call.name === 'begin_department_chat_turn_with_attachments')!
  assertEquals(begin.args.p_conversation_id, 'conversation-B')
  assertEquals(begin.args.p_client_request_id, 'request-B')
  assertEquals(begin.args.p_attachment_ids, [])
  const save = fixture.rpcCalls.find(call => call.name === 'save_department_chat_conversation_proposal_with_execution_metadata')!
  assertEquals(save.args.p_conversation_id, 'conversation-B')
  assertEquals(save.args.p_message_id, 'message-B')
  assertEquals(fixture.rpcCalls.some(call => call.name === 'save_department_chat_proposal'
    || call.name === 'save_department_chat_proposal_with_model'), false)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), false)
})

function configureSavedContentProposalFixture(fixture: ReturnType<typeof selectedOrganizationFixture>) {
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
}

for (const scenario of ['artifact', 'work-item']) {
  Deno.test('saved ' + scenario + ' proposal transcript projects selected and actual model plus true no-tool telemetry', async () => {
    const fixture = selectedOrganizationFixture()
    configureSavedContentProposalFixture(fixture)
    const common = {
      organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B',
      department_id: 'content', conversation_id: 'conversation-B',
      client_request_id: scenario + '-metadata-request',
      prompt: 'Persist truthful execution metadata.', prompt_safe_for_ai: true,
      model_configuration_id: 'model-configuration-B-content',
    }
    const response = await fixture.request(scenario === 'artifact' ? {
      ...common, action: 'propose_artifact', artifact_type: 'content',
      title: 'Metadata artifact',
    } : {
      ...common, action: 'propose_work_item', work_item_type: 'task',
      priority: 'medium', title: 'Metadata work item',
    })
    assertEquals(response.status, 200)
    const providerBody = JSON.parse(String(fixture.providerRequests[0].body))
    assertEquals('tools' in providerBody, false)
    const save = fixture.rpcCalls.find(call =>
      call.name === 'save_department_chat_conversation_proposal_with_execution_metadata')!
    assertEquals(save.args.p_model_configuration_id, 'model-configuration-B-content')
    assertEquals(save.args.p_model_id, 'offline')
    assertEquals(save.args.p_actual_model_id, 'offline-actual')
    assertEquals(save.args.p_requested_tools, [])
    assertEquals(save.args.p_executed_tools, [])

    const opened = await fixture.request({
      action: 'get_conversation', organization_id: 'B', project_id: 'project-B',
      engagement_id: 'engagement-B', department_id: 'content',
      conversation_id: 'conversation-B',
    })
    assertEquals(opened.status, 200)
    const message = (await opened.json()).data.messages.find((item: any) =>
      item.id === 'assistant-proposal-B')
    assertEquals(message.run.selected_model, {
      configuration_id: 'model-configuration-B-content',
      model_id: 'offline',
      display_name: 'Offline fixture',
    })
    assertEquals(message.run.recorded_model_id, 'offline')
    assertEquals(message.run.actual_model_id, 'offline-actual')
    assertEquals(message.run.requested_tools, [])
    assertEquals(message.run.executed_tools, [])
    assertEquals('context_manifest' in message.run, false)
  })
}

Deno.test('a replayed pending client request never starts a second provider run', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.setBeginReplay(true)
  const response = await fixture.request({
    action: 'propose_work_item', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content',
    conversation_id: 'conversation-B', client_request_id: 'request-B',
    title: 'Duplicate', work_item_type: 'task', priority: 'medium',
    prompt: 'Duplicate request', prompt_safe_for_ai: true,
  })
  assertEquals(response.status, 409)
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'assert_department_chat_model_dispatch'), false)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'save_department_chat_conversation_proposal'), false)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), false)
})

Deno.test('a conflicting replay payload maps deterministically to 409 before provider dispatch', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  fixture.setBeginError({ code: '23505', message: 'client_request_id conflicts with a different prompt.' })
  const response = await fixture.request({
    action: 'propose_work_item', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content',
    conversation_id: 'conversation-B', client_request_id: 'request-B',
    title: 'Conflict', work_item_type: 'task', priority: 'medium',
    prompt: 'Different payload', prompt_safe_for_ai: true,
  })
  assertEquals(response.status, 409)
  assertEquals((await response.json()).outcome, 'idempotency_conflict')
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), false)
})

for (const failure of ['network', '408', '504']) {
  Deno.test('post-dispatch ' + failure + ' records outcome unknown and never marks safe failure', async () => {
    const fixture = selectedOrganizationFixture()
    fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
    fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
    fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
    const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
    connection.integration_connection_departments.department_id = 'content'
    connection.integration_connection_engagements.department_id = 'content'
    fixture.setProviderFailure(failure)
    const response = await fixture.request({
      action: 'propose_work_item', organization_id: 'B', project_id: 'project-B',
      engagement_id: 'engagement-B', department_id: 'content',
      conversation_id: 'conversation-B', client_request_id: 'request-B',
      title: 'Unknown', work_item_type: 'task', priority: 'medium',
      prompt: 'Ambiguous request', prompt_safe_for_ai: true,
    })
    const payload = await response.json()
    assertEquals(response.status, 503)
    assertEquals(payload.outcome, 'outcome_unknown')
    assertEquals(fixture.events.indexOf('rpc:mark_department_chat_turn_dispatched') < fixture.events.indexOf('provider'), true)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'mark_department_chat_turn_unknown'), true)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), false)
  })
}

Deno.test('definite provider rejection remains a failed turn, not an unknown outcome', async () => {
  const fixture = selectedOrganizationFixture()
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B').department_id = 'content'
  fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'content'
  fixture.rows.department_chat_conversations.find(row => row.organization_id === 'B').department_id = 'content'
  const connection = fixture.rows.integration_connections.find(row => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  fixture.setProviderFailure('400')
  const response = await fixture.request({
    action: 'propose_work_item', organization_id: 'B', project_id: 'project-B',
    engagement_id: 'engagement-B', department_id: 'content',
    conversation_id: 'conversation-B', client_request_id: 'request-B',
    title: 'Rejected', work_item_type: 'task', priority: 'medium',
    prompt: 'Rejected request', prompt_safe_for_ai: true,
  })
  assertEquals(response.status, 502)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), true)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'mark_department_chat_turn_unknown'), false)
})

for (const scenario of ['missing', 'nonmember', 'inactive-organization', 'inactive-membership', 'client-membership']) {
  Deno.test('selected organization fails closed before provider/audit/mutation: ' + scenario, async () => {
    const fixture = selectedOrganizationFixture()
    const body = { ...selectedPreview }
    if (scenario === 'missing') body.organization_id = ''
    if (scenario === 'nonmember') body.organization_id = 'C'
    if (scenario === 'inactive-organization') fixture.rows.organizations.find(row => row.id === 'B').status = 'inactive'
    if (scenario === 'inactive-membership') fixture.rows.organization_memberships.find(row => row.organization_id === 'B').status = 'inactive'
    if (scenario === 'client-membership') fixture.rows.organization_memberships.find(row => row.organization_id === 'B').member_kind = 'client'
    const response = await fixture.request(body)
    assertEquals(response.status, scenario === 'missing' ? 400 : 403)
    assertEquals(fixture.providerCalls(), 0)
    assertEquals(fixture.rpcCalls.length, 0)
  })
}

for (const scenario of ['engagement-A', 'project-A', 'department-mismatch', 'stage-A']) {
  Deno.test('B selection rejects mismatched canonical/department context: ' + scenario, async () => {
    const fixture = selectedOrganizationFixture()
    const body = { ...selectedPreview }
    if (scenario === 'engagement-A') body.engagement_id = 'engagement-A'
    if (scenario === 'project-A') fixture.rows.engagements.find(row => row.organization_id === 'B').project_id = 'project-A'
    if (scenario === 'department-mismatch') fixture.rows.engagement_services.find(row => row.organization_id === 'B').service_catalog.department_id = 'design'
    if (scenario === 'stage-A') body.engagement_stage_instance_id = 'stage-A'
    const response = await fixture.request(body)
    assertEquals(response.status >= 400, true)
    assertEquals(fixture.providerCalls(), 0)
    assertEquals(fixture.rpcCalls.every(call => call.name === 'record_department_chat_attempt' && call.args.p_organization_id === 'B'), true)
    assertEquals(fixture.rpcCalls.at(-1)!.args.p_event_kind, 'preview_blocked')
  })
}

for (const action of ['confirm_proposal', 'reject_proposal']) {
  Deno.test(action + ' resolves only a B proposal before calling the unchanged atomic RPC', async () => {
    for (const org of ['A', 'B']) {
      const fixture = selectedOrganizationFixture()
      const response = await fixture.request({ action, organization_id: 'B', proposal_id: 'proposal-' + org })
      assertEquals(response.status, org === 'B' ? 200 : 404)
      assertEquals(fixture.providerCalls(), 0)
      assertEquals(fixture.rpcCalls.length, org === 'B' ? 1 : 0)
      if (org === 'B') assertEquals(fixture.rpcCalls[0].args.p_proposal_id, 'proposal-B')
      assertEquals(fixture.queries.every(({ table, filters }) => filters.some(([key, value]) => key === (table === 'organizations' ? 'id' : 'organization_id') && value === 'B')), true)
    }
  })
}

Deno.test('authenticated Department Chat campaign_brief confirmation is suggestions-only with zero canonical side effects', async () => {
  const fixture = selectedOrganizationFixture()
  Object.assign(fixture.rows.organization_memberships.find(row => row.organization_id === 'B'), {
    department_id: 'marketing', role: 'contributor',
  })
  Object.assign(fixture.rows.department_chat_proposals.find(row => row.organization_id === 'B'), {
    department_id: 'marketing', proposal_kind: 'artifact_version', target_key: 'campaign_brief',
  })
  const response = await fixture.request({ action: 'confirm_proposal', organization_id: 'B', proposal_id: 'proposal-B' })
  assertEquals(response.status, 409)
  assertEquals((await response.json()).error, 'Campaign brief proposals are suggestions only and cannot be confirmed from Department Chat')
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls, [])
})

Deno.test('selected B work-item preview keeps save and audit in B', async () => {
  const fixture = selectedOrganizationFixture()
  const response = await fixture.request({ ...selectedPreview, action: 'propose_work_item', title: 'Offline task', work_item_type: 'task' })
  assertEquals(response.status, 200)
  assertEquals(fixture.rpcCalls.every(call => call.args.p_organization_id === 'B'), true)
  assertEquals(fixture.rpcCalls.at(-1)!.args.p_proposal_kind, 'work_item')
})

function schemaFixture(schema: any, propertyName = ''): any {
  if (schema.enum) return schema.enum[0]
  if (schema.anyOf) return schemaFixture(schema.anyOf.find((item: any) => item.type === 'null') || schema.anyOf[0], propertyName)
  if (Array.isArray(schema.type)) {
    if (schema.type.includes('null')) return null
    return schemaFixture({ ...schema, type: schema.type[0] }, propertyName)
  }
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, schemaFixture(value, key)]))
  if (schema.type === 'array') return [schemaFixture(schema.items, propertyName)]
  if (schema.type === 'number' || schema.type === 'integer') return 1
  if (schema.type === 'boolean') return false
  if (schema.type === 'null') return null
  if (schema.format === 'date' || propertyName === 'starts_on' || propertyName === 'ends_on') return '2026-09-04'
  return 'fixture'
}

for (const department of ['content','design','marketing','development']) {
  for (const target of departmentChatProfile(department).artifactTypes) {
    Deno.test('preview validates and saves only a pending ' + department + '/' + target, async () => {
      const format = department === 'content' ? contentArtifactResponseFormat(target)
        : department === 'design' ? designArtifactResponseFormat(target)
        : department === 'marketing' ? marketingArtifactResponseFormat(target)
        : developmentChatArtifactResponseFormat(target)
      const { admin, rpcCalls } = proposalAdmin()
      const fixture = schemaFixture(format.schema)
      if (target === 'design_system') fixture.color_tokens[0].value = '#123456'
      await proposeArtifact({} as any, admin as any, {
        department_id: department, engagement_id: 'engagement-1', artifact_type: target,
        language: department === 'content' && ['discovery', 'vision', 'audience'].includes(target) ? 'Urdu' : undefined,
        prompt: 'Fixture', prompt_safe_for_ai: true,
        organization_id: 'injected', project_id: 'injected', actor_id: 'injected', approval: true,
      }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({ output_text: JSON.stringify(fixture) })), contextDependencies)
      const save = rpcCalls.find(call => call.name === 'save_department_chat_proposal_with_execution_metadata')!
      assertEquals(Boolean(save), true)
      assertEquals(save.args.p_actor_id, 'member-1')
      assertEquals(save.args.p_project_id, 'project-1')
      assertEquals(save.args.p_organization_id, ORGANIZATION_ID)
      assertEquals(save.args.p_target_key, target)
      const invalid = proposalAdmin()
      await assertRejects(() => proposeArtifact({} as any, invalid.admin as any, {
        department_id: department, engagement_id: 'engagement-1', artifact_type: target,
        language: department === 'content' && ['discovery', 'vision', 'audience'].includes(target) ? 'Urdu' : undefined,
        prompt: 'Fixture', prompt_safe_for_ai: true,
      }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({ output_text: '{}' })), contextDependencies))
      assertEquals(invalid.rpcCalls.some(call => call.name.startsWith('save_department_chat_')), false)
    })
  }
  for (const target of ['task','bug','request']) {
    Deno.test('preview creates only a pending ' + department + '/' + target, async () => {
      const { admin, rpcCalls } = proposalAdmin()
      await proposeWorkItem({} as any, admin as any, {
        department_id: department, engagement_id: 'engagement-1', work_item_type: target,
        title: 'Fixture', prompt: 'Fixture', prompt_safe_for_ai: true, status: 'done', assignee_id: 'injected',
      }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({output_text:'Fixture'})), contextDependencies)
      const save = rpcCalls.find(call => call.name === 'save_department_chat_proposal_with_execution_metadata')!
      assertEquals(Boolean(save), true)
      assertEquals((save.args.p_preview_payload as any).status, 'not_started')
      assertEquals((save.args.p_validated_payload as any).assignee_id, undefined)
      const invalid = proposalAdmin()
      await assertRejects(() => proposeWorkItem({} as any, invalid.admin as any, {
        department_id: department, engagement_id: 'engagement-1', work_item_type: target,
        title: 'Fixture', prompt: 'Fixture', prompt_safe_for_ai: true,
      }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({ output_text: '' })), contextDependencies))
      assertEquals(invalid.rpcCalls.some(call => call.name.startsWith('save_department_chat_')), false)
    })
  }
}

Deno.test('audit reasons never contain provider secrets or raw failures', () => {
  for (const message of ['credential sk-secret', 'model_id token-secret', 'connector Bearer secret', 'OpenAI private failure']) {
    assertEquals(['credential_missing','model_missing','connector_unavailable','provider_failed'].includes(safeAttemptReason(new Error(message))), true)
  }
})

Deno.test('model-output validator failures are classified as invalid output', () => {
  for (const message of [
    'headline is required', 'color tokens must be an array',
    'Website page 1 is invalid', 'The configured model returned an empty draft',
  ]) assertEquals(safeAttemptReason(new Error(message)), 'invalid_output')
})

for (const department of ['content','design','marketing','development']) {
  Deno.test('connector failures call no provider or proposal path for ' + department, async () => {
    const badConnections = [[], [{id:'one'},{id:'two'}], [{id:'one',secret_name:'KEY',public_config:{model_id:'explicit'}}], [{id:'one',secret_name:'KEY',public_config:{}}]]
    for (const [index, connections] of badConnections.entries()) {
      for (const target of [...departmentChatProfile(department).artifactTypes, 'task','bug','request']) {
        const { admin, rpcCalls } = proposalAdmin()
        let providerCalls=0
        const dependencies={...contextDependencies,resolveSingleOpenAiModel:(async () => selectSingleOpenAiModel(connections,department,() => index===2 ? undefined : 'test-key')) as any}
        const body={department_id:department,engagement_id:'engagement-1',artifact_type:target,work_item_type:target,title:'Fixture',prompt:'Fixture',prompt_safe_for_ai:true,language:department==='content'&&['discovery','vision','audience'].includes(target)?'Urdu':undefined}
        const fetcher=(async () => { providerCalls++; return new Response('{}') }) as typeof fetch
        await assertRejects(() => ['task','bug','request'].includes(target)
          ? proposeWorkItem({} as any,admin as any,body,'member-1',ORGANIZATION_ID,fetcher,dependencies)
          : proposeArtifact({} as any,admin as any,body,'member-1',ORGANIZATION_ID,fetcher,dependencies))
        assertEquals(providerCalls,0)
        assertEquals(rpcCalls.length,0)
      }
    }
  })
}

Deno.test('expired and stale outcomes remain machine-readable for terminal UI state', async () => {
  for (const outcome of ['expired','stale','rejected']) {
    const {admin}=decisionAdmin({...pendingProposal,status:outcome},{outcome})
    const error=await assertRejects(() => confirmProposal(admin as any,'proposal-1','member-1',{organization_id:ORGANIZATION_ID,department_id:'development'},contextDependencies))
    assertEquals((error as any).outcome,outcome)
  }
})

Deno.test('unavailable changed context becomes stale without an official write', async () => {
  const {admin,rpcCalls}=decisionAdmin(pendingProposal,{outcome:'stale'})
  const error=await assertRejects(() => confirmProposal(admin as any,'proposal-1','member-1',{organization_id:ORGANIZATION_ID,department_id:'development'}, {
    ...contextDependencies, resolveSingleOpenAiModel:(async () => {throw new Error('No verified connector')}) as any,
  }))
  assertEquals((error as any).outcome,'stale')
  assertEquals(rpcCalls[0].args.p_context_checksum,null)
})

Deno.test('accepted replay does not require a still-available connector', async () => {
  const { admin, rpcCalls } = decisionAdmin({ ...pendingProposal, status: 'accepted' }, { outcome: 'accepted', replayed: true, artifact_version_id: 'saved-version' })
  const result = await confirmProposal(admin as any,'proposal-1','member-1',{organization_id:ORGANIZATION_ID,department_id:'development'}, {
    requireDepartmentEngagement: (async () => { throw new Error('Must not re-resolve accepted context') }) as any,
  })
  assertEquals(result.artifact_version_id,'saved-version')
  assertEquals(rpcCalls.length,1)
})

Deno.test('Shared Department Chat is department-scoped', () => {
  assertEquals(hasDepartmentChatAuthority({ organization_id: ORGANIZATION_ID, role: 'contributor', department_id: 'content' }, 'content'), true)
  assertEquals(hasDepartmentChatAuthority({ organization_id: ORGANIZATION_ID, role: 'contributor', department_id: 'design' }, 'content'), false)
  assertEquals(hasDepartmentChatAuthority({ organization_id: ORGANIZATION_ID, role: 'executive', department_id: null }, 'content'), true)
})

Deno.test('WCH3 enables all profiles while preserving narrow artifact allowlists', () => {
  assertEquals([...ENABLED_DEPARTMENTS].sort(), ['content', 'design', 'development', 'marketing'])
  assertEquals(CHAT_DESIGN_ARTIFACT_TYPE_SET.has('design_system'), true)
  assertEquals(CHAT_DESIGN_ARTIFACT_TYPE_SET.has('design_direction'), false)
  assertEquals([...CHAT_MARKETING_ARTIFACT_TYPE_SET].sort(), ['campaign_brief', 'channel_strategy', 'measurement_plan'])
  assertEquals(isDepartmentChatArtifactType('marketing', 'marketing_report'), false)
  assertEquals(isDepartmentChatArtifactType('development', 'technical_brief'), true)
  assertEquals(marketingArtifactResponseFormat('measurement_plan').schema.required.length, 5)
  assertEquals(developmentChatArtifactResponseFormat('launch_checklist').schema.required, ['notes', 'checklist'])
})

Deno.test('Design chat schema remains the Design System library schema', () => {
  const content = validateDesignSystemArtifact('design_system', {
    color_tokens: [{ name: 'Primary', value: '#4f46e5' }],
    typography_scale: [{ name: 'Body', font: 'Inter', size: '16px', weight: '400' }],
    components: [{ name: 'Button', description: 'Primary action.', usage_notes: 'Use once.' }],
    usage_rules: 'Keep sufficient contrast.',
  })
  assertEquals(Object.hasOwn(content, 'color_tokens'), true)
  assertEquals(designArtifactResponseFormat('design_system').name, 'anka_design_system_draft')
})

function resolved(data: unknown, error: unknown = null) {
  return Promise.resolve({ data, error })
}

Deno.test('canonical engagement resolution accepts an isolated active department service', async () => {
  const client = {
    from(table: string) {
      const rows: Record<string, unknown> = {
        engagements: { id: 'engagement-1', organization_id: ORGANIZATION_ID, client_id: 'agency-client-1', project_id: 'project-1', brand_id: 'brand-1' },
        agency_clients: { id: 'agency-client-1', organization_id: ORGANIZATION_ID, canonical_client_id: 'client-1', name: 'Operating client' },
        clients: { id: 'client-1', organization_id: ORGANIZATION_ID, name: 'Canonical client' },
        projects: { id: 'project-1', organization_id: ORGANIZATION_ID, client_id: 'client-1', name: 'Canonical project' },
        brands: { id: 'brand-1', organization_id: ORGANIZATION_ID, client_id: 'agency-client-1', name: 'Brand' },
        engagement_services: [{ id: 'design-service', service_catalog: { department_id: 'design' } }],
      }
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq']) chain[method] = () => chain
      chain.maybeSingle = () => resolved(rows[table])
      chain.then = (resolve: (value: unknown) => unknown) => resolved(rows[table]).then(resolve)
      return chain
    },
  }
  const result = await requireDepartmentEngagement(client as never, 'engagement-1', 'design', ORGANIZATION_ID)
  assertEquals(result.services.length, 1)
  assertEquals(result.commercialContext.canonical_client.id, 'client-1')
  assertEquals(result.commercialContext.project.id, 'project-1')
})

function proposalAdmin(rpcResult: Record<string, unknown> = {
  proposal_id: 'proposal-1', status: 'pending', proposal_kind: 'artifact_version',
  target_key: 'technical_brief', preview: { notes: 'Preview' },
  expires_at: '2099-01-01T00:00:00Z',
}) {
  const rpcCalls: Array<{ name: string, args: Record<string, unknown> }> = []
  const admin = {
    from(table: string) {
      const query: any = {
        select: () => query, eq: () => query, gte: () => query,
        single: async () => table === 'organizations'
          ? { data: { settings: {} }, error: null }
          : { data: null, error: null },
        then: (resolve: (value: unknown) => unknown) => resolve({ count: 0, data: null, error: null }),
      }
      return query
    },
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args })
      return { data: rpcResult, error: null }
    },
  }
  return { admin, rpcCalls }
}

const contextDependencies = {
  requireDepartmentEngagement: (async (_admin: unknown, engagementId: string) => ({
    engagement: { id: engagementId, brand_id: 'brand-1' },
    services: [{ id: 'service-1', service_catalog: { department_id: 'development' } }],
    commercialContext: {
      canonical_client: { id: 'client-1' }, agency_client: { id: 'agency-client-1' },
      project: { id: 'project-1' }, engagement: { id: engagementId }, brand: { id: 'brand-1' },
    },
  })) as any,
  safeStage: (async () => null) as any,
  approvedSafeContext: (async () => []) as any,
  resolveSingleOpenAiModel: (async (_admin: unknown, _engagementId: string, departmentId: string) => ({
    connectorId: 'connector-1', credential: 'test-key', model: 'gpt-test',
    ...(departmentId === 'development' ? {} : {
      configurationId: 'configuration-1',
      displayName: 'GPT test',
      approvedModels: [{
        configuration_id: 'configuration-1', model_id: 'gpt-test',
        display_name: 'GPT test', is_default: true,
      }],
    }),
  })) as any,
  estimatedCost: () => 12,
}

Deno.test('Development artifact preview persists only an atomic pending proposal', async () => {
  const { admin, rpcCalls } = proposalAdmin()
  const result = await proposeArtifact({} as any, admin as any, {
    department_id: 'development', engagement_id: 'engagement-1',
    artifact_type: 'technical_brief', title: 'Technical brief',
    prompt: 'Draft the implementation notes', prompt_safe_for_ai: true,
  }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({
    output_text: JSON.stringify({ notes: 'Use the existing API.', checklist: ['Add tests'] }),
    usage: { input_tokens: 10, output_tokens: 20 },
  })), contextDependencies)
  assertEquals(result.status, 'pending')
  assertEquals(rpcCalls.length, 1)
  assertEquals(rpcCalls[0].name, 'save_department_chat_proposal_with_execution_metadata')
  assertEquals(rpcCalls[0].args.p_proposal_kind, 'artifact_version')
  assertEquals(rpcCalls[0].args.p_target_key, 'technical_brief')
  assertEquals((rpcCalls[0].args.p_validated_payload as any).content.notes, 'Use the existing API.')
  assertEquals(rpcCalls[0].args.p_estimated_cost_microusd, 12)
})

Deno.test('work-item preview fixes the future official state to not_started without writing it', async () => {
  const { admin, rpcCalls } = proposalAdmin({
    proposal_id: 'proposal-2', status: 'pending', proposal_kind: 'work_item',
    target_key: 'bug', preview: { status: 'not_started' }, expires_at: '2099-01-01T00:00:00Z',
  })
  const result = await proposeWorkItem({} as any, admin as any, {
    department_id: 'development', engagement_id: 'engagement-1',
    work_item_type: 'bug', title: 'Fix the issue',
    prompt: 'Draft the bug description', prompt_safe_for_ai: true,
  }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({
    output_text: 'Reproduce and correct the issue.', usage: { input_tokens: 4, output_tokens: 8 },
  })), contextDependencies)
  assertEquals((result.preview as any).status, 'not_started')
  assertEquals(rpcCalls[0].name, 'save_department_chat_proposal_with_execution_metadata')
  assertEquals(rpcCalls[0].args.p_proposal_kind, 'work_item')
  assertEquals(rpcCalls[0].args.p_target_key, 'bug')
})

Deno.test('schema-invalid model output creates no proposal', async () => {
  const { admin, rpcCalls } = proposalAdmin()
  await assertRejects(
    () => proposeArtifact({} as any, admin as any, {
      department_id: 'development', engagement_id: 'engagement-1',
      artifact_type: 'technical_brief', prompt: 'Draft', prompt_safe_for_ai: true,
    }, 'member-1', ORGANIZATION_ID, async () => new Response(JSON.stringify({
      output_text: JSON.stringify({ notes: '', checklist: [] }),
    })), contextDependencies),
    Error,
    'requires notes or checklist',
  )
  assertEquals(rpcCalls.length, 0)
})

function decisionAdmin(proposal: Record<string, unknown>, outcome: Record<string, unknown>) {
  const rpcCalls: Array<{ name: string, args: Record<string, unknown> }> = []
  return {
    rpcCalls,
    admin: {
      from() {
        const query: any = {
          select: () => query, eq: () => query,
          maybeSingle: async () => ({ data: proposal, error: null }),
        }
        return query
      },
      async rpc(name: string, args: Record<string, unknown>) {
        rpcCalls.push({ name, args })
        return { data: outcome, error: null }
      },
    },
  }
}

const pendingProposal = {
  id: 'proposal-1', organization_id: ORGANIZATION_ID, engagement_id: 'engagement-1',
  project_id: 'project-1', department_id: 'development', proposer_id: 'member-1',
  proposal_kind: 'artifact_version', target_key: 'technical_brief',
  artifact_id: null, engagement_stage_instance_id: null,
  context_checksum: 'a'.repeat(64), connector_connection_id: 'connector-1',
  model_id: 'gpt-test', status: 'pending', expires_at: '2099-01-01T00:00:00Z',
}

Deno.test('confirmation re-resolves context and returns the atomic official result', async () => {
  const { admin, rpcCalls } = decisionAdmin(pendingProposal, {
    outcome: 'accepted', replayed: false, artifact_version_id: 'version-1',
  })
  const result = await confirmProposal(admin as any, 'proposal-1', 'member-1', {
    organization_id: ORGANIZATION_ID, role: 'contributor', department_id: 'development',
  }, contextDependencies)
  assertEquals(result.artifact_version_id, 'version-1')
  assertEquals(rpcCalls[0].name, 'confirm_department_chat_proposal')
  assertEquals(rpcCalls[0].args.p_connector_connection_id, 'connector-1')
  assertEquals(typeof rpcCalls[0].args.p_context_checksum, 'string')
})

Deno.test('only the proposer may confirm, before context or official paths run', async () => {
  const { admin, rpcCalls } = decisionAdmin(pendingProposal, { outcome: 'accepted' })
  await assertRejects(
    () => confirmProposal(admin as any, 'proposal-1', 'other-member', {
      organization_id: ORGANIZATION_ID, role: 'executive', department_id: null,
    }, contextDependencies),
    Error,
    'Only the proposer',
  )
  assertEquals(rpcCalls.length, 0)
})

Deno.test('stale confirmation fails closed and requires regeneration', async () => {
  const { admin } = decisionAdmin(pendingProposal, { outcome: 'stale' })
  await assertRejects(
    () => confirmProposal(admin as any, 'proposal-1', 'member-1', {
      organization_id: ORGANIZATION_ID, role: 'contributor', department_id: 'development',
    }, contextDependencies),
    Error,
    'Regenerate a fresh preview',
  )
})

Deno.test('rejection is proposer-only and idempotent', async () => {
  const { admin, rpcCalls } = decisionAdmin(pendingProposal, {
    outcome: 'rejected', replayed: true, proposal_id: 'proposal-1',
  })
  const result = await rejectProposal(admin as any, 'proposal-1', 'member-1', {
    organization_id: ORGANIZATION_ID, role: 'contributor', department_id: 'development',
  })
  assertEquals(result.replayed, true)
  assertEquals(rpcCalls[0].name, 'reject_department_chat_proposal')
})

Deno.test('connector selection rejects ambiguity and missing explicit model', () => {
  assertThrows(() => selectSingleOpenAiModel([], 'content', () => 'test-key'), Error, 'No verified OpenAI connector')
  assertThrows(
    () => selectSingleOpenAiModel([{ id: 'one' }, { id: 'two' }], 'content', () => 'test-key'),
    Error,
    'Exactly one verified OpenAI connector',
  )
  assertThrows(
    () => selectSingleOpenAiModel([{ id: 'one', secret_name: 'KEY', public_config: {} }], 'content', () => 'test-key'),
    Error,
    'requires an explicit model_id',
  )
})

Deno.test('context freeze is deterministic across exact approved versions', async () => {
  const input = {
    departmentId: 'development',
    commercialContext: {
      canonical_client: { id: 'client' }, agency_client: { id: 'agency-client' },
      project: { id: 'project' }, engagement: { id: 'engagement' }, brand: { id: 'brand' },
    },
    services: [{ id: 'service-b' }, { id: 'service-a' }],
    approvedContext: [
      { artifact_id: 'artifact-b', artifact_version_id: 'version-b', artifact_type: 'design_system', content: { summary: 'B' } },
      { artifact_id: 'artifact-a', artifact_version_id: 'version-a', artifact_type: 'technical_brief', content: { summary: 'A' } },
    ],
    provider: { connectorId: 'connector', model: 'explicit-model' },
    stageId: 'stage',
  }
  const first = await freezeDepartmentChatContext(input)
  const second = await freezeDepartmentChatContext(input)
  assertEquals(first.manifest.context_checksum, second.manifest.context_checksum)
  assertEquals(first.manifest.active_service_ids, ['service-a', 'service-b'])
  assertEquals(first.manifest.approved_artifact_version_ids, ['version-a', 'version-b'])
})

Deno.test('execution metadata distinguishes a provider-reported model and a true no-tool run', () => {
  assertEquals(departmentChatExecutionMetadata({ model: 'provider-actual' }), {
    selected_model_id: null,
    actual_model_id: 'provider-actual',
    requested_tools: [],
    executed_tools: [],
  })
  assertEquals(departmentChatExecutionMetadata({}), {
    selected_model_id: null,
    actual_model_id: null,
    requested_tools: [],
    executed_tools: [],
  })
})

Deno.test('Shared Department Chat exposes only the OpenAI Responses endpoint', () => {
  const endpoint = departmentChatExternalEndpoint()
  assertEquals(endpoint, 'https://api.openai.com/v1/responses')
  assertEquals(/connector|mutate|publish|send|upload|deploy|ads/i.test(endpoint), false)
  assertEquals(outputText({ output_text: '{"summary":"draft"}' }), '{"summary":"draft"}')
})
function enableSavedAnswerFixture(fixture: ReturnType<typeof selectedOrganizationFixture>, ownerId = 'actor') {
  fixture.rows.activation_readiness = [{ schema_version: 1, enabled: true, organization_id: 'B', project_id: 'project-B', engagement_id: 'engagement-B', department_id: 'content' }]
  Object.assign(fixture.rows.organization_memberships.find((row: any) => row.organization_id === 'B'), {
    department_id: 'content', role: 'contributor',
  })
  fixture.rows.engagement_services.find((row: any) => row.organization_id === 'B').service_catalog.department_id = 'content'
  const connection = fixture.rows.integration_connections.find((row: any) => row.organization_id === 'B')
  connection.integration_connection_departments.department_id = 'content'
  connection.integration_connection_engagements.department_id = 'content'
  Object.assign(fixture.rows.department_chat_conversations.find((row: any) => row.organization_id === 'B'), {
    department_id: 'content', owner_id: ownerId,
  })
}

const answerRequest = {
  action: 'answer', organization_id: 'B', project_id: 'project-B',
  engagement_id: 'engagement-B', department_id: 'content', conversation_id: 'conversation-B',
  client_request_id: '10000000-0000-4000-8000-000000000001',
  prompt: 'Explain the current evidence without creating work.', prompt_safe_for_ai: true,
  model_configuration_id: 'model-configuration-B-content', attachment_ids: [],
}

Deno.test('Workshop answer reserves and claims before provider call then atomically settles a no-proposal result', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.rows.department_chat_messages = [
    { organization_id: 'B', conversation_id: 'conversation-B', role: 'user', body: 'Earlier question', status: 'completed', sequence: 1 },
    { organization_id: 'B', conversation_id: 'conversation-B', role: 'assistant', body: 'Earlier answer', status: 'completed', sequence: 2 },
  ]
  const response = await fixture.request(answerRequest)
  assertEquals(response.status, 200)
  assertEquals(response.headers.get('content-type')?.startsWith('text/event-stream'), true)
  const streamText = await response.text()
  await Promise.all(fixture.backgroundTasks)
  assertEquals(streamText.includes('"type":"delta"'), false)
  assertEquals(streamText.includes('"type":"completed"'), true)
  const completed = fixture.rpcCalls.find(call => call.name === 'complete_workshop_chat_answer_with_budget')!
  assertEquals(completed.args.p_model_configuration_id, 'model-configuration-B-content')
  assertEquals(completed.args.p_output_text, 'Offline answer')
  assertEquals(completed.args.p_context_manifest.model_configuration_id, 'model-configuration-B-content')
  assertEquals(completed.args.p_context_manifest.selected_model_id, 'offline')
  assertEquals(completed.args.p_context_manifest.actual_model_id, 'offline')
  assertEquals(completed.args.p_context_manifest.dispatch_claim_id, 'claim-B')
  assertEquals(completed.args.p_actual_cost_microusd >= 0, true)
  assertEquals(fixture.rpcCalls.some(call => call.name.startsWith('save_department_chat_')), false)
  const providerBody = JSON.parse(String(fixture.providerRequests[0].body))
  assertEquals(providerBody.stream, undefined)
  assertEquals(providerBody.store, false)
  assertEquals(providerBody.tools, [])
  assertEquals(String(providerBody.input).includes(answerRequest.prompt), true)
  assertEquals(fixture.events.indexOf('rpc:reserve_workshop_chat_budget') < fixture.events.indexOf('rpc:claim_workshop_chat_dispatch'), true)
  assertEquals(fixture.events.indexOf('rpc:claim_workshop_chat_dispatch') < fixture.events.indexOf('provider'), true)
})

Deno.test('Workshop oversized exact history is rejected before budget or provider dispatch', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.rows.department_chat_messages = [{
    organization_id: 'B', conversation_id: 'conversation-B', role: 'user',
    body: 'x'.repeat(23900), status: 'completed', sequence: 1,
  }]
  const response = await fixture.request(answerRequest)
  assertEquals(response.status, 413)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'reserve_workshop_chat_budget'), false)
  assertEquals(fixture.providerCalls(), 0)
})

Deno.test('Workshop multibyte context obeys the provider byte limit before budget reservation', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.rows.department_chat_messages = [{
    organization_id: 'B', conversation_id: 'conversation-B', role: 'user',
    body: '漢'.repeat(7900), status: 'completed', sequence: 1,
  }]
  const response = await fixture.request(answerRequest)
  assertEquals(response.status, 413)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'reserve_workshop_chat_budget'), false)
  assertEquals(fixture.providerCalls(), 0)
})

Deno.test('P9 ordinary answer exact replay exits before fresh model validation or provider dispatch', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.setBeginReplay(true)
  const response = await fixture.request(answerRequest)
  assertEquals(response.status, 409)
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'assert_department_chat_model_dispatch'), false)
})

Deno.test('P9 ordinary answer rejects stale selected configuration before provider dispatch', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.setModelDispatchError({ code: '23514', message: 'revoked' })
  const response = await fixture.request(answerRequest)
  assertEquals(response.status, 409)
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'fail_department_chat_turn'), true)
})

Deno.test('claimed Workshop answer treats connection loss and provider failure as uncertain with no retry', async () => {
  for (const failure of ['stream-drop', 'stream-failed']) {
    const fixture = selectedOrganizationFixture()
    enableSavedAnswerFixture(fixture)
    fixture.setProviderFailure(failure)
    const response = await fixture.request({ ...answerRequest, client_request_id: crypto.randomUUID() })
    const streamText = await response.text()
    await Promise.all(fixture.backgroundTasks)
    assertEquals(streamText.includes('"type":"unknown"'), true)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'mark_workshop_chat_outcome_unknown'), true)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'complete_workshop_chat_answer_with_budget'), false)
  }
})

Deno.test('P9 deliberately shared contributor answer retains actual author and no added action authority', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture, 'owner')
  fixture.rows.department_chat_conversation_shares = [{
    organization_id: 'B', conversation_id: 'conversation-B', recipient_id: 'actor', revoked_at: null,
  }]
  const response = await fixture.request({ ...answerRequest, client_request_id: crypto.randomUUID() })
  await response.text()
  await Promise.all(fixture.backgroundTasks)
  const begin = fixture.rpcCalls.find(call => call.name === 'begin_department_chat_turn_with_attachments')!
  const complete = fixture.rpcCalls.find(call => call.name === 'complete_workshop_chat_answer_with_budget')!
  assertEquals(begin.args.p_actor_id, 'actor')
  assertEquals(complete.args.p_actor_id, 'actor')
  assertEquals(fixture.rpcCalls.some(call => call.name === 'confirm_department_chat_proposal'), false)
})
Deno.test('P9 stopping local observation does not cancel upstream durable finalization', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let pulled = false
  const upstream = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"Still working"}\n\n'))
    },
    async pull(controller) {
      if (pulled) return
      pulled = true
      await gate
      controller.enqueue(new TextEncoder().encode('data: {"type":"response.completed","response":{"output_text":"Still working","usage":{}}}\n\n'))
      controller.close()
    },
  }))
  const background: Promise<void>[] = []
  let completed = false
  let unknown = false
  const response = createDurableDepartmentChatAnswerStream(upstream, {
    complete: async () => { completed = true; return { ai_run_id: 'run' } },
    fail: async () => {},
    unknown: async () => { unknown = true },
    waitUntil: promise => background.push(promise),
  })
  const reader = response.body!.getReader()
  await reader.read()
  await reader.cancel('local stop')
  release()
  await Promise.all(background)
  assertEquals(completed, true)
  assertEquals(unknown, false)
})
Deno.test('private chat readiness reports selected model credential and price without a provider call', async () => {
  const fixture = selectedOrganizationFixture()
  const secretName = 'ANKA_OPENAI_OFFLINE_READINESS_TEST'
  const priceName = 'N6_OPENAI_MODEL_PRICING_JSON'
  const previousSecret = fixture.readinessEnv.get(secretName)
  const previousPrice = fixture.readinessEnv.get(priceName)
  fixture.rows.integration_connections.push({ id: 'private-connection-B', organization_id: 'B',
    provider: 'openai', status: 'verified', archived_at: null, secret_name: secretName,
    public_config: { model_id: 'offline' } })
  fixture.rows.context_chat_organization_models = [{ id: 'private-model-B', organization_id: 'B',
    connector_connection_id: 'private-connection-B', model_id: 'offline', revoked_at: null }]
  try {
    fixture.readinessEnv.delete(secretName); fixture.readinessEnv.delete(priceName)
    const read = async (organizationId: string, modelId: string) => {
      const response = await fixture.request({ action: 'get_context_chat_readiness',
        organization_id: organizationId, model_configuration_id: modelId })
      assertEquals(response.status, 200)
      return (await response.json()).data
    }
    assertEquals((await read('B', 'private-model-B')).model_status, 'credential_unavailable')
    fixture.readinessEnv.set(secretName, 'offline-fixture-only')
    assertEquals((await read('B', 'private-model-B')).model_status, 'price_unavailable')
    fixture.readinessEnv.set(priceName, JSON.stringify([{ model_id: 'offline', provider: 'openai',
      verified_at: new Date().toISOString(), source_url: 'https://developers.openai.com/api/docs/pricing',
      input_usd_per_million: 1, cached_input_usd_per_million: 1,
      cache_write_usd_per_million: 1, output_usd_per_million: 1 }]))
    const ready = await read('B', 'private-model-B')
    assertEquals(ready.model_status, 'configured')
    fixture.rows.integration_connection_engagements = [{ organization_id: 'B',
      connection_id: 'private-connection-B', engagement_id: 'engagement-B' }]
    assertEquals((await read('B', 'private-model-B')).model_status, 'model_unavailable')
    fixture.rows.integration_connection_engagements = []
    fixture.rows.integration_connection_departments = [{ organization_id: 'B',
      connection_id: 'private-connection-B', department_id: 'design' }]
    assertEquals((await read('B', 'private-model-B')).model_status, 'model_unavailable')
    fixture.rows.integration_connection_departments = []
    const privateConnection = fixture.rows.integration_connections.find(row => row.id === 'private-connection-B')
    privateConnection.public_config = { model_id: 'different-model' }
    assertEquals((await read('B', 'private-model-B')).model_status, 'model_unavailable')
    privateConnection.public_config = { model_id: 'offline' }
    assertEquals(ready.paid_execution_enabled, false)
    assertEquals(ready.spend_tracking_configured, false)
    assertEquals((await read('A', 'private-model-B')).model_status, 'model_unavailable')
    assertEquals(fixture.providerCalls(), 0)
  } finally {
    if (previousSecret === undefined) fixture.readinessEnv.delete(secretName)
    else fixture.readinessEnv.set(secretName, previousSecret)
    if (previousPrice === undefined) fixture.readinessEnv.delete(priceName)
    else fixture.readinessEnv.set(priceName, previousPrice)
  }
})

Deno.test('atomic engagement first Send uses authenticated scope once and replay never dispatches', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.setBeginReplay(true)
  const response = await fixture.request({ ...answerRequest, start_new: true, actor_id: 'forged', owner_id: 'forged' })
  assertEquals(response.status, 409)
  const reservations = fixture.rpcCalls.filter(call => call.name === 'start_engagement_chat_turn')
  assertEquals(reservations.length, 1)
  assertEquals(reservations[0].args.p_actor_id, 'actor')
  assertEquals(reservations[0].args.p_organization_id, 'B')
  assertEquals(reservations[0].args.p_project_id, 'project-B')
  assertEquals(reservations[0].args.p_attachment_ids, undefined)
  assertEquals(fixture.rpcCalls.some(call => call.name === 'begin_department_chat_turn_with_attachments' || call.name === 'assert_department_chat_model_dispatch'), false)
  assertEquals(fixture.providerCalls(), 0)
})
Deno.test('atomic engagement first Send rejects inherited files sources and foreign project before reservation', async () => {
  for (const fields of [{ attachment_ids: ['10000000-0000-4000-8000-000000000001'] }, { selected_artifact_version_ids: ['10000000-0000-4000-8000-000000000001'] }, { project_id: 'project-A' }, { action: 'propose_work_item' }, { prompt: 'x'.repeat(8001) }, { attachment_ids: 'unscoped' }]) {
    const fixture = selectedOrganizationFixture()
    enableSavedAnswerFixture(fixture)
    const response = await fixture.request({ ...answerRequest, start_new: true, ...fields })
    assertEquals(response.status >= 400, true)
    assertEquals(fixture.rpcCalls.some(call => call.name === 'start_engagement_chat_turn'), false)
    assertEquals(fixture.providerCalls(), 0)
  }
})

Deno.test('atomic first Send reports only confirmed no-reservation errors as safe to correct', async () => {
 for (const code of ['42501','42883','23505','']) {
  const fixture = selectedOrganizationFixture(); enableSavedAnswerFixture(fixture)
  fixture.setBeginError({ code, message: 'Reservation denied or response unavailable' })
  const response = await fixture.request({ ...answerRequest, start_new: true })
  const body = await response.json()
  assertEquals(body.outcome, ['42501','42883'].includes(code) ? 'not_reserved' : code === '23505' ? 'idempotency_conflict' : undefined)
  assertEquals(fixture.providerCalls(),0)
 }
})

Deno.test('readiness uses the same supplemental validation and preserves legacy isolation', () => {
 const row = { provider: 'openai', model_id: 'gpt-6-luna', verified_at: new Date().toISOString(), source_url: 'https://developers.openai.com/api/docs/pricing', input_usd_per_million: 1, cached_input_usd_per_million: 1, cache_write_usd_per_million: 1, output_usd_per_million: 1 }
 const base = JSON.stringify([{ ...row, model_id: 'gpt-4.1' }])
 const astra = { ...row, model_id: 'gpt-6.3-astra' }
 for (const [verified_at, expected] of [[astra.verified_at,true],['2000-01-01',false]] as const) {
   const get = (name:string) => name === 'N6_OPENAI_MODEL_PRICING_JSON' ? base : JSON.stringify([{...astra,verified_at}])
   assertEquals(freshChatPriceAvailable('openai',astra.model_id,get),expected)
 }
 for (const [supplement, expected] of [[JSON.stringify([row]), true], ['{', false], [JSON.stringify([{ ...row, model_id: 'alias' }]), false]] as const) {
   const get = (name: string) => name === 'N6_OPENAI_MODEL_PRICING_JSON' ? base : supplement
   assertEquals(freshChatPriceAvailable('openai', row.model_id, get), expected)
   assertEquals(freshChatPriceAvailable('openai', 'gpt-4.1', get), true)
 }
})

for (const mode of ['off','foreign','unknown']) {
 Deno.test(`Workshop ${mode} activation blocks answer before reservation or provider`, async () => {
  const fixture=selectedOrganizationFixture(); enableSavedAnswerFixture(fixture)
  if(mode==='off') fixture.rows.activation_readiness[0].enabled=false
  if(mode==='foreign') fixture.rows.activation_readiness[0].project_id='project-A'
  if(mode==='unknown') fixture.rows.activation_readiness=[]
  const response=await fixture.request(answerRequest)
  assertEquals(response.status,503)
  assertEquals(fixture.rpcCalls.some(call=>call.name==='reserve_workshop_chat_budget'||call.name==='claim_workshop_chat_dispatch'),false)
  assertEquals(fixture.providerCalls(),0)
 })
}

Deno.test('saved first-send readback and sharing use installed profile columns; repeated recovery never dispatches', async () => {
  const fixture = selectedOrganizationFixture()
  enableSavedAnswerFixture(fixture)
  fixture.rows.profiles = [{ id: 'actor', full_name: 'Synthetic owner' }, { id: 'peer', full_name: 'Synthetic peer' }]
  fixture.rows.organization_memberships.push({ organization_id: 'B', user_id: 'peer', role: 'contributor', department_id: 'content', member_kind: 'team', status: 'active' })
  fixture.rows.department_chat_messages = [
    { id: 'saved-user', organization_id: 'B', conversation_id: 'conversation-B', role: 'user', author_id: 'actor', client_request_id: answerRequest.client_request_id, status: 'completed', sequence: 1, body: 'Synthetic question' },
    { id: 'saved-answer', organization_id: 'B', conversation_id: 'conversation-B', role: 'assistant', status: 'completed', sequence: 2, body: 'Synthetic answer' },
  ]
  const scope = { ...answerRequest, prompt: undefined }
  for (let i = 0; i < 2; i++) {
    const response = await fixture.request({ ...scope, action: 'get_conversation' })
    assertEquals(response.status, 200, await response.clone().text())
    const saved = (await response.json()).data
    assertEquals(saved.messages.length, 2)
    assertEquals(saved.messages[0].author.full_name, 'Synthetic owner')
    assertEquals(saved.messages[0].client_request_id, answerRequest.client_request_id)
    assertEquals(saved.messages[1].status, 'completed')
  }
  const shares = await fixture.request({ ...scope, action: 'list_conversation_share_candidates' })
  assertEquals(shares.status, 200, await shares.clone().text())
  assertEquals((await shares.json()).data, [{ id: 'peer', full_name: 'Synthetic peer', email: '', role: 'contributor', department_id: 'content' }])
  assertEquals(fixture.providerCalls(), 0)
  assertEquals(fixture.rpcCalls.some(call => /begin_|start_|claim_|settle_/.test(call.name)), false)
  fixture.rows.organization_memberships.find(row => row.organization_id === 'B' && row.user_id === 'actor').status = 'suspended'
  const denied = await fixture.request({ ...scope, action: 'get_conversation' })
  assertEquals(denied.status, 403)
  assertEquals(fixture.rows.department_chat_messages.length, 2)
})

Deno.test('chat spending readiness reports reconciliation before persistence without private metadata or provider calls', async () => {
  const fixture = selectedOrganizationFixture()
  for (const [status,sources] of [['prior_cycle_reconciliation_required',['design_media']],['unmeasured_cost_reconciliation_required',[]],['ready',[]]] as const) {
    fixture.rows.spend_readiness=[{spend_guard_mode:'provider_managed',spend_tracking_configured:true,spend_readiness_status:status,reconciliation_sources:sources}]
    const response=await fixture.request({action:'get_context_chat_readiness',organization_id:'B'})
    assertEquals(response.status,200)
    const data=(await response.json()).data
    assertEquals(data.spend_readiness_status,status);assertEquals(data.reconciliation_sources,sources)
    assertEquals(Object.keys(data).some(key=>/reservation|amount|cost|claim/.test(key)),false)
  }
  assertEquals(fixture.providerCalls(),0)
  assertEquals(fixture.rpcCalls.some(call=>/reserve_|claim_|begin_|append_/.test(call.name)),false)
})
Deno.test('chat spending readiness denies malformed or unapproved workflow classifications', async () => {
  const fixture=selectedOrganizationFixture()
  fixture.rows.spend_readiness=[{spend_guard_mode:'provider_managed',spend_tracking_configured:true,spend_readiness_status:'ready',reconciliation_sources:['private-job-id']}]
  const response=await fixture.request({action:'get_context_chat_readiness',organization_id:'B'})
  assertEquals(response.status,503);assertEquals(fixture.providerCalls(),0)
})
for (const newChat of [false,true]) for(const policyMode of ['guarded','usage_only']) Deno.test('Project Chat handler '+policyMode+' scopes '+(newChat?'new project':'saved conversation')+' readiness and preserves paid-off without persistence or dispatch', async () => {
  const fixture=selectedOrganizationFixture()
  fixture.rows.spend_readiness=[{spend_guard_mode:'provider_managed',spend_tracking_configured:true,spend_readiness_status:'prior_cycle_reconciliation_required',reconciliation_sources:['design_media']}]
  fixture.rows.integration_connections.push({id:'private-connection-B',organization_id:'B',provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_OFFLINE_POLICY_TEST',public_config:{model_id:'offline'}})
  fixture.rows.context_chat_organization_models=[{id:'private-model-B',organization_id:'B',connector_connection_id:'private-connection-B',model_id:'offline',revoked_at:null}]
  fixture.readinessEnv.set('ANKA_OPENAI_OFFLINE_POLICY_TEST','offline-only')
  fixture.readinessEnv.set('N6_OPENAI_MODEL_PRICING_JSON',JSON.stringify([{provider:'openai',model_id:'offline',verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,cached_input_usd_per_million:1,cache_write_usd_per_million:1,output_usd_per_million:1}]))
  fixture.rows.project_chat_spend_policy=[{mode:policyMode}]
  fixture.rows.project_chat_allowance=[{status:'available',cap_microusd:1000000,remaining_microusd:1000000,expires_at:new Date(Date.now()+3600000).toISOString(),historical_costs_unresolved:true,private_hold_id:'discard'}]
  const response=await fixture.request({action:'get_context_chat_readiness',project_chat_spend_policy:'usage_only',organization_id:'B',model_configuration_id:'private-model-B',...(newChat?{project_id:'project-B'}:{conversation_id:'owned-project-conversation-B'})})
  assertEquals(response.status,200)
  const data=(await response.json()).data
  assertEquals(data.spend_readiness_status,'ready');assertEquals(data.paid_execution_enabled,false)
  if(policyMode==='usage_only'){
    assertEquals(data.project_chat_spend_policy,'usage_only');assertEquals(data.unresolved_charges,true)
    assertEquals(fixture.rpcCalls.some(call=>/read_(new_)?project_chat_allowance/.test(call.name)),false)
    assertEquals(fixture.providerCalls(),0);assertEquals(data.paid_execution_enabled,false)
    return
  }
  assertEquals(data.prospective_allowance.historical_costs_unresolved,true)
  assertEquals('private_hold_id' in data.prospective_allowance,false)
  const scoped=fixture.rpcCalls.find(call=>call.name===(newChat?'read_new_project_chat_allowance':'read_project_chat_allowance'))!
  assertEquals(scoped.args,{p_org:'B',p_actor:'actor',...(newChat?{p_project:'project-B'}:{p_conversation:'owned-project-conversation-B'}),p_model:'private-model-B',p_cost:29120})
  assertEquals(fixture.providerCalls(),0)
  assertEquals(fixture.rpcCalls.some(call=>/reserve_|claim_|begin_|append_|apply_project/.test(call.name)),false)
})

Deno.test('saved context recovery DTO includes authoritative conversation identity under actual message projection without leaking cross-scope rows',async()=>{
 const fixture=selectedOrganizationFixture({projectMessageProjection:true});
 const conversation='b1000000-0000-4000-8000-000000000001',other='b1000000-0000-4000-8000-000000000002';
 const message='b2000000-0000-4000-8000-000000000001',request='b3000000-0000-4000-8000-000000000001';
 fixture.rows.department_chat_conversations.push({id:conversation,organization_id:'B',owner_id:'actor',context_kind:'project_team',project_id:'project-B',department_id:null,engagement_id:null,state:'active'});
 fixture.rows.department_chat_messages=[
  {id:message,organization_id:'B',conversation_id:conversation,owner_id:'actor',author_id:'actor',role:'user',status:'completed',client_request_id:request,sequence:1,body:'Synthetic saved turn'},
  {id:'foreign-conversation',organization_id:'B',conversation_id:other,author_id:'actor',role:'user',status:'completed',client_request_id:request,sequence:1},
  {id:'foreign-organization',organization_id:'A',conversation_id:conversation,author_id:'actor',role:'user',status:'completed',client_request_id:request,sequence:1},
 ];
 const response=await fixture.request({action:'get_context_conversation',organization_id:'B',conversation_id:conversation});
 assertEquals(response.status,200);
 const data=(await response.json()).data;
 assertEquals(data.messages.length,1);assertEquals(data.conversation.id,conversation);assertEquals(data.conversation.owner_id,'actor');
 const human=data.messages[0];
 assertEquals(human.conversation_id,data.conversation.id);
 assertEquals(human.id,message);assertEquals(human.client_request_id,request);assertEquals(human.author_id,'actor');assertEquals(human.role,'user');
 assertEquals('owner_id' in human,false);assertEquals('organization_id' in human,false);
 assertEquals(fixture.providerCalls(),0);assertEquals(fixture.rpcCalls.length,0);
 const original=JSON.stringify(fixture.rows.department_chat_messages);
 fixture.rows.department_chat_conversations.find(row=>row.id===conversation).owner_id='other-owner';
 const denied=await fixture.request({action:'get_context_conversation',organization_id:'B',conversation_id:conversation});
 assertEquals(denied.status,404);assertEquals(JSON.stringify(fixture.rows.department_chat_messages),original);
});
