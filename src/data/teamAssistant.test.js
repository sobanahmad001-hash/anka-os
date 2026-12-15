import assert from 'node:assert/strict'
import test from 'node:test'
import {checkWork,draftPackage,prepareQuestion,workPrompts} from './teamAssistant.js'

test('assistant packages preserve only approved text field names for the selected work kind',()=>{
  const answer=JSON.stringify({copy:'Hello',cta:' ',reason:'No',approved:true,designer:'Sam',instructions:[],seo_title:'Example'})
  assert.deepEqual(draftPackage('\x60\x60\x60json\n'+answer+'\n\x60\x60\x60','page'),{copy:'Hello',seo_title:'Example'})
  assert.deepEqual(draftPackage(answer,'project_task'),{copy:'Hello'})
  assert.equal(draftPackage('Unstructured content','page'),null)
  assert.equal(draftPackage('{"approved":true}','page'),null)
})

test('staging prompts scopes excerpts and avoids overwriting questions or leaking unrelated draft data',()=>{
  const editor={kind:'page',copy:'sensitive copy',selection:'phrase',private:'private'}
  const selection=workPrompts('studio','page').find(p=>p[2]==='selection')
  assert.throws(()=>prepareQuestion(selection,{},null,''),/Select a passage/)
  const next=prepareQuestion(selection,editor,null,'Please keep it short')
  assert.match(next,/^Please keep it short/)
  assert.match(next,/phrase/)
  assert.doesNotMatch(next,/sensitive copy|private/)
  const manager=workPrompts('manager','page').find(p=>p[2]==='overview')
  const brief=prepareQuestion(manager,editor,{pending:2},'')
  assert.match(brief,/pending/)
  assert.doesNotMatch(brief,/sensitive copy/)
  const draft=workPrompts('studio','page').find(p=>p[2]==='draft')
  const long=prepareQuestion(draft,{copy:'a'.repeat(5000)},null,'')
  assert.ok(long.length<=4000)
  assert.match(long,/Excerpt ends here/)
  assert.throws(()=>prepareQuestion(draft,editor,null,'a'.repeat(3950)),/Shorten/)
  assert.ok(workPrompts('design','page').every(p=>!p[2]))
})

test('quality checks flag incomplete, stale and potentially unsupported content without blocking decisions',()=>{
  const form={copy:'Guaranteed growth of 100% in one day.\nGuaranteed growth of 100% in one day.',needs_design:true}
  const record={version:2,design:{copy:1,mobile:'test'}}
  const flags=checkWork(form,record,'page').join(' ')
  for(const pattern of [/call to action/,/seo title/,/meta description/,/claims/,/repeated/,/earlier/,/mobile/])assert.match(flags,pattern)
  assert.deepEqual(checkWork({copy:'Guide to winter maintenance',cta:'Read more'}, {},'project_task'),[])
})
