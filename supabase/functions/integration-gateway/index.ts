import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import { OPENAI_ROUTINE_MODEL, isNewTextModelAllowed } from '../_shared/openaiModelPolicy.js'
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'

const ORGANIZATION_ID = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const PROVIDERS = new Set(['github', 'figma', 'wordpress', 'openai', 'anthropic', 'google_gemini', 'higgsfield'])
const DEPARTMENTS = new Set(['content', 'design', 'development', 'marketing'])
const LEADER_ROLES = new Set(['system_owner', 'operations_admin', 'executive'])
const SECRET_PREFIX = {
  github: 'ANKA_GITHUB_',
  figma: 'ANKA_FIGMA_',
  wordpress: 'ANKA_WORDPRESS_',
  openai: 'ANKA_OPENAI_',
  anthropic: 'ANKA_ANTHROPIC_',
  google_gemini: 'ANKA_GEMINI_',
  higgsfield: 'ANKA_HIGGSFIELD_',
} as const

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function text(value: unknown, max = 160) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

const SAFE_CONNECTION_ERROR_CODES = new Set([
  'HTTP_401', 'HTTP_403', 'HTTP_404', 'HTTP_415', 'HTTP_422', 'HTTP_429',
  'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504', 'CONNECTION_FAILED', 'TIMEOUT',
])

export function safeConnectionHealthObservations(connectionIds: string[], events: Array<Record<string, unknown>>) {
  const visible = new Set(connectionIds)
  const latest = new Map<string, Record<string, unknown>>()
  for (const event of [...events].sort((left, right) => {
    const timeDifference = Date.parse(String(right.occurred_at || '')) - Date.parse(String(left.occurred_at || ''))
    return timeDifference || String(right.id || '').localeCompare(String(left.id || ''))
  })) {
    const connectionId = text(event.connection_id, 80)
    if (!visible.has(connectionId) || latest.has(connectionId)) continue
    const outcome = event.outcome === 'succeeded' ? 'succeeded' : event.outcome === 'failed' ? 'failed' : 'unknown'
    const rawCode = text(event.error_code, 80)
    latest.set(connectionId, {
      outcome,
      error_code: outcome === 'failed' ? (SAFE_CONNECTION_ERROR_CODES.has(rawCode) ? rawCode : 'UNKNOWN') : null,
      observed_at: text(event.occurred_at, 80) || null,
    })
  }
  return latest
}

export function currentConnectionHealthObservation(connection: Record<string, unknown>, observation?: Record<string, unknown>) {
  if (!observation?.observed_at) return null
  const observedAt = Date.parse(String(observation.observed_at))
  const changedAt = Date.parse(String(connection.updated_at || ''))
  if (!Number.isFinite(observedAt) || (Number.isFinite(changedAt) && observedAt < changedAt)) return null
  return observation
}

function safePublicConfig(provider: string, value: unknown) {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  if (provider === 'github') {
    return { owner: text(input.owner, 100), repo: text(input.repo, 100) }
  }
  if (provider === 'figma') {
    return { file_key: text(input.file_key, 160) }
  }
  if (provider === 'openai' || provider === 'anthropic' || provider === 'google_gemini') {
    return { model_id: text(input.model_id, 120) || (provider === 'openai' ? OPENAI_ROUTINE_MODEL : '') }
  }
  if (provider === 'higgsfield') return { model_id: 'bytedance/seedance-2.5/text-to-video' }
  return { username: text(input.username, 160) }
}

function safeDepartmentIds(value: unknown) {
  if (!Array.isArray(value)) throw new Error('Select at least one department')
  const departmentIds = [...new Set(value.map((item) => text(item, 40)).filter(Boolean))]
  if (!departmentIds.length || departmentIds.some((departmentId) => !DEPARTMENTS.has(departmentId))) {
    throw new Error('Select valid department access')
  }
  return departmentIds
}

function verifiedModelIds(connection: Record<string, unknown>) {
  const config = connection.public_config && typeof connection.public_config === 'object'
    ? connection.public_config as Record<string, unknown> : {}
  return [...new Set([
    text(config.model_id, 120),
    ...(Array.isArray(config.verified_model_ids)
      ? config.verified_model_ids.map(model => text(model, 120)) : []),
  ].filter(Boolean))]
}

