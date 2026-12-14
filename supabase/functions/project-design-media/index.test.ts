import { rejectOAuthClientsForProjectDesigner } from './index.ts'

type Json = Record<string, any>
const id = () => crypto.randomUUID()
const project_id = id(), actor = id(), org = id(), operation_id = id(), job_id = id()
const app_metadata = {workspace_scope: 'design'}
const claims = {role: 'anka_design_only', sub: actor, app_metadata}
const input = {action: 'quote', project_id, operation_id, prompt: 'Warm entryway', kind: 'image', aspect: '16:9'}
const generate = {...input, action: 'generate', cost_microusd: 3200}
const output = {id: job_id + ':0', mime_type: 'image/png', checksum: 'a'.repeat(64), byte_length: 4096}
const frame = {job_id, output_id: output.id, checksum: output.checksum, aspect: '9:16',
  audio: 'silent', fit: 'cover', duration_ms: 3000, start_ms: 0, caption: 'Welcome'}
const list = {action: 'list', project_id}

function approved(video = false) {
  const request = {
    organization_id: org, provider: 'higgsfield', output_count: 1, input_versions: [],
    context: {kind: 'private', id: id()}, connector_connection_id: id(), creative_brief_version_id: id(),
    model_id: video ? 'alibaba/wan-3.0/text-to-video' : 'higgsfield-ai/soul/v2/standard',
    settings: video
      ? {resolution: '720p', aspect_ratio: '9:16', duration: 5, generate_audio: false, enable_thinking: false}
      : {resolution: '720p', aspect_ratio: '16:9', enhance_prompt: false},
  }
  return {org, operation_key: operation_id, creative_brief_id: id(),
    quote: {id: id(), request, request_checksum: 'f'.repeat(64), price_basis: 'verified',
      valid_until: new Date(Date.now()+60000).toISOString(), total_max_charge_microusd: video ? 375000 : 3200}}
}

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw Error('Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual))
  }
}
function setup(row: Json = {}, options: Json = {}) {
  const calls: string[] = [], rpcInputs: Json[] = [], executions: Json[] = []
  const token = 'header.' + btoa(JSON.stringify({...claims, ...options.claims})).replaceAll('=', '')
    .replaceAll('/', '_').replaceAll('+', '-') + '.signature'
  const createAdmin = () => ({
    auth: {getUser: async (jwt: string) => {
      calls.push('auth')
      equal(jwt, token)
      return {data: {user: {id: actor, app_metadata: options.meta || app_metadata}}, error: options.authError}
    }},
    rpc: async (name: string, args: Json) => {
      calls.push(name)
      rpcInputs.push(args)
      return {data: row, error: options.rpcError || null}
    },
  })
  const invoke = (name: string, status: string) => async (admin: Json, body: Json, user: string) => {
    calls.push(name)
    executions.push({org: admin.organizationId, actor: user, body})
    if (options.failure) throw Error('private provider data')
    return {id: options.returnId || job_id, status, request: {private: true},
      outputs: [{...output, bucket: 'secret', path: 'private', signed_url: 'https://storage.invalid/media'}]}
  }
  const handler = rejectOAuthClientsForProjectDesigner(createAdmin, {
    generateMedia: invoke('submit', 'provider_pending'),
    pollMediaGeneration: invoke('poll', options.status || 'provider_completed'),
    ingestMediaGeneration: invoke('ingest', 'ready'), signMediaGeneration: invoke('sign', 'ready'),
  }, options.paid !== false)
  async function post(body: Json, bearer = 'Bearer ' + token) {
    const result = await handler(new Request('https://edge.invalid', {
      method: 'POST', headers: {'content-type':'application/json', authorization: bearer},
      body: JSON.stringify(body),
    }))
    equal(result.headers.get('cache-control'), 'no-store')
    return {status: result.status, data: await result.json()}
  }
  return {post, calls, rpcInputs, executions}
}

Deno.test('Supabase verifies the exact token and both design scopes before project access', async () => {
  equal((await setup().post(list, '')).status, 401)
  equal((await setup({}, {authError: true}).post(list)).status, 401)
  for (const opts of [
    {claims: {sub: id()}}, {claims: {role: 'authenticated'}}, {claims: {app_metadata: {}}},
    {meta: {}}, {claims: {client_id: 'another-app'}}, {claims: {client_id: null}},
  ]) {
    const run = setup({}, opts)
    equal((await run.post(list)).status, 403)
    equal(run.calls, ['auth'])
  }
})

Deno.test('unexpected fields and oversized inputs never reach the project RPC', async () => {
  const run = setup()
  for (const body of [
    {...list, action: 'generate_media'}, {...list, project_id: ''}, {...input, model_id: 'x'},
    {...input, org}, {...input, actor}, {...input, settings: {}}, {...input, cost_microusd: 1},
    {...input, kind: 'video', aspect: '1:1'}, {...input, prompt: 'x'.repeat(17000)},
    {...generate, cost_microusd: 2_000_001}, {...generate, cost_microusd: '3200'},
    {...generate, acceptance: {provider_prepaid: true}}, {...generate, operation_id: null},
  ]) equal((await run.post(body)).status, 400)
  equal(run.rpcInputs, [])
})

