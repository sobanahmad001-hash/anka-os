import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import * as mediaExecution from '../design-workshop/mediaExecution.ts'

// The project-only role may use this broker, never the general Design Workshop.
// Create a new service client per request; its organization comes only from the scoped RPC.
type Json = Record<string, any>
type Admin = {
  organizationId?: string
  auth: { getUser: (jwt: string) => PromiseLike<{data: {user: Json | null}, error: unknown}> }
  rpc: (name: string, args: Json) => PromiseLike<{data: any, error: {code?: string} | null}>
}
type MediaAction = (admin: Admin, input: Json, actor: string) => Promise<Json>
type Media = {
  generateMedia: MediaAction
  pollMediaGeneration: MediaAction
  ingestMediaGeneration: MediaAction
  signMediaGeneration: MediaAction
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const response = (body: Json, status = 200) => Response.json(body, { status, headers: cors })
const denied = () => response({error: 'Project design access is unavailable.'}, 403)
const unavailable = () => response({error: 'Generation is unavailable. Refresh the project before retrying.'}, 409)
const invalid = () => response({error: 'Invalid project media request.'}, 400)
const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)
const checksum = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const price = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 2_000_000
const aspects = ['16:9', '9:16', '1:1']
function exact(value: Json, keys: string[]) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

const frameKeys = ['job_id', 'output_id', 'checksum', 'aspect', 'audio', 'fit', 'duration_ms', 'start_ms', 'caption']
function validFrames(frames: Json[]) {
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 10) return false
  const seen = new Set()
  let total = 0
  for (const f of frames) {
    if (!exact(f, frameKeys) || !uuid(f.job_id) || f.output_id !== f.job_id + ':0' ||
        seen.has(f.output_id) || !checksum(f.checksum) || !aspects.includes(f.aspect) ||
        f.aspect !== frames[0].aspect || !['preserve','silent'].includes(f.audio) ||
        f.audio !== frames[0].audio || !['cover','contain'].includes(f.fit) ||
        !Number.isInteger(f.duration_ms) || f.duration_ms < 1000 || f.duration_ms > 10000 ||
        !Number.isInteger(f.start_ms) || f.start_ms < 0 || f.start_ms > 300000 ||
        typeof f.caption !== 'string' || f.caption.length > 120) return false
    seen.add(f.output_id)
    total += f.duration_ms
  }
  return total <= 60000
}

function validBody(body: Json) {
  if (!uuid(body?.project_id)) return false
  const only = (...keys: string[]) => exact(body, ['action', 'project_id', ...keys])
  switch (body.action) {
    case 'list': return only()
    case 'original':
    case 'refresh': return only('job_id') && uuid(body.job_id)
    case 'save_reel':
      return only('request_id', 'title', 'frames') && uuid(body.request_id) &&
        typeof body.title === 'string' && body.title.trim().length > 0 &&
        body.title.length <= 180 && validFrames(body.frames)
    case 'quote':
    case 'generate':
      return only('operation_id', 'kind', 'aspect', 'prompt', ...(body.action === 'generate' ? ['cost_microusd'] : [])) &&
        uuid(body.operation_id) && ['image','video'].includes(body.kind) &&
        aspects.includes(body.aspect) && !(body.kind === 'video' && body.aspect === '1:1') &&
        typeof body.prompt === 'string' && body.prompt.trim().length > 0 && body.prompt.length <= 2000 &&
        (body.action === 'quote' || price(body.cost_microusd))
    default: return false
  }
}

async function readBody(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !req.body) return null
  const decoder = new TextDecoder('utf-8', {fatal: true})
  let text = '', size = 0
  for await (const part of req.body) {
    size += part.byteLength
    if (size > 16384) return null
    text += decoder.decode(part, {stream: true})
  }
  const parsed = JSON.parse(text + decoder.decode())
  return validBody(parsed) ? parsed : null
}

// These fields are read only after Supabase Auth verifies this exact bearer token.
function projectClaims(jwt: string, user: Json) {
  try {
    const encoded = jwt.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
    const claims = JSON.parse(atob(encoded))
    return uuid(user.id) && claims.sub === user.id && claims.role === 'anka_design_only' &&
      claims.app_metadata?.workspace_scope === 'design' && user.app_metadata?.workspace_scope === 'design' &&
      !Object.hasOwn(claims, 'client_id')
  } catch { return false }
}

function verifiedSelection(data: Json, body: Json) {
  const q = data.quote, r = q?.request, s = r?.settings
  if (data.operation_key !== body.operation_id || !uuid(data.creative_brief_id) || !uuid(q?.id) ||
      q.price_basis !== 'verified' || !checksum(q.request_checksum) || !(Date.parse(q.valid_until) > Date.now()) ||
      !price(q.total_max_charge_microusd) || q.total_max_charge_microusd !== body.cost_microusd ||
      r?.organization_id !== data.org || r.context?.kind !== 'private' || !uuid(r.context.id) ||
      r.provider !== 'higgsfield' || r.output_count !== 1 ||
      !Array.isArray(r.input_versions) || r.input_versions.length !== 0 ||
      s?.aspect_ratio !== body.aspect || s.resolution !== '720p') return false
  if (body.kind === 'image') {
    return r.model_id === 'higgsfield-ai/soul/v2/standard' &&
      exact(s, ['resolution','aspect_ratio','enhance_prompt']) && s.enhance_prompt === false
  }
  return r.model_id === 'alibaba/wan-3.0/text-to-video' &&
    exact(s, ['duration','resolution','aspect_ratio','generate_audio','enable_thinking']) &&
    s.duration === 5 && s.generate_audio === false && s.enable_thinking === false
}

