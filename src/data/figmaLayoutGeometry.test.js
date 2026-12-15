import test from 'node:test'
import assert from 'node:assert/strict'
import {figmaLayoutGeometry} from '../../supabase/functions/_shared/figmaLayoutGeometry.js'

const frame = {type:'FRAME',absoluteBoundingBox:{x:200,y:-18,width:390,height:280}}
const text = {type:'TEXT',absoluteBoundingBox:{x:164.5,y:12,width:140,height:24}}

test('free layers preserve offsets, negative canvas coordinates, clipping and measured height',()=>{
  const parent = {...frame,children:[text],clipsContent:true,strokes:[{type:'SOLID'}],strokeWeight:2}
  assert.deepEqual(figmaLayoutGeometry(parent,null),{freeLayout:true,positioned:false,style:{position:'relative',height:'280px',overflow:'hidden'}})
  assert.deepEqual(figmaLayoutGeometry(text,parent).style,{position:'absolute',left:'-37.5px',top:'28px',width:'140px',height:'24px',maxWidth:'none'})
})

test('flex siblings retain normal document flow while absolute children use their parent',()=>{
  const float = {...text,layoutPositioning:'ABSOLUTE'}
  const parent = {...frame,layoutMode:'VERTICAL',children:[text,float]}
  assert.deepEqual(figmaLayoutGeometry(text,parent).style,{})
  assert.equal(figmaLayoutGeometry(float,parent).positioned,true)
  assert.deepEqual(figmaLayoutGeometry(parent,null).style,{position:'relative'})
})

test('fixed auto-layout keeps measured CTA height while flexible or invalid sizes stay natural',()=>{
 const n={...frame,layoutMode:'HORIZONTAL',layoutSizingVertical:'FIXED',absoluteBoundingBox:{x:0,y:0,width:342,height:48}}
 assert.deepEqual(figmaLayoutGeometry(n,frame).style,{position:'absolute',left:'-200px',top:'18px',width:'342px',height:'48px',maxWidth:'none',minHeight:'48px'})
 for(const [sizing,h,expected] of [['FIXED',76,'76px'],['HUG',48,undefined],['FILL',48,undefined],['FIXED',40000,undefined]]){
  const node={...n,layoutSizingVertical:sizing,absoluteBoundingBox:{...n.absoluteBoundingBox,height:h}}
  assert.equal(figmaLayoutGeometry(node,null).style.height,expected)
 }
})
test('missing, rotated, oversized and grid measurements retain the unsupported-layout signal',()=>{
  for(const child of [{...text,rotation:0.5},{type:'TEXT'},{...text,absoluteBoundingBox:{...text.absoluteBoundingBox,width:40000}}]){
    assert.equal(figmaLayoutGeometry({...frame,children:[child]},null).freeLayout,false)
    assert.equal(figmaLayoutGeometry(child,frame).positioned,false)
  }
  assert.equal(figmaLayoutGeometry({...frame,layoutMode:'GRID',children:[text]},null).freeLayout,false)
})
