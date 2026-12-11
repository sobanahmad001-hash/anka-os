// REST click-to-call adapter only. It is not a browser audio SDK.
// The separate supported embedded transport must be verified before both gates open.
const endpoint = 'https://web.callhippo.com/v1/call'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const number = /^\+[1-9][0-9]{6,14}$/
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const reply = (status, data) => Response.json(data, { status, headers })
const receipt = data => ({
  attempt_id: data.attempt_id,
  state: data.state,
  ...(data.call_sid ? { call_sid: data.call_sid } : {}),
  ...(data.activity_id ? { activity_id: data.activity_id } : {}),
})

export function createDialHandler({ env, createClient, fetchImpl = fetch }) {
  return async function handler(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') return reply(405, { error: 'POST required.' })
    const authorization = request.headers.get('authorization') || ''
    if (!/^Bearer \S+$/i.test(authorization)) return reply(401, { error: 'Sign in to Sales again.' })
    let body
    try {
      if (Number(request.headers.get('content-length')) > 8192) return reply(413, { error: 'Request too large.' })
      const text = await request.text()
      if (text.length > 8192) return reply(413, { error: 'Request too large.' })
      body = JSON.parse(text)
      if (!body || Array.isArray(body) || typeof body !== 'object' ||
          Object.keys(body).some(key => !['organization_id', 'contact_id', 'request_id'].includes(key)) ||
          !['organization_id', 'contact_id', 'request_id'].every(key => typeof body[key] === 'string' && uuid.test(body[key]))) {
        return reply(400, { error: 'Organization, contact and stable request identifiers are required.' })
      }
    } catch {
      return reply(400, { error: 'Valid JSON required.' })
    }
    const binding = env('CALLHIPPO_ORGANIZATION_ID')
    const configuration = env('CALLHIPPO_EMBED_CONFIGURATION_ID')
    const token = env('CALLHIPPO_API_TOKEN')
    if (binding !== body.organization_id) return reply(403, { error: 'Calling is not configured for this organization.' })
    if (env('CALLHIPPO_CALLING_ENABLED') !== 'true' || !configuration?.trim() || configuration.length > 200 ||
        !token || !env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) {
      return reply(503, { error: 'Supported embedded calling has not been verified and enabled.' })
    }
    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    let actor
    try {
      const { data, error } = await admin.auth.getUser(authorization.slice(7))
      if (error || !data?.user?.id) return reply(401, { error: 'Sign in to Sales again.' })
      actor = data.user.id
    } catch {
      return reply(401, { error: 'Sign in to Sales again.' })
    }
    let claim
    try {
      const { data, error } = await admin.rpc('sales_callhippo_claim', {
        org: body.organization_id, actor, target: body.contact_id,
        request_id: body.request_id, embed_configuration: configuration,
      })
      if (error || !data || !uuid.test(data.attempt_id)) throw Error('claim unavailable')
      claim = data
    } catch {
      return reply(409, { error: 'Check your agent mapping, contact access and current call before dialing.' })
    }
    if (claim.should_dispatch !== true) return reply(200, receipt(claim))

    const settle = async (state, callSid = null) => {
      const { data, error } = await admin.rpc('sales_callhippo_settle', {
        attempt_id: claim.attempt_id, actor, result_state: state, call_sid: callSid,
      })
      if (error || !data || !uuid.test(data.attempt_id)) throw Error('settlement unavailable')
      return receipt(data)
    }
    if (!number.test(claim.to_number) || !number.test(claim.from_number) ||
        typeof claim.agent_id !== 'string' || !claim.agent_id || claim.agent_id.length > 180 || /\s/.test(claim.agent_id)) {
      try { return reply(409, { ...await settle('rejected'), error: 'The verified calling configuration is incomplete.' }) }
      catch { return reply(503, { attempt_id: claim.attempt_id, state: 'uncertain', error: 'Calling configuration needs review. Do not start another call.' }) }
    }
    let acceptedSid = null
    try {
      // No retry: the provider does not document an idempotency key for this operation.
      const response = await fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', apiToken: token },
        body: JSON.stringify({ toNumber: claim.to_number, fromNumber: claim.from_number, agentId: claim.agent_id }),
      })
      const text = await response.text()
      if (!response.ok || text.length > 65536) throw Error('unconfirmed provider result')
      const payload = JSON.parse(text)
      if (payload?.success !== true || payload?.data?.status !== 'initiated' ||
          typeof payload?.data?.callSid !== 'string' || !payload.data.callSid || payload.data.callSid.length > 180) {
        throw Error('unconfirmed provider result')
      }
      acceptedSid = payload.data.callSid
      return reply(200, await settle('initiated', acceptedSid))
    } catch {
      // Includes timeouts, malformed/unknown responses and failure to persist success.
      // A dispatching/uncertain row continues to block both the user and provider agent.
      try {
        const saved = await settle('uncertain')
        return reply(202, { ...saved, ...(acceptedSid ? { call_sid: acceptedSid } : {}),
          error: 'The call result is uncertain. Check CallHippo before making another call.' })
      } catch {
        return reply(202, { attempt_id: claim.attempt_id, state: 'uncertain', ...(acceptedSid ? { call_sid: acceptedSid } : {}),
          error: 'The call result could not be saved. Check CallHippo before making another call.' })
      }
    }
  }
}
