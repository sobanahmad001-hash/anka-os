import { rejectOAuthClientsForProjectDesigner } from './index.ts'
import { generateMedia } from '../design-workshop/mediaExecution.ts'
import { requireSupportedMediaSelection } from '../_shared/designMediaSelection.js'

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
const attachment = {
  action:'attach', project_id, request_id:id(), mime_type:'image/png',
  base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  checksum:'431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460',
}
const reference = {id:attachment.request_id, checksum:attachment.checksum, consent:true}
const signUrl = 'https://storage.invalid/temporary-original'
const grant = {enabled:true, test_authorized:true, can_generate:true, remaining_microusd:5000000,
  available_kinds:['image','video'], jobs:[], reels:[]}
const frozenPrompt = 'Frozen project prompt'
const planned = {kind:'private_attachment', id:reference.id, checksum:reference.checksum,
  provider_consent:{provider:'higgsfield', source_id:reference.id, checksum:reference.checksum, allow_transfer:true}}

function approved(video = false, guided = false) {
  const request = {
    organization_id: org, provider: 'higgsfield', output_count: 1, input_versions: guided ? [planned] : [],
    prompt_checksum:'93c598be2ed364f0c983718a38833309b773a8d930bd3e414bdb0cafb63c6d0b',
    context: {kind: 'private', id: id()}, connector_connection_id: id(), creative_brief_version_id: id(),
    model_id: video ? (guided ? 'alibaba/wan-3.0/image-to-video' : 'alibaba/wan-3.0/text-to-video')
      : (guided ? 'higgsfield-ai/soul/v2/image-to-image' : 'higgsfield-ai/soul/v2/standard'),
    settings: video
      ? {resolution: '720p', aspect_ratio: '9:16', duration: 5, generate_audio: false, enable_thinking: false}
      : {resolution: '720p', aspect_ratio: '16:9', enhance_prompt: guided},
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
  const estimates: Json[] = [], storage: Json[] = [], submissions: Json[] = []
  const token = 'header.' + btoa(JSON.stringify({...claims, ...options.claims})).replaceAll('=', '')
    .replaceAll('/', '_').replaceAll('+', '-') + '.signature'
  const createAdmin = () => ({
    storage: {from: (bucket:string) => ({
      upload: async (path:string, bytes:Uint8Array, config:Json) => {
        storage.push({action:'upload', bucket, path, size:bytes.byteLength, ...config})
        return {error:options.alreadyExists ? {status:409} : null}
      },
      download: async (path:string) => {
        storage.push({action:'download',bucket,path})
        const bytes = Uint8Array.from(atob(options.stored || attachment.base64), c=>c.charCodeAt(0))
        if (options.tamper) bytes[12] ^= 1
        return {data:new Blob([bytes],{type:options.mime || attachment.mime_type}),error:null}
      },
      createSignedUrl: async (path:string, ttl:number) => {
        storage.push({action:'sign',bucket,path,ttl})
        return {data:{signedUrl:signUrl},error:null}
      },
    })},
    auth: {getUser: async (jwt: string) => {
      calls.push('auth')
      equal(jwt, token)
      return {data: {user: {id: actor, app_metadata: options.meta || app_metadata}}, error: options.authError}
    }},
    rpc: async (name: string, args: Json) => {
      calls.push(name)
      const request = row.quote?.request
      if (name === 'prepare_design_media_request') return {data:{request, creative_brief_id:row.creative_brief_id,
        prompt:options.prompt || frozenPrompt}, error:null}
      if (name === 'read_design_private_attachments') return {data:options.sources || [{
        organization_id:org,owner_id:actor,conversation_id:request.context.id,id:reference.id,expected_sha256:reference.checksum,
        declared_bytes:68,verified_mime:'image/png',status:'ready',extraction_kind:'reference_only',
      }],error:null}
      if (name === 'claim_design_media_generation') {
        equal(args.p_actor,actor)
        equal(args.p_quote,row.quote.id)
        equal(args.p_request,request)
        return {data:{id:job_id,claim_id:id(),request},error:null}
      }
      if (name === 'record_design_media_generation') return {data:{id:job_id,status:args.p_state,request},error:null}
      rpcInputs.push(args)
      const action = args.p_input.action
      const data = action === 'list' ? options.grant || row :
        action === 'finish_attach' ? options.finished || {id:row.id,checksum:reference.checksum} :
        action === 'generate' ? options.accepted || row : row
      return {data, error: options.rpcError || null}
    },
  })
  const invoke = (name: string, status: string) => async (admin: Json, body: Json, user: string) => {
    calls.push(name)
    executions.push({org: admin.organizationId, actor: user, body})
    if (options.failure) throw Error('private provider data')
    return {id: options.returnId || job_id, status, request: {private: true},
      outputs: [{...output, bucket: 'secret', path: 'private', signed_url: 'https://storage.invalid/media'}]}
  }
  const submit = (params:Json) => {
    submissions.push(params)
    return {state:'pending'}
  }
  const handler = rejectOAuthClientsForProjectDesigner(createAdmin, {
    pinnedMediaCredential: async () => 'fixture:only',
    generateMedia: options.realExecution ? (admin, body, user, deps) =>
      generateMedia(admin, body, user, {...deps, adapter:{
        submitImage: submit, submitGuidedImage:submit,
        submitLineup: (model:string, prompt:string, settings:Json, count:number, source?:string) =>
          submit({model, prompt, settings, count, source}),
      }}) : invoke('submit', 'provider_pending'),
    pollMediaGeneration: invoke('poll', options.status || 'provider_completed'),
    ingestMediaGeneration: invoke('ingest', 'ready'), signMediaGeneration: invoke('sign', 'ready'),
  }, options.paid !== false, async (url, config) => {
    calls.push('estimate')
    equal(config?.method, 'POST')
    equal(config?.redirect, 'error')
    equal(new Headers(config?.headers).get('Authorization'), 'Key fixture:only')
    estimates.push({url:String(url), input:JSON.parse(String(config?.body))})
    if (options.networkError) throw Error('private provider details')
    return Response.json({usd:options.estimate ?? '0.0032'}, {status:options.estimateStatus || 200})
  })
  async function post(body: Json, bearer = 'Bearer ' + token) {
    const result = await handler(new Request('https://edge.invalid', {
      method: 'POST', headers: {'content-type':'application/json', authorization: bearer},
      body: JSON.stringify(body),
    }))
    equal(result.headers.get('cache-control'), 'no-store')
    return {status: result.status, data: await result.json()}
  }
  return {post, calls, rpcInputs, executions, estimates, storage, submissions}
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
  equal(run.rpcInputs, Array(5).fill({p_actor:actor,p_input:list}))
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
    equal(run.calls, ['auth','project_designer_media','prepare_design_media_request','estimate','project_designer_media','submit'])
    equal(run.rpcInputs, [{p_actor:actor,p_input:{...body,action:'check_generate'}},{p_actor:actor,p_input:body}])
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

Deno.test('studio recipes validate every layer and retained source before the project RPC', async()=>{
  const original={...frame,duration_ms:1000,fit:'contain',caption:''}
  const l={kind:'media',from:0,to:10,trim:0,x:50,y:50,size:100,x2:50,y2:50,size2:100,volume:0,opacity:100,
    animation:'fade',mask:'rounded',fit:'cover',text:'Scene',ref:original.output_id,color:'#ffffff',fill:'none'}
  const studio={version:1,aspect:'9:16',duration:10,background:'#102329',layers:[l]}
  const body={action:'save_reel',project_id,request_id:id(),title:'Studio',frames:[{studio,sources:[original]}]}
  const run=setup({id:body.request_id},{paid:false})
  equal((await run.post(body)).data,{id:body.request_id})
  for(const change of [{ref:'https://invalid'},{from:-1},{volume:150},{url:'https://invalid'}]){
    const frames=[{studio:{...studio,layers:[{...l,...change}]},sources:[original]}]
    equal((await run.post({...body,frames})).status,400)
  }
  for(const sources of [[],[{...original,checksum:'bad'}],[{...original,signed_url:'https://invalid'}]]){
    equal((await run.post({...body,frames:[{studio,sources}]})).status,400)
  }
  equal(run.rpcInputs,[{p_actor:actor,p_input:body}])
})

Deno.test('provider errors are sanitized and never cause automatic resubmission', async () => {
  const run = setup(approved(), {failure:true})
  const result = await run.post(generate)
  equal(result.status, 503)
  equal(JSON.stringify(result.data).includes('private provider data'), false)
  equal(run.calls, ['auth','project_designer_media','prepare_design_media_request','estimate','project_designer_media','submit'])
})

Deno.test('private uploads reserve metadata only, verify immutable bytes and return no storage information', async () => {
  const jpeg = {...attachment, mime_type:'image/jpeg',
    checksum:'5fd3bc76dc9268dac560ea1573dc88acae72ef69ab8fd729a4be8ab9cf29f048',
    base64:'/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z'}
  for (const a of [attachment, jpeg]) {
    const row = {org,conversation_id:id(),id:a.request_id}
    const receipt = {id:row.id,checksum:a.checksum}
    const run = setup(row, {paid:false, mime:a.mime_type, stored:a.base64, finished:receipt, alreadyExists:true})
    equal(await run.post(a), {status:200,data:receipt})
    const metadata = {project_id,request_id:a.request_id,mime_type:a.mime_type,
      checksum:a.checksum,byte_length:atob(a.base64).length}
    equal(run.rpcInputs, [
      {p_actor:actor,p_input:{action:'attach',...metadata}},
      {p_actor:actor,p_input:{action:'finish_attach',...metadata,attachment_id:row.id}},
    ])
    const path = [org,actor,row.conversation_id,row.id,'original'].join('/'), bucket = 'design-private-attachments'
    equal(run.storage, [
      {action:'upload',bucket,path,size:metadata.byte_length,contentType:a.mime_type,upsert:false},
      {action:'download',bucket,path},
    ])
    equal(run.estimates, [])
  }
})

Deno.test('invalid, oversize, changed and cross-project uploads cannot be finalized', async () => {
  const run = setup()
  for (const change of [{path:'other'}, {mime_type:'image/webp'}, {action:'finish_attach'},
    {base64:'data:image/png;base64,'+attachment.base64}, {base64:'!!!!'}, {checksum:output.checksum},
    {base64:'A'.repeat(6990508)}, {mime_type:'image/jpeg'}, {checksum:attachment.checksum.toUpperCase()}]) {
    const {status} = await run.post({...attachment,...change})
    equal([400,422].includes(status),true)
  }
  equal(run.rpcInputs, [])
  const row = {org,conversation_id:id(),id:reference.id}
  const denied = setup(row, {rpcError:{code:'42501'}})
  equal((await denied.post(attachment)).status,403)
  equal(denied.storage, [])
  const changed = setup(row, {tamper:true})
  equal((await changed.post(attachment)).status,503)
  equal(changed.rpcInputs.length,1)
  const mismatched = setup(row, {finished:{id:id(),checksum:reference.checksum}})
  equal((await mismatched.post(attachment)).status,409)
})

Deno.test('an explicit project grant can display prices with the global flag off, without sharing a file', async () => {
  const quote = {cost_microusd:3200,expires_at:new Date(Date.now()+60000).toISOString()}
  const run = setup({...quote,test_authorized:true},{paid:false,grant})
  const result = await run.post(list)
  equal(result.data.can_generate,true)
  equal(result.data.available_kinds,['image','video'])
  equal(result.data.test_authorized,undefined)
  equal((await run.post({...input,reference})).data,quote)
  equal(run.estimates,[])
  equal(run.storage,[])
  for (const body of [{...input,reference:{...reference,consent:false}},
    {...input,reference:{...reference,path:'x'}},{...generate,test_authorized:true},
    {...generate,authorizedProjectTest:true},{...input,action:'check_generate'}]) {
    equal((await run.post(body)).status,400)
  }
  equal((await setup(quote,{paid:false,grant}).post(input)).status,409)
  equal((await setup(grant,{paid:false,grant:{...grant,test_authorized:'true'}}).post(input)).status,409)
  const noGrant = setup(approved(),{paid:false,grant})
  equal((await noGrant.post(generate)).status,409)
  equal(noGrant.estimates,[])
})

Deno.test('project grant with global gate off still prepares, checks live price, claims and records each exact model', async () => {
  for (const video of [false,true]) for (const guided of [false,true]) {
    const row = {...approved(video,guided),test_authorized:true}
    const request = row.quote.request
    const run = setup(row,{paid:false,grant,realExecution:true,estimate:video?'0.375000':'0.0032'})
    const body = {...generate,...(video?{kind:'video',aspect:'9:16',cost_microusd:375000}:{}),...(guided?{reference}:{})}
    equal(await run.post(body),{status:200,data:{id:job_id,status:'provider_pending'}})
    equal(run.rpcInputs.map(call=>call.p_input.action), ['list','check_generate','generate'])
    equal(run.calls.filter(call=>call==='claim_design_media_generation').length,1)
    equal(run.calls.at(-1),'record_design_media_generation')
    equal(run.estimates.length,1)
    equal(run.estimates[0].url,'https://api.higgsfield.ai/estimate/'+request.model_id)
    equal(run.estimates[0].input.prompt,frozenPrompt)
    equal(run.estimates[0].input.image_url,guided ? signUrl : undefined)
    equal(run.submissions.length,1)
    if (video) {
      equal(run.submissions[0],{model:request.model_id,prompt:frozenPrompt,settings:request.settings,count:1,source:guided?signUrl:undefined})
      for (const [key,value] of Object.entries(request.settings)) equal(run.estimates[0].input[key],value)
    } else {
      equal(run.submissions[0].enhance_prompt,guided)
      equal(run.submissions[0].image_url,guided?signUrl:undefined)
      equal(run.submissions[0].batch_size,1)
    }
    equal(run.storage.map(item=>item.action),guided ? ['download','sign'] : [])
  }
})

Deno.test('untrusted cost, stale grants and changed quotes stop before submission without a retry', async () => {
  const row = {...approved(),test_authorized:true}
  for (const options of [{estimate:'0.00320000001'},{estimate:'4e-8'},{estimate:0.0032},
    {estimate:'0'},{estimateStatus:503},{networkError:true}]) {
    const run = setup(row,{...options,paid:false,grant})
    equal((await run.post(generate)).status,409)
    equal(run.estimates.length,1)
    equal(run.rpcInputs.map(call=>call.p_input.action),['list','check_generate'])
    equal(run.executions,[])
  }
  for (const accepted of [{...row,test_authorized:false}, {...row,quote:{...row.quote,id:id()}}]) {
    const run = setup(row,{paid:false,grant,accepted})
    equal((await run.post(generate)).status,409)
    equal(run.executions,[])
  }
})

Deno.test('private uploads require exact consent, identity, scope and checksum before any transfer', async () => {
  const row = approved(false,true)
  const r = row.quote.request
  let rejected = false
  try { requireSupportedMediaSelection(r.provider,r.model_id,r.settings,1,r.input_versions) } catch { rejected = true }
  equal(rejected,true)
  const badConsent = {...planned,provider_consent:{...planned.provider_consent,allow_transfer:false}}
  const altered = {...row,quote:{...row.quote,request:{...r,input_versions:[badConsent]}}}
  for (const attempt of [
    {run:setup(row), body:generate},
    {run:setup(row), body:{...generate,reference:{...reference,id:id()}}},
    {run:setup(altered), body:{...generate,reference}},
    {run:setup(row,{tamper:true}), body:{...generate,reference}},
    {run:setup(row,{sources:[]}), body:{...generate,reference}},
    {run:setup(row,{sources:[{owner_id:id()}]}), body:{...generate,reference}},
  ]) {
    equal((await attempt.run.post(attempt.body)).status>=400,true)
    equal(attempt.run.executions,[])
    equal(attempt.run.estimates,[])
    equal(attempt.run.storage.some(item=>item.action==='sign'),false)
  }
})

Deno.test('repeat grants use the exact reviewed rate for all four models without a provider estimate', async () => {
  for (const video of [false,true]) for (const guided of [false,true]) {
    const row = {...approved(video,guided),test_authorized:true,budgeted_repeats:true}
    if (!video) row.quote.request.settings.aspect_ratio='1:1'
    const body = {...generate,kind:video?'video':'image',aspect:video?'9:16':'1:1',
      cost_microusd:video?375000:3200,...(guided?{reference}:{})}
    const run = setup(row,{paid:false,grant:{...grant,budgeted_repeats:true},networkError:true,realExecution:true})
    equal((await run.post(list)).data.direct_generation,true)
    equal((await run.post(body)).status,200)
    equal(run.estimates,[])
    equal(run.submissions.length,1)
    equal(run.calls.filter(call=>call==='claim_design_media_generation').length,1)
    equal(run.calls.at(-1),'record_design_media_generation')
    const changed = setup(row,{paid:true,accepted:{...row,budgeted_repeats:false}})
    equal((await changed.post(body)).status,409)
    equal(changed.executions,[])
    const higher = body.cost_microusd + 1
    const denied = setup({...row,quote:{...row.quote,total_max_charge_microusd:higher}})
    equal((await denied.post({...body,cost_microusd:higher})).status,409)
    equal(denied.executions,[])
    equal(denied.rpcInputs.map(call=>call.p_input.action),['check_generate'])
  }
  const spoof = setup(approved())
  equal((await spoof.post({...generate,budgeted_repeats:true})).status,400)
  equal(spoof.executions,[])
})
