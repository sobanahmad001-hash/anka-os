import test from 'node:test'
import assert from 'node:assert/strict'
import {compileFigmaFrames,figmaPreviewDocument} from './figmaWebsiteBuild.js'
import {indexPaintSources} from '../../supabase/functions/_shared/figmaPaintSources.js'

const box=(w,h)=>({x:0,y:0,width:w,height:h})
const image={type:'IMAGE',imageRef:'exact-photo',scaleMode:'FILL'}
const gradient={type:'GRADIENT_LINEAR',gradientStops:[{position:0,color:{r:0,g:0,b:0,a:0}},{position:1,color:{r:0,g:0,b:0,a:.8}}]}
const text={id:'1:5',type:'TEXT',name:'H1: Offer',characters:'Original editable offer',style:{fontSize:32}}
function inputs(){
 const desktop={id:'1:1',type:'FRAME',name:'Desktop',layoutMode:'VERTICAL',absoluteBoundingBox:box(1440,1000),children:[
  {id:'1:2',type:'FRAME',name:'Hero',layoutMode:'VERTICAL',layoutSizingVertical:'FIXED',absoluteBoundingBox:box(1440,579),fills:[image,gradient],children:[text]},
  {id:'1:3',type:'GROUP',name:'Architectural H',absoluteBoundingBox:box(26,28),children:[{id:'1:6',type:'VECTOR'},{id:'1:7',type:'VECTOR'}]},
  {id:'1:4',type:'FRAME',name:'Frosted glass',effects:[{type:'BACKGROUND_BLUR',radius:22}],fills:[{type:'SOLID',color:{r:0,g:0,b:0},opacity:.72}],layoutMode:'VERTICAL',children:[{...text,id:'1:8'}]}]}
 const plate={id:'9:2',name:'Anka paint · 1:2',type:'RECTANGLE',absoluteBoundingBox:box(1440,579),fills:structuredClone([image,gradient])}
 const doc={children:[{type:'CANVAS',name:'Anka · WordPress paint sources',children:[plate]}]}
 const compile=()=>compileFigmaFrames({fileKey:'Example',version:'123',desktop,mobile:{id:'2:1',type:'FRAME',name:'Mobile',layoutMode:'VERTICAL',children:[]},paintSources:indexPaintSources(doc)})
 return {doc,plate,desktop,compile}
}
test('verified paint stack is retained independently of editable copy and vector marks',()=>{
 const {compile}=inputs(),build=compile(),[hero,art,glass]=build.frames.desktop.children
 assert.deepEqual(build.assets.map(a=>[a.node_id,a.render_role]),[['9:2','paint'],['1:3','artwork']])
 assert.equal(hero.children[0].kind,'paint');assert.equal(hero.children[1].text,'Original editable offer')
 assert.equal(art.kind,'image');assert.equal(art.style.width,'26px')
 assert.equal(glass.style.backdropFilter,'blur(22px)');assert.equal(glass.style.backgroundColor,'#000000b8')
 assert.ok(build.issues.every(i=>i.severity!=='blocked'||i.code==='asset-pending'))
 for(const a of build.assets)a.bytes_base64='fixture'
 const html=figmaPreviewDocument(build,'desktop')
 assert.match(html,/<div data-figma-paint aria-hidden="true"><img alt=""/);assert.match(html,/Original editable offer/);assert.match(html,/backdrop-filter:blur\(22px\)/)
})
test('changed, ambiguous or decorated paint companions cannot stand in for the background',()=>{
 for(const alter of [
   x=>x.plate.fills.reverse(),x=>x.plate.absoluteBoundingBox.width--,x=>x.plate.cornerRadius=2,x=>x.plate.children=[text],
   x=>x.doc.children[0].children.push({...x.plate,id:'9:3'}),x=>x.doc.children[0].name='Ordinary designs'
 ]){
  const fixture=inputs();alter(fixture);const build=fixture.compile()
  assert.ok(build.issues.some(i=>i.code==='paint'&&i.severity==='blocked'));assert.ok(!build.assets.some(a=>a.render_role==='paint'))
  assert.ok(!build.assets.some(a=>a.node_id==='1:2'));assert.equal(build.frames.desktop.children[0].children[0].text,text.characters)
 }
})
test('vector group containing copy or a prototype interaction stays editable or blocked',()=>{
 const x=inputs();x.desktop.children[1].children.push({...text,id:'1:19'})
 let b=x.compile()
 assert.notEqual(b.frames.desktop.children[1].kind,'image')
 assert.equal(b.frames.desktop.children[1].children.at(-1).text,text.characters)
 x.desktop.children[1].children[0].interactions=[{trigger:{type:'ON_CLICK'},actions:[{type:'NODE'}]}]
 b=x.compile();assert.ok(b.issues.some(i=>i.node_id==='1:6'&&i.code==='interaction'&&i.severity==='blocked'))
})
test('unbounded or custom blur remains blocked',()=>{
 const x=inputs();x.desktop.children[2].effects=[{type:'BACKGROUND_BLUR',radius:129}]
 assert.ok(x.compile().issues.some(i=>i.code==='effects'&&i.severity==='blocked'))
})
