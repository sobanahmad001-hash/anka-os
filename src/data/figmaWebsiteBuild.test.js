import test from 'node:test'
import assert from 'node:assert/strict'
import {compileFigmaFrames,validateFrameMappings,figmaPreviewDocument,safeFigmaLink} from './figmaWebsiteBuild.js'

export function frame(id,title='Buyer',size=42){return {id,type:'FRAME',name:title,layoutMode:'VERTICAL',paddingTop:24,paddingRight:24,paddingBottom:24,paddingLeft:24,itemSpacing:16,children:[{id:id.split(':')[0]+':90',type:'TEXT',name:'H1: title',characters:title+' <guide>',style:{fontSize:size,fontWeight:600},fills:[{type:'SOLID',color:{r:.1,g:.2,b:.3}}]},{id:id.split(':')[0]+':91',type:'TEXT',name:'CTA',characters:'Contact us',style:{fontSize:16,hyperlink:{url:'/contact/'}}}]}}
const compile=(d=frame('1:1'),m=frame('2:1','Buyer',28))=>compileFigmaFrames({fileKey:'FixtureFile',version:'saved-v1',desktop:d,mobile:m})
test('actual copy, separate responsive sizes and safe CTA survive source compilation',()=>{
 const result=compile();assert.equal(result.executable,true);assert.equal(result.source.file_version,'saved-v1')
 assert.equal(result.frames.desktop.children[0].text,'Buyer <guide>');assert.equal(result.frames.mobile.children[0].style.fontSize,'28px')
 assert.equal(result.frames.desktop.children[1].href,'/contact/');assert.match(figmaPreviewDocument(result,'mobile'),/Buyer &lt;guide&gt;/)
})
test('unsupported visuals and interactions cannot silently execute',()=>{
 const d=frame('1:1');d.layoutMode='NONE';d.effects=[{type:'DROP_SHADOW',visible:true}];d.children.push({id:'1:99',name:'Interactive vector',type:'VECTOR',reactions:[{}]})
 const result=compile(d);assert.equal(result.executable,false);for(const code of ['free-layout','effects','node-type','interaction'])assert.ok(result.issues.some(i=>i.code===code))
})
test('images require retained originals, hidden layers do not leak content',()=>{
 const d=frame('1:1');d.children.push({id:'1:95',type:'RECTANGLE',name:'Photo',fills:[{type:'IMAGE',imageRef:'abc'}]},{id:'1:96',type:'TEXT',visible:false,characters:'Private hidden'})
 const result=compile(d);assert.equal(result.assets[0].node_id,'1:95');assert.equal(result.executable,false);assert.doesNotMatch(JSON.stringify(result),/Private hidden/)
})
test('multi-page mappings reject cross-project pages, duplicated frames and incomplete pairs',()=>{
 const pages=[{id:'11111111-1111-4111-8111-111111111111'},{id:'22222222-2222-4222-8222-222222222222'}],frames=['1:1','2:1','3:1','4:1'].map(id=>({id}))
 const mappings=pages.map((p,i)=>({page_id:p.id,desktop:frames[i*2].id,mobile:frames[i*2+1].id}))
 assert.deepEqual(validateFrameMappings(mappings,pages,frames),mappings)
 assert.throws(()=>validateFrameMappings(mappings,pages.slice(0,1),frames),/project/)
 assert.throws(()=>validateFrameMappings([mappings[0],{...mappings[1],mobile:'1:1'}],pages,frames),/only one/)
 assert.throws(()=>validateFrameMappings([{...mappings[0],mobile:''}],pages,frames),/current frames/)
})
test('source changes remain distinct and unsafe destinations are rejected',()=>{
 const first=compile();const d=frame('1:1');d.children[0].characters='Revised copy';d.children[1].style.hyperlink.url='javascript:alert(1)'
 const second=compile(d);assert.notDeepEqual(second.frames,first.frames);assert.equal(second.executable,false)
 for(const url of ['javascript:alert(1)','//evil.test','https://test/" onload="bad'])assert.equal(safeFigmaLink(url),null)
})
