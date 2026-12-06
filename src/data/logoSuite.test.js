import test from 'node:test'
import assert from 'node:assert/strict'
import {logoSvg,logoOptions,validConcept,layouts,inks} from './logoSuite.js'
const first={title:'Courtyard',reason:'A sheltered threshold.',type:'serif',color:'#785533',path:'M 2 2 L 60 2 L 60 60 Z'}
test('a response needs three distinct bounded vector marks',()=>{
 const logos=[first,{...first,title:'Arch',path:'M4 56 Q32 1 60 56 L4 60 Z'},{...first,title:'Gate',path:'M2 62 L2 16 C12 4 50 4 62 16 L62 62 Z'}]
 assert.deepEqual(logoOptions(JSON.stringify({logos})),logos)
 for(const path of ['M0 0 L80 12 L6 9 Z','M0 0 Z','M0 0 L2 2 L3 3 Z<script>','M1 3 Q2 3 Z']) assert.ok(!validConcept({...first,path}))
 assert.equal(logoOptions(JSON.stringify({logos:[first,first,first]})),null)
})
test('owner spelling, transparent export and independent icon variants',()=>{
 for(const layout of layouts)for(const ink of inks){
  const svg=logoSvg('R & B <Estate>',first,layout,ink)
  assert.match(svg,/R &amp; B &lt;Estate&gt;/)
  assert.equal(svg.includes('<text'),layout!=='Mark')
  assert.ok(!svg.includes('<rect'))
  if(ink==='White')assert.match(svg,/fill="#ffffff"/)
 }
})
