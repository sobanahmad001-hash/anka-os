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
test('homepage FAQ instance children retain distinct identities in desktop and mobile previews',()=>{
 const desktop=frame('801:11'),mobile=frame('802:11')
 const copies=[[desktop,'801:22','I801:22;811:73'],[mobile,'802:22','I802:22;812:73']]
 for(const [root,id,child] of copies){
  root.children=[{id,type:'INSTANCE',name:'FAQ',layoutMode:'VERTICAL',children:[
   {id:child,type:'FRAME',name:'Answer',layoutMode:'VERTICAL',children:[
    {id:child+';813:19',type:'TEXT',name:'Copy',characters:'Fixture FAQ answer'}
   ]}
  ]}]
 }
 const saved=JSON.parse(JSON.stringify(compile(desktop,mobile)))
 for(const [index,mode] of ['desktop','mobile'].entries()){
  const child=copies[index][2]
  assert.equal(saved.frames[mode].children[0].children[0].id,child)
  assert.ok(figmaPreviewDocument(saved,mode).includes('data-figma-node="'+child+';813:19"'))
 }
 for(const invalid of ['I801:22','801:22;811:73','I801:22;811:73/','I801:22;811:73"','I801:22;811:73'.padEnd(513,'8')]){
  desktop.children[0].children[0].id=invalid
  assert.throws(()=>compile(desktop,mobile),/Invalid source layer identifier/)
 }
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
test('linked disclosure reads the actual expanded variant text and keeps unrelated prototype controls blocked',()=>{
 const toggle=destinationId=>[{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',navigation:'CHANGE_TO',destinationId}]}]
 const variant=(id,prefix,open,destination)=>{
  const part=(n,type,name,extra={})=>({id:prefix+':'+n,type,name,...extra})
  return {id,type:'COMPONENT',name:'Expanded='+(open?'True':'False'),children:[part(1,'FRAME','FAQ row',{children:[
   part(2,'FRAME','Question',{interactions:toggle(destination),children:[
    part(3,'TEXT','Question label',{characters:'Can I request a quote?'}),part(4,'TEXT','Indicator',{characters:open?'−':'+'})
   ]}),
   part(5,'FRAME','Answer',{visible:open,layoutMode:'VERTICAL',children:[part(6,'TEXT','Reply',{characters:open?'Actual expanded copy.':'Obsolete hidden answer.'})]})
  ]})]}
 }
 const closed=variant('66:10','61',false,'66:20'),expanded=variant('66:20','62',true,'66:10')
 const components=new Map([closed,expanded].map(node=>[node.id,{node,setId:'66:1'}]))
 const instance={...closed,type:'INSTANCE',id:'77:10',componentId:closed.id}
 const desktop=frame('77:1'),mobile=frame('78:1')
 desktop.children=[instance];mobile.children=[{...expanded,type:'INSTANCE',id:'78:10',componentId:expanded.id}]
 const evaluate=()=>compileFigmaFrames({fileKey:'PrivateFixture',version:'v1',desktop,mobile,components})
 const saved=JSON.parse(JSON.stringify(evaluate()))
 assert.ok(saved.executable)
 assert.equal(saved.frames.desktop.children[0].open,false)
 assert.equal(saved.frames.mobile.children[0].open,true)
 assert.equal(saved.frames.desktop.children[0].expanded_component_id,expanded.id)
 assert.match(figmaPreviewDocument(saved,'desktop'),/<details [\s\S]*?<summary>Can I request a quote\?<\/summary>[\s\S]*?Actual expanded copy\./)
 assert.match(figmaPreviewDocument(saved,'mobile'),/<details open /)
 assert.doesNotMatch(JSON.stringify(saved),/Obsolete hidden answer/)
 // Measured source rows retain a full-width native toggle, exact type and a separate visual marker.
 const q=instance.children[0].children[0]
 q.absoluteBoundingBox={x:0,y:0,width:342,height:48}
 q.children[0].style={fontFamily:'Plus Jakarta Sans',fontSize:16,lineHeightPx:24}
 q.children[1].fills=[{type:'SOLID',color:{r:0,g:.5,b:1}}]
 instance.children[0].paddingTop=16;instance.children[0].itemSpacing=14
 const styled=evaluate(),row=styled.frames.desktop.children[0]
 assert.equal(row.style.minHeight,'78px');assert.equal(row.style.fontFamily,'Plus Jakarta Sans, sans-serif')
 assert.equal(row.children[0].style.margin,'0 0 14px')
 assert.match(figmaPreviewDocument(styled,'desktop'),/<summary style="min-height:78px"><span>Can I request a quote\?<\/span><span data-faq-marker aria-hidden="true" style="color:#0080ff">/)
 components.get(expanded.id).setId='66:999'
 assert.ok(evaluate().issues.some(i=>i.code==='interaction'&&i.severity==='blocked'))
})