function outputFields({id, mime_type, checksum, byte_length}: Json) {
  return {id, mime_type, checksum, byte_length}
}
function listResult(data: Json, paid: boolean) {
  const enabled = data.enabled === true
  const available_kinds = enabled && paid && Array.isArray(data.available_kinds)
    ? ['image','video'].filter(kind => data.available_kinds.includes(kind)) : []
  const remaining = data.remaining_microusd
  const remaining_microusd = enabled && Number.isSafeInteger(remaining) && remaining > 0 ? remaining : 0
  return response({
    enabled, available_kinds, remaining_microusd,
    can_generate: data.can_generate === true && remaining_microusd > 0 && available_kinds.length > 0,
    jobs: enabled ? data.jobs.map(({id, kind, aspect, prompt, status, created_at, outputs}: Json) =>
      ({id, kind, aspect, prompt, status, created_at, outputs: (outputs || []).map(outputFields)})) : [],
    reels: enabled ? data.reels.map(({id, title, frames}: Json) =>
      ({id, title, frames, format: 'reel', delay_ms: 1000})) : [],
  })
}

async function dispatch(admin: Admin, actor: string, body: Json, media: Media, paid: boolean) {
  if (!paid && ['quote','generate'].includes(body.action)) return unavailable()
  const {data, error} = await admin.rpc('project_designer_media', {p_actor: actor, p_input: body})
  if (error?.code === '42501') return denied()
  if (error?.code === '55000') return unavailable()
  if (error || !data) return response({error: 'Project media could not be confirmed. Refresh the project.'}, 409)
  if (body.action === 'list') return listResult(data, paid)
  if (body.action === 'save_reel') return uuid(data.id) ? response({id: data.id}) : invalid()
  if (body.action === 'quote') {
    const {cost_microusd, expires_at} = data
    if (!price(cost_microusd) || typeof expires_at !== 'string' || !(Date.parse(expires_at) > Date.now())) return unavailable()
    return response({cost_microusd, expires_at})
  }

  if (!uuid(data.org)) return denied()
  admin.organizationId = data.org
  if (body.action === 'generate') {
    // An operation with a job is recovery only. Never submit it again.
    if (data.job_id != null) {
      if (!uuid(data.job_id) || typeof data.status !== 'string') return unavailable()
      return response({id: data.job_id, status: data.status})
    }
    if (!verifiedSelection(data, body)) return unavailable()
    const q = data.quote
    const {id, status} = await media.generateMedia(admin, {
      operation_key: data.operation_key, quote_id: q.id,
      creative_brief_id: data.creative_brief_id, selection: q.request,
      acceptance: {
        generate: true, quote_id: q.id, request_checksum: q.request_checksum,
        total_max_charge_microusd: q.total_max_charge_microusd,
      },
    }, actor)
    return response({id, status})
  }

  // The existing private-media helpers load by organization + actor + operation, never by raw job ID.
  if (data.job_id !== body.job_id || !uuid(data.operation_key)) return denied()
  const operation = {operation_key: data.operation_key}
  if (body.action === 'refresh') {
    let job = await media.pollMediaGeneration(admin, operation, actor)
    if (job.id !== data.job_id) return denied()
    if (job.status === 'provider_completed') job = await media.ingestMediaGeneration(admin, operation, actor)
    if (job.id !== data.job_id) return denied()
    return response({id: job.id, status: job.status})
  }
  const signed = await media.signMediaGeneration(admin, operation, actor)
  if (signed.id !== data.job_id || signed.status !== 'ready') return denied()
  return response({outputs: signed.outputs.map((row: Json) => ({
    ...outputFields(row), signed_url: row.signed_url, url: row.signed_url,
  }))})
}

export function rejectOAuthClientsForProjectDesigner(createAdmin: () => Admin, media: Media, paid: boolean) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', {headers: cors})
    if (req.method !== 'POST') return response({error: 'POST required.'}, 405)
    const jwt = /^Bearer ([a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)$/i.exec(req.headers.get('authorization') || '')?.[1]
    if (!jwt) return response({error: 'Sign in to continue.'}, 401)
    try {
      const admin = createAdmin()
      const {data, error} = await admin.auth.getUser(jwt)
      const user = data?.user
      if (error || !user) return response({error: 'Sign in to continue.'}, 401)
      if (!projectClaims(jwt, user)) return denied()
      const body = await readBody(req).catch(() => null)
      if (!body) return invalid()
      return await dispatch(admin, user.id, body, media, paid)
    } catch {
      // Provider errors may contain credentials, request details or temporary URLs.
      return response({error: 'Workshop could not confirm this request. Check the project before retrying.'}, 503)
    }
  }
}

if (import.meta.main) {
  const url = Deno.env.get('SUPABASE_URL')!
  const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const createAdmin = () => createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false}})
  Deno.serve(rejectOAuthClientsForProjectDesigner(createAdmin, mediaExecution, Deno.env.get('DESIGN_VIDEO_PAID_EXECUTION_ENABLED') === 'true'))
}
