import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {PNG} from 'pngjs'

const asset = path => readFileSync(new URL('../../public' + path, import.meta.url))
const route = '/sphere/sales'

test('Sales installs as its own standalone app with a clean launch URL and phone icons', () => {
  const manifest = JSON.parse(asset('/sales.webmanifest'))
  assert.equal(manifest.name, 'Anka Sales')
  assert.equal(manifest.display, 'standalone')
  for (const field of ['scope','start_url','id']) assert.equal(manifest[field], route)
  for (const size of [192,512]) {
    const icon = manifest.icons.find(i => i.sizes === size+'x'+size && i.purpose === 'any')
    const png = PNG.sync.read(asset(icon.src))
    assert.deepEqual([png.width,png.height], [size,size])
  }
  assert.ok(manifest.icons.some(i => i.purpose === 'maskable'))
  assert.equal(PNG.sync.read(asset('/sales/apple-touch-icon.png')).width, 180)
})

test('Sales worker only handles Sales page loads and never replays writes or serves saved records', async () => {
  let handler
  const origin = 'https://sales.example'
  const offline = new Error('offline')
  const server = new Response('maintenance', {status:503})
  let connected = true
  runInNewContext(asset('/sphere/sales-sw.js').toString(), {
    self:{location:{origin}, addEventListener(name,callback){ if(name==='fetch') handler=callback }},
    URL,Response,fetch:async () => { if(!connected) throw offline; return server }
  })
  function load(path, mode='navigate', method='GET') {
    let result
    handler({request:{url:new URL(path, origin).href, mode, method}, respondWith(value){ result=value }})
    return result
  }
  assert.equal(await load(route),server)
  connected=false
  for (const path of ['/sphere/workspace','/sphere/sales-other','/api/sales-mailbox','https://other.example/sphere/sales']) {
    assert.equal(load(path),undefined)
  }
  assert.equal(load(route,'cors'),undefined)
  assert.equal(load(route,'navigate','POST'),undefined)
  const fallback=await load(route+'?private=value')
  assert.equal(fallback.headers.get('cache-control'),'no-store')
  const html=await fallback.text()
  assert.match(html,/Try again/)
  assert.doesNotMatch(html,/private|value/)
})
