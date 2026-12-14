import test from 'node:test'
import assert from 'node:assert/strict'
import {confirmedRequest,localReelSource,originalReader,projectMediaClient} from './projectDesignerMedia.js'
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
