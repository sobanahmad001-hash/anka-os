import {validEnvelope} from '../_shared/reelStudio.js'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { ATTACHMENT_LIMITS, inspectDepartmentChatAttachment } from '../_shared/departmentChatAttachments.ts'
import { imageOutput } from '../_shared/designImageOutput.ts'
import { mediaRequestIdentity } from '../_shared/designMediaCost.js'
import { requireSelectedSourceConsent } from '../_shared/designMediaSelection.js'
import { buildLineupInput } from '../_shared/designModelLineup.js'
import * as mediaExecution from '../design-workshop/mediaExecution.ts'
import { prepareMediaRequest } from '../design-workshop/mediaRequests.ts'
import { privateAnimationSources } from '../design-workshop/privateAnimationSources.ts'

// The project-only role may use this broker, never the general Design Workshop.
// Create a new service client per request; its organization comes only from the scoped RPC.
type Json = Record<string, any>
type Admin = {
  organizationId?: string
  storage: { from: (bucket: string) => Json }
  auth: { getUser: (jwt: string) => PromiseLike<{data: {user: Json | null}, error: unknown}> }
  rpc: (name: string, args: Json) => PromiseLike<{data: any, error: {code?: string} | null}>
}
type MediaAction = (admin: Admin, input: Json, actor: string) => Promise<Json>
type Media = {
  pinnedMediaCredential: (admin: Admin, request: Json) => Promise<string>
  generateMedia: (admin: Admin, input: Json, actor: string, deps?: Json) => Promise<Json>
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
const maxBase64 = 4 * Math.ceil(ATTACHMENT_LIMITS.fileBytes / 3)
const privateBucket = 'design-private-attachments'
const attachmentError = () => response({error: 'Use a valid PNG or JPEG up to 5 MiB, 4,096 pixels per side and 16 megapixels.'}, 422)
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

function validReference(reference: Json) {
  return exact(reference, ['id','checksum','consent']) && uuid(reference.id) &&
    checksum(reference.checksum) && reference.consent === true
}

function validBody(body: Json) {
  if (!uuid(body?.project_id)) return false
  const only = (...keys: string[]) => exact(body, ['action', 'project_id', ...keys])
  switch (body.action) {
    case 'list': return only()
    case 'attach':
      return only('request_id', 'mime_type', 'checksum', 'base64') && uuid(body.request_id) &&
        ['image/png','image/jpeg'].includes(body.mime_type) && checksum(body.checksum) &&
        typeof body.base64 === 'string' && body.base64.length > 0 && body.base64.length <= maxBase64
    case 'original':
    case 'refresh': return only('job_id') && uuid(body.job_id)
    case 'save_reel':
      return only('request_id', 'title', 'frames') && uuid(body.request_id) &&
        typeof body.title === 'string' && body.title.trim().length > 0 &&
        body.title.length <= 180 && (validFrames(body.frames) || (validEnvelope(body.frames) &&
          (!body.frames[0].sources.length || validFrames(body.frames[0].sources))))
    case 'quote':
    case 'generate':
      return only('operation_id', 'kind', 'aspect', 'prompt', ...(body.action === 'generate' ? ['cost_microusd'] : []),
        ...(body.reference === undefined ? [] : ['reference'])) &&
        (body.reference === undefined || validReference(body.reference)) &&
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
    if (size > maxBase64 + 16384) return null
    text += decoder.decode(part, {stream: true})
  }
  const parsed = JSON.parse(text + decoder.decode())
  if (size > 16384 && parsed?.action !== 'attach' && !(size<=40960 && parsed?.action==='save_reel' && parsed.frames?.[0]?.studio)) return null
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

function matchesReference(inputs: Json[], reference?: Json) {
  if (!Array.isArray(inputs)) return false
  if (!reference) return inputs.length === 0
  if (inputs.length !== 1) return false
  try {
    requireSelectedSourceConsent(inputs[0], {
      kind: 'private_attachment', id: reference.id, checksum: reference.checksum,
    }, 'higgsfield')
    return true
  } catch { return false }
}

function verifiedSelection(data: Json, body: Json) {
  const q = data.quote, r = q?.request, s = r?.settings
  const guided = body.reference !== undefined
  if (data.operation_key !== body.operation_id || !uuid(data.creative_brief_id) || !uuid(q?.id) ||
      q.price_basis !== 'verified' || !checksum(q.request_checksum) || !(Date.parse(q.valid_until) > Date.now()) ||
      !price(q.total_max_charge_microusd) || q.total_max_charge_microusd !== body.cost_microusd ||
      r?.organization_id !== data.org || r.context?.kind !== 'private' || !uuid(r.context.id) ||
      r.provider !== 'higgsfield' || r.output_count !== 1 ||
      !matchesReference(r.input_versions, body.reference) ||
      s?.aspect_ratio !== body.aspect || s.resolution !== '720p') return false
  if (body.kind === 'image') {
    return r.model_id === (guided ? 'higgsfield-ai/soul/v2/image-to-image' : 'higgsfield-ai/soul/v2/standard') &&
      exact(s, ['resolution','aspect_ratio','enhance_prompt']) && s.enhance_prompt === guided
  }
  return r.model_id === (guided ? 'alibaba/wan-3.0/image-to-video' : 'alibaba/wan-3.0/text-to-video') &&
    exact(s, ['duration','resolution','aspect_ratio','generate_audio','enable_thinking']) &&
    s.duration === 5 && s.generate_audio === false && s.enable_thinking === false
}

function outputFields({id, mime_type, checksum, byte_length}: Json) {
  return {id, mime_type, checksum, byte_length}
}
function listResult(data: Json, paid: boolean) {
  const enabled = data.enabled === true
  const available_kinds = enabled && (paid || data.test_authorized === true) && Array.isArray(data.available_kinds)
    ? ['image','video'].filter(kind => data.available_kinds.includes(kind)) : []
  const remaining = data.remaining_microusd
  const remaining_microusd = enabled && Number.isSafeInteger(remaining) && remaining > 0 ? remaining : 0
  return response({
    enabled, available_kinds, remaining_microusd,
    ...(data.test_authorized === true && data.budgeted_repeats === true ? {direct_generation:true} : {}),
    can_generate: data.can_generate === true && remaining_microusd > 0 && available_kinds.length > 0,
    jobs: enabled ? data.jobs.map(({id, kind, aspect, prompt, status, created_at, outputs}: Json) =>
      ({id, kind, aspect, prompt, status, created_at, outputs: (outputs || []).map(outputFields)})) : [],
    reels: enabled ? data.reels.map(({id, title, frames}: Json) =>
      ({id, title, frames, format: 'reel', delay_ms: 1000})) : [],
  })
}

async function decodeAttachment(body: Json) {
  const binary = atob(body.base64)
  if (binary.length > ATTACHMENT_LIMITS.fileBytes || btoa(binary) !== body.base64) return null
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const image = await imageOutput(bytes, body.mime_type)
  if (image.checksum !== body.checksum) return null
  const checked = inspectDepartmentChatAttachment(bytes, body.mime_type)
  return checked.verifiedMime === body.mime_type && checked.extractionKind === 'reference_only' ? bytes : null
}

// All path components are returned by the authorized project lookup or verified Auth identity.
function originalPath(org: string, actor: string, conversation: string, id: string) {
  return [org, actor, conversation, id, 'original'].join('/')
}

async function verifyStored(store: Json, path: string, mime: string, hash: string, length?: number) {
  const {data: file, error} = await store.download(path)
  if (error || !file || file.type.split(';')[0].toLowerCase() !== mime ||
      file.size < 12 || file.size > ATTACHMENT_LIMITS.fileBytes ||
      (length !== undefined && length !== file.size)) throw Error('Reference unavailable')
  const image = await imageOutput(new Uint8Array(await file.arrayBuffer()), mime)
  if (image.checksum !== hash) throw Error('Reference changed')
}

async function attach(admin: Admin, actor: string, body: Json) {
  const bytes = await decodeAttachment(body).catch(() => null)
  if (!bytes) return attachmentError()
  const {project_id, request_id, mime_type, checksum} = body
  const metadata = {project_id, request_id, mime_type, checksum, byte_length: bytes.length}
  const reserved = await admin.rpc('project_designer_media', {
    p_actor: actor, p_input: {action: 'attach', ...metadata},
  })
  if (reserved.error?.code === '42501') return denied()
  const row = reserved.data
  if (reserved.error || !uuid(row?.org) || !uuid(row.conversation_id) || row.id !== request_id.toLowerCase()) {
    return response({error: 'Could not reserve this project image. Try the same attachment again.'}, 409)
  }
  const store = admin.storage.from(privateBucket)
  const path = originalPath(row.org, actor, row.conversation_id, row.id)
  // An interrupted upload may already exist. Only identical bytes can complete this reservation.
  if (row.status !== 'ready') await store.upload(path, bytes, {contentType: mime_type, upsert: false})
  await verifyStored(store, path, mime_type, checksum, bytes.length)
  const completed = await admin.rpc('project_designer_media', {
    p_actor: actor, p_input: {action: 'finish_attach', ...metadata, attachment_id: row.id},
  })
  if (completed.error?.code === '42501') return denied()
  if (completed.error || completed.data?.id !== row.id || completed.data.checksum !== checksum) {
    return response({error: 'Could not confirm this project image. Try the same attachment again.'}, 409)
  }
  return response({id: row.id, checksum})
}

// Called only after prepareMediaRequest has checked the frozen brief and exact request identity.
// Nothing is shared with the provider during upload, quote or recovery.
async function privateReferenceUrl(admin: Admin, actor: string, selection: Json, prepared: Json) {
  if (mediaRequestIdentity(prepared) !== mediaRequestIdentity(selection)) throw Error('Request changed')
  const source = selection.input_versions[0]
  const sources = await privateAnimationSources(admin, {context: selection.context}, actor)
  const current = sources.find(item => item.id === source.id && item.checksum === source.checksum)
  if (!current) throw Error('Reference unavailable')
  requireSelectedSourceConsent(source, current, 'higgsfield')
  const store = admin.storage.from(privateBucket)
  const path = originalPath(selection.organization_id, actor, selection.context.id, current.id)
  await verifyStored(store, path, current.mime_type, current.checksum)
  const {data, error} = await store.createSignedUrl(path, 3600)
  if (error || !data?.signedUrl) throw Error('Could not authorize reference')
  const url = new URL(data.signedUrl)
  if (url.protocol !== 'https:' || url.username || url.password || data.signedUrl.length > 4096) {
    throw Error('Invalid signed reference URL')
  }
  return data.signedUrl
}

async function projectRpc(admin: Admin, actor: string, body: Json): Promise<Json | Response> {
  const {data, error} = await admin.rpc('project_designer_media', {p_actor: actor, p_input: body})
  if (error?.code === '42501') return denied()
  if (error?.code === '55000') return unavailable()
  if (error || !data) return response({error: 'Project media could not be confirmed. Refresh the project.'}, 409)
  return data
}

// Compare exact decimal strings to the accepted integer ceiling without rounding away a fraction.
function withinCeiling(usd: unknown, ceiling: number) {
  if (typeof usd !== 'string' || !/^\d{1,6}(?:\.\d{1,18})?$/.test(usd)) return false
  const [whole, fraction = ''] = usd.split('.')
  const units = BigInt(whole + fraction)
  return units > 0n && units * 1_000_000n <= BigInt(ceiling) * 10n ** BigInt(fraction.length)
}

async function checkPrice(reader: typeof fetch, credential: string, request: Json, prompt: string,
    source: string | undefined, ceiling: number) {
  if (!/^[^\s:]+:[^\s:]+$/.test(credential)) return false
  const input = request.model_id.startsWith('alibaba/')
    ? buildLineupInput(request.model_id, prompt, request.settings, 1, source)
    : {prompt: prompt.trim(), batch_size: 1, ...request.settings, ...(source ? {image_url: source} : {})}
  const result = await reader('https://api.higgsfield.ai/estimate/' + request.model_id, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {Authorization: 'Key ' + credential, 'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
  if (!result.ok || !result.body) return false
  const decoder = new TextDecoder('utf-8', {fatal: true})
  let size = 0, text = ''
  for await (const chunk of result.body) {
    size += chunk.length
    if (size > 4096) return false
    text += decoder.decode(chunk, {stream: true})
  }
  return withinCeiling(JSON.parse(text + decoder.decode())?.usd, ceiling)
}

function recovered(data: Json) {
  if (!uuid(data.job_id) || typeof data.status !== 'string') return unavailable()
  return response({id: data.job_id, status: data.status})
}

async function generate(admin: Admin, actor: string, body: Json, media: Media, paid: boolean, reader: typeof fetch) {
  // Check the exact quote without consuming the one-time slot. A replay never reaches the provider.
  const checked = await projectRpc(admin, actor, {...body, action: 'check_generate'})
  if (checked instanceof Response) return checked
  if (!uuid(checked.org)) return denied()
  if (checked.job_id != null) return recovered(checked)
  if ((!paid && checked.test_authorized !== true) || !verifiedSelection(checked, body)) return unavailable()
  const scoped = Object.assign(admin, {organizationId: checked.org as string})
  const original = checked.quote
  const selection = original.request
  const prepared = await prepareMediaRequest(scoped, {
    creative_brief_id: checked.creative_brief_id, selection,
  }, actor, !!body.reference)
  const identity = mediaRequestIdentity(selection)
  if (mediaRequestIdentity(prepared.request) !== identity) return unavailable()
  const source = body.reference ? await privateReferenceUrl(admin, actor, selection, prepared.request) : undefined
  const credential = await media.pinnedMediaCredential(admin, prepared.request)
  // Only a server-enrolled repeat grant may use the current reviewed rate
  // directly. SQL also enforces these ceilings, the cumulative cap and the
  // shared reservation under locks. The browser cannot opt into this path.
  const direct = checked.test_authorized === true && checked.budgeted_repeats === true
  if (direct) {
    if (original.total_max_charge_microusd > (body.kind === 'image' ? 3200 : 375000) ||
        !/^[^\s:]+:[^\s:]+$/.test(credential)) return unavailable()
  } else {
    const inBudget = await checkPrice(reader, credential, prepared.request, prepared.prompt,
      source, original.total_max_charge_microusd).catch(() => false)
    if (!inBudget) return response({error: 'Could not verify the current price. Nothing was submitted. Check the price again.'}, 409)
  }

  // Recheck both authorization and quote identity before the atomic claim.
  const data = await projectRpc(admin, actor, body)
  if (data instanceof Response) return data
  if (data.org !== checked.org) return denied()
  if (data.job_id != null) return recovered(data)
  if ((direct && (data.test_authorized !== true || data.budgeted_repeats !== true)) ||
      (!paid && data.test_authorized !== true) || !verifiedSelection(data, body) ||
      data.creative_brief_id !== checked.creative_brief_id || data.quote.id !== original.id ||
      data.quote.request_checksum !== original.request_checksum ||
      mediaRequestIdentity(data.quote.request) !== identity) return unavailable()
  const q = data.quote
  const {id, status} = await media.generateMedia(admin, {
    operation_key: data.operation_key, quote_id: q.id,
    creative_brief_id: data.creative_brief_id, selection: q.request,
    acceptance: {
      generate: true, quote_id: q.id, request_checksum: q.request_checksum,
      total_max_charge_microusd: q.total_max_charge_microusd,
    },
  }, actor, {
    authorizedProjectTest: checked.test_authorized === true && data.test_authorized === true,
    credential: async (current: Json) => {
      if (mediaRequestIdentity(current) !== identity || await media.pinnedMediaCredential(admin, current) !== credential) {
        throw Error('Pinned account changed')
      }
      return credential
    },
    ...(source ? {
      allowPrivateProjectReference: true,
      inputUrl: (current: Json) => {
        if (mediaRequestIdentity(current) !== identity) throw Error('Reference changed')
        return source
      },
    } : {}),
  })
  return response({id, status})
}

async function dispatch(admin: Admin, actor: string, body: Json, media: Media, paid: boolean, reader: typeof fetch) {
  if (body.action === 'attach') return await attach(admin, actor, body)
  if (!paid && ['quote','generate'].includes(body.action)) {
    const grant = await projectRpc(admin, actor, {action: 'list', project_id: body.project_id})
    if (grant instanceof Response) return grant
    if (grant.enabled !== true || grant.test_authorized !== true) return unavailable()
  }
  if (body.action === 'generate') return await generate(admin, actor, body, media, paid, reader)
  const data = await projectRpc(admin, actor, body)
  if (data instanceof Response) return data
  if (body.action === 'list') return listResult(data, paid)
  if (body.action === 'save_reel') return uuid(data.id) ? response({id: data.id}) : invalid()
  if (body.action === 'quote') {
    if (!paid && data.test_authorized !== true) return unavailable()
    const {cost_microusd, expires_at} = data
    if (!price(cost_microusd) || typeof expires_at !== 'string' || !(Date.parse(expires_at) > Date.now())) return unavailable()
    return response({cost_microusd, expires_at})
  }

  if (!uuid(data.org)) return denied()
  admin.organizationId = data.org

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

export function rejectOAuthClientsForProjectDesigner(createAdmin: () => Admin, media: Media, paid: boolean, reader: typeof fetch = fetch) {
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
      return await dispatch(admin, user.id, body, media, paid, reader)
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