export async function syncInitialDepartmentChatModel(
  adminClient: ReturnType<typeof createClient<any>>,
  connection: Record<string, unknown>,
  actorId: string,
  organizationId = ORGANIZATION_ID,
) {
  if (connection.provider !== 'openai') return
  const modelId = verifiedModelIds(connection)[0]
  if (!modelId) return
  const [{ data: mappings, error: mappingError }, { data: history, error: historyError }] = await Promise.all([
    adminClient.from('integration_connection_departments').select('department_id')
      .eq('connection_id', connection.id).eq('organization_id', organizationId),
    adminClient.from('department_chat_model_configurations').select('model_id, revoked_at')
      .eq('connector_connection_id', connection.id).eq('organization_id', organizationId),
  ])
  if (mappingError) throw mappingError
  if (historyError) throw historyError
  const active = (history || []).filter(configuration => !configuration.revoked_at)
  const shouldInitialize = !(history || []).length
  const verifiedModelChanged = active.some(configuration => configuration.model_id !== modelId)
  if (!shouldInitialize && !verifiedModelChanged) return
  const departmentModelIds = Object.fromEntries((mappings || [])
    .map(mapping => mapping.department_id)
    .filter(departmentId => ['content', 'design', 'marketing'].includes(departmentId))
    .map(departmentId => [departmentId, [modelId]]))
  const { error } = await adminClient.rpc('configure_department_chat_model_allowlist', {
    p_organization_id: organizationId,
    p_connector_connection_id: connection.id,
    p_actor_id: actorId,
    p_department_model_ids: departmentModelIds,
  })
  if (error) throw error
}

function validateSecretName(provider: string, value: unknown) {
  const secretName = text(value, 120)
  if (!secretName) return null
  if (!/^[A-Z][A-Z0-9_]+$/.test(secretName) || !secretName.startsWith(SECRET_PREFIX[provider as keyof typeof SECRET_PREFIX])) {
    throw new Error(`Secret name must start with ${SECRET_PREFIX[provider as keyof typeof SECRET_PREFIX]}`)
  }
  return secretName
}

function safeHttpsBaseUrl(value: unknown) {
  const raw = text(value, 500)
  if (!raw) return null
  const url = new URL(raw)
  const host = url.hostname.toLowerCase()
  const privateIpv4 = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/
  if (url.protocol !== 'https:' || url.username || url.password || host === 'localhost' || host.endsWith('.local') || privateIpv4.test(host)) {
    throw new Error('Only public HTTPS integration URLs are allowed')
  }
  url.pathname = url.pathname.replace(/\/$/, '')
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

const WORDPRESS_AUTH_CODES = new Set(['rest_not_logged_in', 'invalid_username', 'invalid_email', 'incorrect_password', 'application_passwords_disabled', 'application_passwords_disabled_for_user'])
async function wordpressAuthFailureCode(response: Response) {
  if (![401, 403].includes(response.status) || !response.headers.get('content-type')?.includes('application/json') || !response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 4096) { await reader.cancel(); return null }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    const code = JSON.parse(new TextDecoder().decode(bytes))?.code
    return typeof code === 'string' && WORDPRESS_AUTH_CODES.has(code) ? code : null
  } catch { return null } finally { reader.releaseLock() }
}

