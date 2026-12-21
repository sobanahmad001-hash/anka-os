import assert from 'node:assert/strict'
import test from 'node:test'
import {implementationBrief,impact,sitePreview,mediaVersions} from './siteLibrary.js'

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
test('implementation brief only cites current site-specific bindings and excludes secrets',()=>{
 const page={title:'About',path:'/about/',approved:true,target:'x',password:'hidden',body:'private',
  bound:{current:true,target:'x',family:'about',revision:2,theme:'a',layout:'b'}}
 const layouts=[{id:'a',target:'x',family:'theme',revision:4},{id:'b',target:'x',family:'about',revision:3}]
 const brief=implementationBrief(page,layouts)
 assert.deepEqual(brief.pattern,{family:'about',theme:4,revision:3,binding:2})
 assert.doesNotMatch(JSON.stringify(brief),/hidden|private/)
 assert.equal(implementationBrief({...page,blocked:true},layouts),null)
 assert.equal(implementationBrief({...page,approved:false},layouts),null)
 assert.equal(implementationBrief({...page,state:'verification'},layouts),null)
 assert.equal(implementationBrief({...page,target:'other'},layouts).pattern,null)
 assert.equal(implementationBrief({...page,bound:{...page.bound,current:false}},layouts).pattern,null)
})
