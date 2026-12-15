import test from 'node:test'
import assert from 'node:assert/strict'
import {releaseReview} from './websiteRender.js'
const inventory={theme:'current',post:{post_type:'page',post_id:42,path:'/',revision:7,sha256:'original'},
  affected:[{post_id:42,revision:7,sha256:'original',path:'/'}]}
const state={paired:{post:42,path:'/'},source:{id:'source',qa:'qa',approval:'approval'}}
test('a page release pins existing post, source, approvals, revision, checksum and retained theme',()=>{
  const review=releaseReview({...state,design_source:true},inventory,false)
  assert.deepEqual(review.pages,[{qa_receipt_id:'qa',approval_id:'approval',operation:'replace',post_id:42,
    expected_post_revision:7,expected_post_sha256:'original',source_kind:'website_design',source_id:'source'}])
  assert.deepEqual(review.theme_change,{mode:'retain',expected_sha256:'current',sitewide_impact_acknowledged:false,affected_posts:[]})
  assert.throws(()=>releaseReview({...state,paired:{post:43}},inventory,false))
})
test('shared impact must be explicit and cannot replace a held site or a design-specific theme',()=>{
  assert.throws(()=>releaseReview({...state,shared_hold:true},inventory,true))
  assert.throws(()=>releaseReview({...state,design_source:true},inventory,true))
  assert.deepEqual(releaseReview(state,inventory,true).theme_change.affected_posts,[{post_id:42,revision:7,sha256:'original'}])
})
