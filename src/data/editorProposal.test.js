import {test} from 'node:test'
import assert from 'node:assert/strict'
import {proposalFields, proposedText, selectionFor} from './editorProposal.js'

test('generated packages cannot write metadata or replace fields with empty strings',()=>{
  const text=JSON.stringify({approved:true,needs_design:false,version:'xyz',instructions:'   ',copy:'Draft',keywords:'seo',reason:'no'})
  const proposal={target:'package',text}
  assert.deepEqual(proposalFields(proposal,'page').map(([key])=>key),['copy','keywords'])
  assert.deepEqual(proposalFields(proposal,'project_task'),[['copy','Written copy','Draft']])
  assert.deepEqual(proposalFields({target:'package',text:'{'},'page'),[])
  assert.deepEqual(proposalFields({target:'approve',text:'yes'},'page'),[])
})
test('selection replacement requires an unchanged source',()=>{
  const range={name:'copy',start:2,end:5,value:'A new draft'}
  assert.equal(selectionFor({copy:'A new draft'},range),'new')
  assert.equal(proposedText('A new draft','good','selection',range),'A good draft')
  assert.equal(selectionFor({copy:'changed'},range),'')
  assert.equal(proposedText('changed','good','selection',range),'changed')
  assert.equal(proposedText('A','B','append'),'A\n\nB')
})