Deno.test('paid feature off blocks both kinds while retained jobs and reels remain available', async () => {
  const row = {enabled:true, can_generate:true, available_kinds:['image','video'], remaining_microusd:5000000,
    jobs:[{id:job_id, status:'ready', secret:'private', outputs:[{...output, path:'private'}]}],
    reels:[{id:id(), title:'Draft', frames:[frame]}]}
  const run = setup(row, {paid:false})
  const {data} = await run.post(list)
  equal(data.can_generate, false)
  equal(data.available_kinds, [])
  equal(data.jobs[0], {id:job_id, status:'ready', outputs:[output]})
  equal(data.reels[0].frames, [frame])
  for (const kind of ['image','video']) {
    equal((await run.post({...input, kind})).status, 409)
    equal((await run.post({...generate, kind})).status, 409)
  }
  equal(run.rpcInputs, [{p_actor:actor,p_input:list}])
  equal((await setup({...row, available_kinds:[]}).post(list)).data.can_generate, false)
  equal((await setup(row).post(list)).data.can_generate, true)
})

Deno.test('quote returns only current bounded cost and expiry without executing', async () => {
  const quote = {cost_microusd:3200, expires_at:new Date(Date.now()+60000).toISOString()}
  const run = setup({...quote, request:{private:true}})
  equal(await run.post(input), {status:200,data:quote})
  equal(run.calls, ['auth','project_designer_media'])
  for (const bad of [{cost_microusd:0},{cost_microusd:2_000_001},{expires_at:'2000-01-01'}]) {
    equal((await setup({...quote,...bad}).post(input)).status, 409)
  }
})

Deno.test('one image or five-second video uses the server-only verified selection and acceptance', async () => {
  for (const video of [false,true]) {
    const row = approved(video), q = row.quote
    const body = video ? {...generate, kind:'video', aspect:'9:16', cost_microusd:375000} : generate
    const run = setup(row)
    equal(await run.post(body), {status:200,data:{id:job_id,status:'provider_pending'}})
    equal(run.calls, ['auth','project_designer_media','submit'])
    equal(run.rpcInputs, [{p_actor:actor,p_input:body}])
    equal(run.executions, [{org,actor,body:{
      operation_key:operation_id, quote_id:q.id, creative_brief_id:row.creative_brief_id,
      selection:q.request, acceptance:{generate:true,quote_id:q.id,request_checksum:q.request_checksum,
        total_max_charge_microusd:q.total_max_charge_microusd},
    }}])
  }
})

Deno.test('a denied, mismatched, unverified or previously submitted operation cannot execute', async () => {
  const denied = setup(approved(), {rpcError:{code:'42501'}})
  equal((await denied.post(generate)).status, 403)
  equal(denied.executions, [])
  const unavailable = setup(approved(), {rpcError:{code:'55000'}})
  equal((await unavailable.post(generate)).status, 409)
  equal(unavailable.executions, [])
  const original = approved(), q = original.quote
  for (const row of [
    {...original, operation_key:id()}, {...original,org:id()},
    {...original, quote:{...q, price_basis:'estimated'}},
    {...original, quote:{...q, valid_until:'2000-01-01'}},
    {...original, quote:{...q, total_max_charge_microusd:3201}},
    ...[{model_id:'other'}, {context:{kind:'shared'}}, {output_count:2}, {input_versions:[{}]},
      {settings:{...q.request.settings,extra:true}}].map(change =>
        ({...original,quote:{...q,request:{...q.request,...change}}})),
  ]) {
    const run = setup(row)
    equal((await run.post(generate)).status, 409)
    equal(run.executions, [])
  }
  const retry = setup({org,job_id,status:'ready'})
  equal((await retry.post(generate)).data, {id:job_id,status:'ready'})
  equal(retry.executions, [])
})

Deno.test('private refresh ingests only completed jobs and original exposes only signed metadata', async () => {
  const row = {org, job_id, operation_key:id()}
  const refresh = {action:'refresh',project_id,job_id}
  const run = setup(row, {paid:false})
  equal((await run.post(refresh)).data, {id:job_id,status:'ready'})
  equal((await run.post({...refresh,action:'original'})).data,
    {outputs:[{...output,signed_url:'https://storage.invalid/media',url:'https://storage.invalid/media'}]})
  equal(run.calls, ['auth','project_designer_media','poll','ingest','auth','project_designer_media','sign'])
  for (const execution of run.executions) equal(execution, {org,actor,body:{operation_key:row.operation_key}})
  const pending = setup(row, {status:'provider_pending'})
  await pending.post(refresh)
  equal(pending.calls, ['auth','project_designer_media','poll'])
  const wrong = setup({...row,job_id:id()})
  equal((await wrong.post({...refresh,action:'original'})).status, 403)
  equal(wrong.executions, [])
  equal((await setup(row,{returnId:id()}).post(refresh)).status, 403)
})

Deno.test('reel save rejects local, duplicate, out-of-bounds or untrusted frame fields', async () => {
  const request_id = id(), body = {action:'save_reel', project_id, request_id, title:'Reel', frames:[frame]}
  const run = setup({id:request_id}, {paid:false})
  equal((await run.post(body)).data, {id:request_id})
  for (const frames of [[],[frame,frame],[{...frame,output_id:'local'}],[{...frame,start_ms:-1}],
    [{...frame,duration_ms:11000}],[{...frame,url:'https://invalid'}]]) {
    equal((await run.post({...body,frames})).status, 400)
  }
  equal(run.rpcInputs, [{p_actor:actor,p_input:body}])
})

Deno.test('provider errors are sanitized and never cause automatic resubmission', async () => {
  const run = setup(approved(), {failure:true})
  const result = await run.post(generate)
  equal(result.status, 503)
  equal(JSON.stringify(result.data).includes('private provider data'), false)
  equal(run.calls, ['auth','project_designer_media','submit'])
})
