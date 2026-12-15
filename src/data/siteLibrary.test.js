import assert from 'node:assert/strict'
import test from 'node:test'
import {impact,sitePreview,mediaVersions} from './siteLibrary.js'

test('shared changes include precisely the affected site and family',()=>{
  const pages=[{id:'b',bound:{target:'x',family:'archive'}},{id:'a',bound:{target:'x',family:'article'}},
    {id:'c',bound:{target:'z',family:'article'}},{id:'d'}]
  assert.deepEqual(impact(pages,'x','theme').map(p=>p.id),['a','b'])
  assert.deepEqual(impact(pages,'x','article').map(p=>p.id),['a'])
})
test('standalone preview escapes untrusted text and cannot execute supplied navigation or styles',()=>{
  const output=sitePreview({theme:{accent:'</style><script>',nav:'//example.org'},layout:{},body:'<script>alert(1)</script>',title:'A & B',
    cta:'Visit',destination:'https://example.test'})
  assert.doesNotMatch(output,/<script>|example\.org/)
  assert.match(output,/A &amp; B/)
  assert.match(output,/href="https:\/\/example.test\/"/)
})
test('media generation rejects a changed source before rendering',async()=>{
  await assert.rejects(()=>mediaVersions(new Blob(['new'],{type:'image/png'}),{mime:'image/png',digest:'x'}),/differs/)
})
