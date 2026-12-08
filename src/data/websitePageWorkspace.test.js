import test from 'node:test'
import assert from 'node:assert/strict'
import {pageAreas,pageWorkspacePath,keywordMapGroups} from './websitePageWorkspace.js'
import {assertApprovedWebsiteCopy} from '../../supabase/functions/_shared/websiteApprovedCopy.js'
test('Website and design deep links retain exact project/page and continuation',()=>{
 const design=new URL(pageWorkspacePath('project','buyer','design'),'https://app.test')
 assert.equal(design.searchParams.get('pipelineCard'),'page:buyer')
 assert.equal(design.searchParams.get('websiteView'),'designs')
 assert.equal(design.searchParams.get('returnWebsitePage'),'buyer')
 const seo=new URL(pageWorkspacePath('project','buyer','onpage'),'https://app.test')
 assert.equal(seo.searchParams.get('pipelineCard'),'page:buyer');assert.equal(seo.searchParams.get('pageArea'),'onpage')
 assert.deepEqual(Object.keys(pageAreas),['brand','keywords','content','design','onpage','technical','wordpress'])
})
test('keyword map groups use saved parents rather than URL guesses',()=>{
 const pages=[{id:'buyer',path:'/buyer'},{id:'child',path:'/unrelated'}]
 assert.deepEqual(keywordMapGroups(pages,{placements:{child:'buyer'}}).map(g=>[g.id,g.pages.map(p=>p.id)]),[['',['buyer']],['buyer',['child']]])
 assert.equal(keywordMapGroups(pages,null).length,1)
})
test('approved copy survives exactly or renderable output is rejected',()=>{
 const source={body:'A considered purchase.\n\nBook a private consultation.'}
 assertApprovedWebsiteCopy({content:{sections:[{heading:'A considered purchase.',paragraphs:['Book a private consultation.']}]}},source)
 assert.throws(()=>assertApprovedWebsiteCopy({content:{sections:[{heading:'A better purchase.',paragraphs:['Book a private consultation.']}]}},source),/omitted or changed/)
 assert.throws(()=>assertApprovedWebsiteCopy({content:{}},source))
})
