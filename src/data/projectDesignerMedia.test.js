import test from 'node:test'
import assert from 'node:assert/strict'
import {attachReference,confirmedRequest,localReelSource,originalReader,prepareReference,projectMediaClient} from './projectDesignerMedia.js'
import {createHash} from 'node:crypto'
import {verifiedFrameBytes} from './creativeAssembly.js'

test('project access is pinned to the queue selection and aborts stale responses', async () => {
  const controller = new AbortController()
  const seen = []
  let revoked = false
  const client = {functions:{invoke:async (name,{body,signal}) => {
    assert.equal(name, 'project-design-media')
    assert.equal(signal, controller.signal)
    seen.push(body)
    if (body.action === 'refresh') controller.abort()
    return {data:{enabled:false}}
  }}}
  const invoke = projectMediaClient(client,'assigned',controller.signal,() => {revoked = true})
  await assert.rejects(invoke('list',{project_id:'another',action:'generate'}), /access is unavailable/)
  assert.deepEqual(seen, [{project_id:'assigned',action:'list'}])
  assert.equal(revoked,true)
  await assert.rejects(invoke('refresh'), {name:'AbortError'})
  await assert.rejects(invoke('generate'), {name:'AbortError'})
  assert.equal(seen.length,2)
})

test('pilot confirmation uses the exact quote and operation and rejects unavailable or expired requests', () => {
  const selection = {kind:'image', operation_id:'same', aspect:'16:9', prompt:'Sunny entrance'}
  const quote = {selection, cost_microusd:100000, expires_at:new Date(Date.now()+60000).toISOString()}
  const state = {can_generate:true, remaining_microusd:100000, available_kinds:['image']}
  assert.deepEqual(confirmedRequest(quote,state), {...selection,cost_microusd:100000})
  assert.throws(() => confirmedRequest({...quote,expires_at:'invalid'},state), /expired/)
  assert.throws(() => confirmedRequest({...quote,cost_microusd:100001},state), /balance/)
  assert.throws(() => confirmedRequest(quote,{...state,available_kinds:['video']}), /unavailable/)
  assert.throws(() => confirmedRequest(quote,{...state,can_generate:false}), /unavailable/)
  const reference = {id:'file',checksum:'f'.repeat(64),consent:false}
  assert.throws(() => confirmedRequest({...quote,selection:{...selection,reference}},state), /unconfirmed/)
})

test('references reject mismatched, empty, oversized, unsupported and undecodable images locally', async t => {
  const signal = new AbortController().signal
  const file = (bytes,type='image/png') => new File([bytes],'sample',{type})
  await assert.rejects(prepareReference(file(''),signal), /5 MB/)
  await assert.rejects(prepareReference(file('data','image/svg+xml'),signal), /5 MB/)
  await assert.rejects(prepareReference(file(new Uint8Array(5*1024*1024+1)),signal), /5 MB/)
  await assert.rejects(prepareReference(file(Uint8Array.of(255,216,255)),signal), /does not match/)
  const prior = globalThis.createImageBitmap
  t.after(() => {globalThis.createImageBitmap = prior})
  globalThis.createImageBitmap = async () => {throw Error('truncated')}
  await assert.rejects(prepareReference(file(Uint8Array.of(255,216,255),'image/jpeg'),signal), /could not be opened/)
})

test('a reference is sent as exact binary base64 with a stable retry key after consent only', async t => {
  const prior = globalThis.createImageBitmap
  t.after(() => {globalThis.createImageBitmap = prior})
  globalThis.createImageBitmap = async () => ({close(){}})
  const control = new AbortController()
  const bytes = new Uint8Array(5*1024*1024).fill(200)
  bytes.set([255,216,255])
  const file = new File([bytes],'private-name.jpg',{type:'image/jpeg'})
  const ref = await prepareReference(file,control.signal)
  t.after(() => URL.revokeObjectURL(ref.preview))
  const sent = []
  const checksum = createHash('sha256').update(bytes).digest('hex')
  const invoke = async (action,body) => {
    assert.equal(action,'attach')
    sent.push(body.request_id)
    assert.deepEqual(Object.keys(body).sort(),['base64','checksum','mime_type','request_id'])
    assert.equal(body.mime_type,'image/jpeg')
    assert.equal(body.checksum,checksum)
    assert.ok(body.base64 === Buffer.from(bytes).toString('base64'))
    return {id:'asset',checksum:sent.length===1?'modified':checksum}
  }
  const attach = consent => attachReference(ref,consent,invoke,control.signal)
  await assert.rejects(attach(false),/Confirm/)
  assert.equal(sent.length,0)
  await assert.rejects(attach(true),/could not be verified/)
  assert.deepEqual(await attach(true),{id:'asset',checksum,consent:true})
  control.abort()
  await assert.rejects(attach(true),{name:'AbortError'})
  assert.deepEqual(sent,[ref.request_id,ref.request_id])
})

test('temporary reel material passes byte verification without uploading or requesting project access', async () => {
  const signal = new AbortController().signal
  const file = new File([Uint8Array.of(137,80,78,71,13,10,26,10)],'local.png',{type:'image/png'})
  const job = await localReelSource(file,signal)
  const reader = originalReader(() => assert.fail('local material must stay on device'))
  try {
    const result = await reader.read(job)
    assert.equal(result.outputs[0].local,true)
    assert.equal((await verifiedFrameBytes(result.outputs[0],fetch,signal)).length,file.size)
  } finally { URL.revokeObjectURL(job.outputs[0].signed_url) }
  await assert.rejects(localReelSource(new File(['x'],'foo.svg',{type:'image/svg+xml'}),signal), /Choose a PNG/)
})

test('a signed original cannot substitute a different checksum or an untrusted URL scheme', async () => {
  const output = {id:'image',mime_type:'image/png',byte_length:10,checksum:'a'.repeat(64)}
  const job = {id:'job',outputs:[output]}
  const reader = change => originalReader(async (action,body) => {
    assert.equal(action,'original')
    assert.deepEqual(body,{job_id:'job'})
    return {outputs:[{...output,url:'https://assets.example.org/file.png',...change}]}
  })
  assert.equal((await reader({}).read(job)).outputs[0].signed_url,'https://assets.example.org/file.png')
  await assert.rejects(reader({checksum:'b'.repeat(64)}).read(job), /changed/)
  await assert.rejects(reader({url:'data:text/html,hello'}).read(job), /Invalid/)
})