export async function testConnection(connection: Record<string, unknown>, secret: string, fetcher: typeof fetch = fetch) {
  const provider = String(connection.provider)
  const config = connection.public_config as Record<string, string>
  const startedAt = Date.now()
  let response: Response
  let summary: Record<string, unknown> = {}

  if (provider === 'github') {
    if (!config.owner || !config.repo) throw new Error('GitHub owner and repository are required')
    response = await fetcher(`https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`, {
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      summary = { repository: data.full_name, private: Boolean(data.private), default_branch: data.default_branch }
    }
  } else if (provider === 'figma') {
    if (!config.file_key) throw new Error('Figma file key is required')
    response = await fetcher(`https://api.figma.com/v1/files/${encodeURIComponent(config.file_key)}?depth=1`, {
      headers: { 'X-Figma-Token': secret },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      summary = { file_name: data.name, last_modified: data.lastModified, version: data.version }
    }
  } else if (provider === 'wordpress') {
    const baseUrl = safeHttpsBaseUrl(connection.base_url)
    if (!baseUrl || !config.username) throw new Error('WordPress URL and username are required')
    response = await fetcher(`${baseUrl}/wp-json/wp/v2/users/me?context=edit`, {
      headers: { Authorization: `Basic ${btoa(`${config.username}:${secret}`)}` },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      summary = { site: new URL(baseUrl).hostname, user_name: data.name, user_id: data.id }
    }
  } else if (provider === 'openai') {
    if (!config.model_id) throw new Error('OpenAI model ID is required')
    response = await fetcher(`https://api.openai.com/v1/models/${encodeURIComponent(config.model_id)}`, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      if (typeof data?.id !== 'string' || data.id !== config.model_id) {
        throw new Error('OpenAI model verification did not match the configured model ID')
      }
      summary = { model_id: data.id, owned_by: data.owned_by }
    }
  } else if (provider === 'anthropic') {
    if (!config.model_id) throw new Error('Anthropic model ID is required')
    response = await fetcher(`https://api.anthropic.com/v1/models/${encodeURIComponent(config.model_id)}`, {
      headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      if (typeof data?.id !== 'string' || data.id !== config.model_id) {
        throw new Error('Anthropic model verification did not match the configured model ID')
      }
      summary = { model_id: data.id }
    }
  } else if (provider === 'google_gemini') {
    if (!config.model_id || !/^[a-zA-Z0-9._-]+$/.test(config.model_id)) {
      throw new Error('Google Gemini model ID is required')
    }
    response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model_id)}`, {
      headers: { 'x-goog-api-key': secret },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      if (data?.name !== `models/${config.model_id}` ||
        !data.supportedGenerationMethods?.includes('generateContent')) {
        throw new Error('Google Gemini model cannot generate content')
      }
      summary = { model_id: config.model_id }
    }
  } else if (provider === 'higgsfield') {
    // Official read-only Soul ID listing checks the credential without
    // generating media. It does not prove access to the Seedance model.
    if (!/^[^\s:]+:[^\s:]+$/.test(secret)) throw new Error('Higgsfield key ID and secret are required')
    const [keyId, keySecret] = secret.split(':')
    response = await fetcher('https://api.higgsfield.ai/v1/custom-references/list?page=1&page_size=1', {
      method: 'GET', headers: { 'hf-api-key': keyId, 'hf-secret': keySecret },
      redirect: 'error', signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const data = await response.json()
      if (!data || !Array.isArray(data.items) || !Number.isInteger(data.page)) {
        throw new Error('Higgsfield credential check returned an invalid response')
      }
      summary = { credential_valid: true, model_access_unverified: true,
        model_id: 'bytedance/seedance-2.5/text-to-video' }
    }
  } else {
    throw new Error('Unsupported provider')
  }

  if (!response.ok) {
    const wordpressCode = provider === 'wordpress' ? await wordpressAuthFailureCode(response) : null
    throw Object.assign(new Error(`${provider} returned HTTP ${response.status}`), { code: `HTTP_${response.status}`, wordpressCode })
  }
  return { latency_ms: Date.now() - startedAt, summary }
}

export async function handleRequest(req: Request, dependencies: {
  clients?: { userClient: any; adminClient: any }
  env?: (name: string) => string | undefined
  fetcher?: typeof fetch
} = {}) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const authorization = req.headers.get('Authorization')
    if (!authorization) return json({ error: 'Authentication required' }, 401)

    const environment = dependencies.env || ((name: string) => Deno.env.get(name))
    let userClient = dependencies.clients?.userClient
    let adminClient = dependencies.clients?.adminClient
    if (!userClient || !adminClient) {
      const supabaseUrl = environment('SUPABASE_URL') ?? ''
      const publishableKey = environment('SUPABASE_ANON_KEY') ?? ''
      const secretKey = environment('SUPABASE_SERVICE_ROLE_KEY') ?? environment('SERVICE_ROLE_KEY') ?? ''
      if (!supabaseUrl || !publishableKey || !secretKey) throw new Error('Function environment is incomplete')
      userClient = createClient(supabaseUrl, publishableKey, {
        global: { headers: { Authorization: authorization } },
      })
      adminClient = createClient(supabaseUrl, secretKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    }
    const { data: { user }, error: authError } = await userClient.auth.getUser()
    if (authError || !user) return json({ error: 'Authentication required' }, 401)

    const body = await req.json()
    const action = text(body.action, 40)
    const mappingAction = ['list_workshop_mappings', 'save_workshop_mappings', 'recover_workshop_mappings'].includes(action)
    const executionAction = ['list_workshop_execution', 'save_workshop_execution', 'recover_workshop_execution'].includes(action)
    const modelScopedAction = executionAction || mappingAction || action === 'list_model_allowlist' || action === 'configure_model_allowlist'
      || action === 'configure_context_organization_models'
      || (action === 'save' && body.organization_only === true)
    const designScopedAction = (action === 'list' || action === 'test' || action === 'disable'
      || (action === 'save' && body.provider === 'higgsfield'))
      && body.organization_id !== undefined
    const organizationScopedAction = modelScopedAction || designScopedAction
    const selectedOrganizationId = organizationScopedAction ? text(body.organization_id, 80) : ORGANIZATION_ID
    if (organizationScopedAction && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(selectedOrganizationId)) {
      return json({ error: 'Selected organization is required' }, 400)
    }
    const { data: membership, error: membershipError } = await userClient
      .from('organization_memberships')
      .select('role, status, member_kind')
      .eq('organization_id', selectedOrganizationId)
      .eq('user_id', user.id)
      .single()
    if (membershipError || membership?.status !== 'active' || membership?.member_kind !== 'team') {
      return json({ error: 'Active team membership required' }, 403)
    }

    const isLeader = LEADER_ROLES.has(membership.role)

    if (executionAction) {
      if (!isLeader) return json({ error: 'Leadership access required' }, 403)
      const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
      if (!uuid(body.project_id) || !uuid(body.engagement_id) || (action !== 'list_workshop_execution' && !uuid(body.request_id))) return json({ error: 'Exact activation scope and request required' }, 400)
      if (action === 'save_workshop_execution' && (typeof body.expected_token !== 'string' || !/^[0-9a-f]{32}$/.test(body.expected_token)
        || !Array.isArray(body.selections) || body.selections.length < 1 || body.selections.length > 3
        || new Set(body.selections.map((v: any) => v?.department_id)).size !== body.selections.length
        || body.selections.some((v: any) => !['content', 'design', 'marketing'].includes(v?.department_id) || typeof v?.enabled !== 'boolean'))) return json({ error: 'Reviewed activation required' }, 400)
      const args: Record<string, unknown> = { p_organization_id: selectedOrganizationId, p_project_id: body.project_id, p_engagement_id: body.engagement_id, p_actor_id: user.id }
      if (action !== 'list_workshop_execution') args.p_request_id = body.request_id
      if (action === 'save_workshop_execution') Object.assign(args, { p_expected_token: body.expected_token, p_selections: body.selections.map(({ department_id, enabled }: { department_id: string; enabled: boolean }) => ({ department_id, enabled })) })
      const procedure = action === 'list_workshop_execution' ? 'get_workshop_execution_settings' : action === 'save_workshop_execution' ? 'save_workshop_execution_settings' : 'recover_workshop_execution_settings'
      const { data, error } = await adminClient.rpc(procedure, args)
      if (error) {
        const status = error.code === '42501' ? 403 : error.code === '40001' ? 409 : ['22023','23514','22P02'].includes(error.code) ? 400 : 503
        return json({ error: 'Activation outcome could not be confirmed. Check the original request.', code: `execution_${status}` }, status)
      }
      return json({ result: data })
    }

    if (mappingAction) {
      if (!isLeader) return json({ error: 'Leadership access required' }, 403)
      const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
      if (!uuid(body.project_id) || !uuid(body.engagement_id) || (action !== 'list_workshop_mappings' && !uuid(body.request_id))) {
        return json({ error: 'Exact project, engagement and request are required' }, 400)
      }
      if (action === 'save_workshop_mappings' && (typeof body.expected_token !== 'string' || !/^[0-9a-f]{32}$/.test(body.expected_token)
        || !Array.isArray(body.selections) || body.selections.length < 1 || body.selections.length > 30)) {
        return json({ error: 'Review the selected mappings first' }, 400)
      }
      const args: Record<string, unknown> = { p_organization_id: selectedOrganizationId,
        p_project_id: body.project_id, p_engagement_id: body.engagement_id, p_actor_id: user.id }
      if (action !== 'list_workshop_mappings') args.p_request_id = body.request_id
      if (action === 'save_workshop_mappings') Object.assign(args, { p_expected_token: body.expected_token, p_selections: body.selections })
      const procedure = action === 'list_workshop_mappings' ? 'get_workshop_model_mappings'
        : action === 'save_workshop_mappings' ? 'save_workshop_model_mappings' : 'recover_workshop_model_mappings'
      const { data, error } = await adminClient.rpc(procedure, args)
      if (error) {
        const status = error.code === '42501' ? 403 : error.code === '40001' ? 409
          : ['22023', '23514', '22P02'].includes(error.code) ? 400 : 503
        return json({ error: status === 409 ? 'Mapping review changed. Load and review again.'
          : status === 403 ? 'Current leadership and active project access required.'
          : status === 400 ? 'Reviewed mapping command is invalid or unavailable.'
          : 'Mapping outcome could not be confirmed. Check the original request.', code: `mapping_${status}` }, status)
      }
      return json({ result: data })
    }

    if (action === 'list_model_allowlist') {
      const { data, error } = await userClient.from('integration_connections')
        .select('*, integration_connection_departments(department_id)')
        .eq('organization_id', selectedOrganizationId)
        .in('provider', ['openai', 'anthropic', 'google_gemini'])
        .is('archived_at', null).order('display_name')
      if (error) throw error
      const { data: modelConfigurations, error: modelConfigurationError } = await userClient
        .from('department_chat_model_configurations')
        .select('id, department_id, connector_connection_id, model_id, display_name, is_default, revoked_at, verified_at')
        .eq('organization_id', selectedOrganizationId)
        .order('created_at', { ascending: true })
      if (modelConfigurationError) throw modelConfigurationError
      const { data: contextConfigurations, error: contextConfigurationError } = await userClient
        .from('context_chat_organization_models')
        .select('id, connector_connection_id, model_id, revoked_at, verified_at')
        .eq('organization_id', selectedOrganizationId).is('revoked_at', null)
      if (contextConfigurationError) throw contextConfigurationError
      const engagementChecks = await Promise.all((data || []).map(async (connection: { id: string }) => {
        const { data: mapping, error: mappingError } = await adminClient
          .from('integration_connection_engagements').select('connection_id')
          .eq('organization_id', selectedOrganizationId).eq('connection_id', connection.id)
          .limit(1).maybeSingle()
        if (mappingError) throw mappingError
        return { connectionId: connection.id, hasEngagement: Boolean(mapping) }
      }))
      const engagementConnectionIds = new Set(engagementChecks.filter(check => check.hasEngagement)
        .map(check => check.connectionId))
      const connections = (data || []).map((connection: Record<string, any>) => {
        const mappings = Array.isArray(connection.integration_connection_departments)
          ? connection.integration_connection_departments as Array<{ department_id: string }>
          : []
        const { integration_connection_departments: _mappings, ...publicConnection } = connection
        return {
          ...publicConnection,
          department_ids: mappings.map(mapping => mapping.department_id),
          organization_level: !engagementConnectionIds.has(connection.id) && mappings.length === 0,
          context_model_configurations: (contextConfigurations || []).filter((configuration: Record<string, unknown>) =>
            configuration.connector_connection_id === connection.id && !configuration.revoked_at && isNewTextModelAllowed(connection.provider, String(configuration.model_id))),
          verified_model_ids: connection.status === 'verified' ? verifiedModelIds(connection) : [],
          model_configurations: (modelConfigurations || []).filter((configuration: Record<string, unknown>) =>
            configuration.connector_connection_id === connection.id && !configuration.revoked_at && isNewTextModelAllowed(connection.provider, String(configuration.model_id))),
        }
      })
      return json({ organization_id: selectedOrganizationId, connections, can_manage: isLeader })
    }

    if (action === 'list') {
      const departmentId = text(body.department_id, 40)
      if (departmentId && !DEPARTMENTS.has(departmentId)) return json({ error: 'Unknown department' }, 400)
      let listQuery = userClient.from('integration_connections')
        .select('*, integration_connection_departments(department_id)')
        .eq('organization_id', selectedOrganizationId)
      if (body.include_retained !== true) listQuery = listQuery.is('archived_at', null)
      const { data, error } = await listQuery.order('provider').order('display_name')
      if (error) throw error
      const visibleConnections = (data || []).map((connection: Record<string, any>) => {
        const mappings = Array.isArray(connection.integration_connection_departments)
          ? connection.integration_connection_departments as Array<{ department_id: string }>
          : []
        const { integration_connection_departments: _mappings, ...publicConnection } = connection
        return {
          ...publicConnection,
          department_ids: mappings.map((mapping) => mapping.department_id),
          secret_configured: Boolean(connection.secret_name && environment(connection.secret_name)),
        }
      }).filter((connection: Record<string, any>) => !departmentId || connection.department_ids.includes(departmentId))
      const connectionIds: string[] = visibleConnections.map((connection: Record<string, any>) => String(connection.id))
      let engagementConnectionIds = new Set<string>()
      if (connectionIds.length) {
        const { data: engagementMappings, error: engagementMappingError } = await adminClient
          .from('integration_connection_engagements').select('connection_id')
          .eq('organization_id', selectedOrganizationId).in('connection_id', connectionIds)
        if (engagementMappingError) throw engagementMappingError
        engagementConnectionIds = new Set((engagementMappings || []).map(
          (mapping: { connection_id: string }) => String(mapping.connection_id)))
      }
      let observations = new Map<string, Record<string, unknown>>()
      if (connectionIds.length) {
        const latestEvents = await Promise.all(connectionIds.map(async connectionId => {
          const { data: event, error: eventError } = await adminClient.from('integration_events')
            .select('id, connection_id, outcome, error_code, occurred_at')
            .eq('organization_id', selectedOrganizationId).eq('connection_id', connectionId)
            .eq('operation', 'tested').order('occurred_at', { ascending: false })
            .order('id', { ascending: false }).limit(1).maybeSingle()
          return eventError ? null : event
        }))
        observations = safeConnectionHealthObservations(connectionIds, latestEvents.filter(Boolean))
      }
      return json({
        organization_id: selectedOrganizationId,
        connections: visibleConnections.map((connection: Record<string, any>) => ({
          ...(connection.archived_at || connection.status === 'disabled'
            ? { id: connection.id, organization_id: connection.organization_id, provider: connection.provider,
              display_name: connection.display_name, status: connection.status, archived_at: connection.archived_at,
              department_ids: connection.department_ids }
            : connection),
          organization_level: connection.department_ids.length === 0
            && !engagementConnectionIds.has(String(connection.id)),
          health_observation: currentConnectionHealthObservation(connection, observations.get(String(connection.id))),
        })),
        can_manage: isLeader,
      })
    }

    if (!isLeader) return json({ error: 'Leadership access required' }, 403)

    if (action === 'save') {
      const provider = text(body.provider, 40)
      if (!PROVIDERS.has(provider)) return json({ error: 'Unsupported provider' }, 400)
      const displayName = text(body.display_name, 120)
      if (!displayName) return json({ error: 'Connection name is required' }, 400)
      const secretName = validateSecretName(provider, body.secret_name)
      const organizationOnly = body.organization_only === true
      if (organizationOnly && !['openai', 'anthropic', 'google_gemini', 'higgsfield'].includes(provider)) {
        return json({ error: 'This provider cannot use an organization-only connection' }, 400)
      }
      if (provider === 'higgsfield' && !organizationOnly) {
        return json({ error: 'Higgsfield Design video requires a separate organization-only connection' }, 400)
      }
      if (organizationOnly && text(body.connection_id, 80)) {
        return json({ error: 'Create a separate organization-only connection' }, 400)
      }
      const departmentIds = organizationOnly ? [] : safeDepartmentIds(body.department_ids)
      const payload = {
        organization_id: selectedOrganizationId,
        provider,
        display_name: displayName,
        base_url: provider === 'wordpress' ? safeHttpsBaseUrl(body.base_url) : null,
        public_config: safePublicConfig(provider, body.public_config),
        secret_name: secretName,
        status: secretName && environment(secretName) ? 'configured' : 'disconnected',
        created_by: user.id,
        archived_at: null,
      }
      const connectionId = text(body.connection_id, 80)
      const query = connectionId
        ? adminClient.from('integration_connections').update(payload).eq('id', connectionId).eq('organization_id', selectedOrganizationId)
        : adminClient.from('integration_connections').insert(payload)
      const { data: connection, error } = await query.select().single()
      if (error?.code === '23505') {
        return json({ error: 'A connection with this name already exists. Existing connections are unchanged.', code: 'connection_name_conflict' }, 409)
      }
      if (error) throw error
      const { error: deleteMappingError } = await adminClient.from('integration_connection_departments')
        .delete().eq('connection_id', connection.id).eq('organization_id', selectedOrganizationId)
      if (deleteMappingError) throw deleteMappingError
      if (departmentIds.length) {
        const { error: insertMappingError } = await adminClient.from('integration_connection_departments').insert(
          departmentIds.map((departmentId) => ({
            connection_id: connection.id,
            organization_id: selectedOrganizationId,
            department_id: departmentId,
            created_by: user.id,
          })),
        )
        if (insertMappingError) throw insertMappingError
      }
      await adminClient.from('integration_events').insert({
        organization_id: selectedOrganizationId,
        connection_id: connection.id,
        actor_id: user.id,
        operation: connectionId ? 'updated' : 'created',
        outcome: 'succeeded',
        provider,
        metadata: { display_name: displayName, department_ids: departmentIds, organization_only: organizationOnly },
      })
      return json({ connection: { ...connection, department_ids: departmentIds, secret_configured: Boolean(secretName && environment(secretName)) } })
    }

    const connectionId = text(body.connection_id, 80)
    if (!connectionId) return json({ error: 'Connection ID is required' }, 400)
    const connectionOrganizationId = modelScopedAction || designScopedAction
      ? selectedOrganizationId
      : ORGANIZATION_ID
    const { data: connection, error: connectionError } = await adminClient
      .from('integration_connections').select('*')
      .eq('id', connectionId).eq('organization_id', connectionOrganizationId).is('archived_at', null).single()
    if (connectionError || !connection) return json({ error: 'Connection not found' }, 404)
    if (!PROVIDERS.has(String(connection.provider))) {
      return json({ error: 'Use the Google authorization service for this connector' }, 400)
    }

    if (action === 'disable') {
      const now = new Date().toISOString()
      const { error } = await adminClient.from('integration_connections')
        .update({ status: 'disabled', archived_at: now }).eq('id', connection.id)
      if (error) throw error
      await adminClient.from('integration_events').insert({
        organization_id: connectionOrganizationId,
        connection_id: connection.id,
        actor_id: user.id,
        operation: 'disabled',
        outcome: 'succeeded',
        provider: connection.provider,
        metadata: { display_name: connection.display_name },
      })
      return json({ success: true })
    }

    if (action === 'configure_context_organization_models') {
      if (!['openai', 'anthropic', 'google_gemini'].includes(String(connection.provider))
        || connection.status !== 'verified') {
        return json({ error: 'A verified text-model connector is required' }, 409)
      }
      if (!Array.isArray(body.model_ids) || body.model_ids.length > 20) {
        return json({ error: 'Choose up to 20 verified models' }, 400)
      }
      const verified = new Set(verifiedModelIds(connection))
      const modelIds = [...new Set((body.model_ids as unknown[]).map((value: unknown): string => text(value, 120)))]
      if (modelIds.some((modelId: string) => !modelId || !verified.has(modelId))) {
        return json({ error: 'Model selection contains an unverified model' }, 400)
      }
      const { error: configureError } = await adminClient.rpc('configure_context_chat_organization_models', {
        p_organization_id: selectedOrganizationId,
        p_connector_connection_id: connection.id,
        p_actor_id: user.id,
        p_model_ids: modelIds,
      })
      if (configureError) throw configureError
      return json({ success: true })
    }

    if (action === 'configure_model_allowlist') {
      if (!['openai', 'anthropic', 'google_gemini'].includes(String(connection.provider))
        || connection.status !== 'verified') {
        return json({ error: 'A verified text-model connector is required' }, 409)
      }
      const requested = body.department_model_ids && typeof body.department_model_ids === 'object'
        ? body.department_model_ids as Record<string, unknown> : {}
      const { data: mappings, error: mappingError } = await adminClient
        .from('integration_connection_departments').select('department_id')
        .eq('connection_id', connection.id).eq('organization_id', selectedOrganizationId)
      if (mappingError) throw mappingError
      const mappedDepartments = new Set<string>((mappings || []).map((mapping: { department_id: string }) => mapping.department_id)
        .filter((departmentId: string) => ['content', 'design', 'marketing'].includes(departmentId)))
      const verified = new Set(verifiedModelIds(connection))
      const selected: Array<{ department_id: string; model_id: string }> = []
      for (const [departmentId, values] of Object.entries(requested)) {
        if (!mappedDepartments.has(departmentId) || !Array.isArray(values)) {
          return json({ error: 'Model allowlist contains an unmapped department' }, 400)
        }
        for (const value of values) {
          const modelId = text(value, 120)
          if (!modelId || !verified.has(modelId)) {
            return json({ error: 'Model allowlist contains an unverified model' }, 400)
          }
          selected.push({ department_id: departmentId, model_id: modelId })
        }
      }
      const departmentModelIds = Object.fromEntries([...mappedDepartments].map(departmentId => [
        departmentId,
        selected.filter(entry => entry.department_id === departmentId).map(entry => entry.model_id),
      ]))
      const { error: configureError } = await adminClient.rpc('configure_department_chat_model_allowlist', {
        p_organization_id: selectedOrganizationId,
        p_connector_connection_id: connection.id,
        p_actor_id: user.id,
        p_department_model_ids: departmentModelIds,
      })
      if (configureError) throw configureError
      await adminClient.from('integration_events').insert({
        organization_id: selectedOrganizationId, connection_id: connection.id, actor_id: user.id,
        operation: 'updated', outcome: 'succeeded', provider: connection.provider,
        metadata: { change: 'department_chat_model_allowlist', departments: [...mappedDepartments] },
      })
      return json({ success: true })
    }

    if (action === 'test') {
      const providerSecret = connection.secret_name ? environment(connection.secret_name) : null
      if (!providerSecret) {
        await adminClient.from('integration_connections').update({
          status: 'disconnected', last_checked_at: new Date().toISOString(), last_check_status: 'not_configured',
        }).eq('id', connection.id).eq('organization_id', connectionOrganizationId)
        return json({ error: 'The named Edge Function secret is not configured' }, 409)
      }
      const startedAt = Date.now()
      try {
        const result = await testConnection(connection, providerSecret, dependencies.fetcher)
        await adminClient.from('integration_connections').update({
          status: 'verified', last_checked_at: new Date().toISOString(), last_check_status: 'passed',
        }).eq('id', connection.id).eq('organization_id', connectionOrganizationId)
        await syncInitialDepartmentChatModel(adminClient, connection, user.id, connectionOrganizationId)
        await adminClient.from('integration_events').insert({
          organization_id: connectionOrganizationId,
          connection_id: connection.id,
          actor_id: user.id,
          operation: 'tested',
          outcome: 'succeeded',
          provider: connection.provider,
          latency_ms: result.latency_ms,
          metadata: result.summary,
        })
        return json({ success: true, summary: result.summary, latency_ms: result.latency_ms })
      } catch (testError) {
        const code = testError && typeof testError === 'object' && 'code' in testError ? String(testError.code) : 'CONNECTION_FAILED'
        const rawWordPressCode = testError && typeof testError === 'object' && 'wordpressCode' in testError ? testError.wordpressCode : null
        const wordpressCode = connection.provider === 'wordpress' && typeof rawWordPressCode === 'string' && WORDPRESS_AUTH_CODES.has(rawWordPressCode) ? rawWordPressCode : null
        await adminClient.from('integration_connections').update({
          status: 'error', last_checked_at: new Date().toISOString(), last_check_status: 'failed',
        }).eq('id', connection.id).eq('organization_id', connectionOrganizationId)
        await adminClient.from('integration_events').insert({
          organization_id: connectionOrganizationId,
          connection_id: connection.id,
          actor_id: user.id,
          operation: 'tested',
          outcome: 'failed',
          provider: connection.provider,
          latency_ms: Date.now() - startedAt,
          error_code: code,
          metadata: wordpressCode ? { wordpress_error_code: wordpressCode } : {},
        })
        return json({ error: 'Connection test failed', code, ...(wordpressCode ? { wordpress_code: wordpressCode } : {}) }, 502)
      }
    }

    return json({ error: 'Unsupported action' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected integration gateway error'
    return json({ error: message }, 400)
  }
}

if (import.meta.main) serve(rejectOAuthClients(req => handleRequest(req)))
