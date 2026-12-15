import test from 'node:test'
import assert from 'node:assert/strict'
import {projectSources} from './reportingReadiness.js'

test('Meta mappings match the visible brand, independently of engagement identity',()=>{
 const engagement={id:'eng',brand_id:'brand'}
 const row={id:'meta',provider:'meta',brand:{id:'brand'},mappingId:'meta-id',connectionId:'c',accountId:'fb'}
 const rows=[row,{...row,brand:{id:'other'}},{provider:'google_analytics',mappingId:'other'}]
 assert.deepEqual(projectSources(rows,engagement),[row])
 const source={id:'binding',kind:'meta_facebook_page',connection:'c',resource:'fb',engagement:'eng',state:'stale',read:'yesterday'}
 const result=projectSources(rows,engagement,[source,{...source,engagement:'different'}])
 assert.equal(result.length,1)
 assert.equal(result[0].state,'stale')
 assert.equal(result[0].lastSuccessfulRead,'yesterday')
})

test('a healthy unrelated connection cannot hide an outage',()=>{
 const engagement={id:'eng',brand_id:'brand'}
 const rows=[{mappingId:'eng',provider:'google_analytics',connectionId:'new',accountId:'a',state:'healthy'}]
 const health=[{id:'b',engagement:'eng',kind:'ga4_property',connection:'old',resource:'a',state:'failed'}]
 assert.deepEqual(projectSources(rows,engagement,health).map(x=>x.state),['failed','healthy'])
})
