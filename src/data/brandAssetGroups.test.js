import test from 'node:test'
import assert from 'node:assert/strict'
import {assetGroups,groupFor,parseAssetDraft} from './brandAssetGroups.js'
test('every group has a distinct card and reviewable field contract',()=>{
 assert.equal(assetGroups.length,4)
 assert.equal(new Set(assetGroups.map(g=>g.key)).size,4)
 for(const g of assetGroups){
  assert.equal(groupFor(g.key),g)
  const fields=Object.fromEntries(g.fields.map(([k])=>[k,'Proposed direction']))
  assert.deepEqual(parseAssetDraft(g,JSON.stringify(fields)),fields)
  assert.throws(()=>parseAssetDraft(g,'{}'))
  assert.throws(()=>parseAssetDraft(g,JSON.stringify({...fields,[g.fields[0][0]]:7})))
 }
})
