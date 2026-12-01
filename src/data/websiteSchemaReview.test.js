import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluateSchemaReview,latestSchemaReview} from './websiteSchemaReview.js'
const page={url:'https://example.com/services/',path:'/services/'}
const hierarchy=[{name:'Home',url:'https://example.com/'},{name:'Services',url:page.url}]
const evidence={url:page.url,result:'passed',checkedAt:'2026-12-01',evidenceUrl:'https://search.google.com/test/rich-results/result',visible:true,hierarchy,breadcrumbs:hierarchy.map((v,i)=>({...v,position:i+1}))}
test('matching hierarchy passes while missing and inconsistent evidence does not',()=>{
 assert.equal(evaluateSchemaReview(page,evidence).status,'passed')
 assert.equal(evaluateSchemaReview(page,null).status,'pending')
 assert.equal(evaluateSchemaReview(page,{...evidence,breadcrumbs:[...evidence.breadcrumbs].reverse()}).status,'failed')
 assert.equal(evaluateSchemaReview(page,{...evidence,visible:false}).status,'pending')
})
test('homepage requires Organization and exempts breadcrumbs',()=>{
 const home={url:'https://example.com/',path:'/'}
 assert.equal(evaluateSchemaReview(home,{...evidence,url:home.url,organization:true,breadcrumbs:[]}).status,'passed')
 assert.equal(evaluateSchemaReview(home,{...evidence,url:home.url,organization:false}).status,'pending')
})
test('historic briefs explicitly leave new checks pending',()=>{
 assert.equal(latestSchemaReview({...page,brief:'SEO sign-off · 30 November 2026 · Reviewer'}).status,'pending')
})
