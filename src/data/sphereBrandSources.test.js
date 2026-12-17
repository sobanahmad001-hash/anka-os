import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexBrandSources} from '../../supabase/functions/_shared/sphereBrandSources.js'

const frame=(id,name,children=[])=>({type:'FRAME',id,name,children})
const source=()=>({version:'v2',document:{children:[{name:'Final',children:[
 frame('1:1','Identity guidelines',[
  {type:'TEXT',characters:'Example',style:{fontFamily:'Valley Sans',fontSize:24}},
  {type:'VECTOR',fillGeometry:[{path:'M0 0L5 5Z'}],fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]},
  {type:'RECTANGLE',fills:[{type:'IMAGE',imageRef:'old'}],relativeTransform:[[1,0,8],[0,1,3]]}
 ]),
 frame('1:2','CCTV desktop'),frame('1:3','Other logo')
]}]}})
const job={file:'file',revision:2}
const index=data=>indexBrandSources(data,job)
const hash=async data=>(await index(data)).brand_hashes['1:1']

test('a website edit, canvas movement and other brand frames do not change the selected fingerprint',async()=>{
 const data=source()
 const [guide,page,other]=data.document.children[0].children
 guide.absoluteBoundingBox={width:600,height:800,x:10,y:100}
 guide.relativeTransform=[[1,0,10],[0,1,100]]
 const before=await index(data)
 data.version='v3'
 page.children=[{type:'TEXT',characters:'Buy now'}]
 other.name='New logo'
 guide.absoluteBoundingBox={x:45,y:30,height:800,width:600}
 guide.relativeTransform=[[1,0,45],[0,1,30]]
 guide.children[0].style={fontSize:24,fontFamily:'Valley Sans'}
 data.document.children[0].children.reverse()
 const after=await index(data)
 assert.match(before.brand_hashes['1:1'],/^[a-f0-9]{64}$/)
 assert.equal(after.brand_hashes['1:1'],before.brand_hashes['1:1'])
 assert.notEqual(after.brand_hashes['1:3'],before.brand_hashes['1:3'])
 assert.equal(after.brand_hashes['1:2'],undefined)
})

test('edits within a selected frame, including vector-only changes, alter its hash',async()=>{
 const before=await hash(source())
 for(const edit of [
  c=>c[0].characters='New',c=>c[0].style.fontFamily='Arial',
  c=>c[1].fills[0].color.r=0,c=>c[1].fillGeometry[0].path='M0 0L1 1Z',
  c=>c[2].fills[0].imageRef='new',c=>c[2].relativeTransform[0][2]++,c=>c.reverse()
 ]){
  const data=source()
  edit(data.document.children[0].children[0].children)
  assert.notEqual(await hash(data),before)
 }
 const data=source()
 data.document.children[0].children[0].name='Archived logo'
 assert.equal(await hash(data),undefined)
})

test('legacy migration reads the actual approved snapshot once and rejects unverifiable history',async()=>{
 const brand={version:3,file_key:'file',source_revision:2,file_version:'v1',frames:['1:1']}
 const old=source()
 old.version='v1'
 old.document.children[0].children[0].children[0].characters='Previously approved'
 let params
 const catalog=await indexBrandSources(source(),{...job,brand},async p=>{params=p;return old})
 assert.deepEqual(params,{geometry:'paths',version:'v1',ids:'1:1'})
 assert.equal(catalog.baseline.approval,3)
 assert.equal(catalog.baseline.brand_hashes['1:1'],await hash(old))
 assert.notEqual(catalog.baseline.brand_hashes['1:1'],catalog.brand_hashes['1:1'])
 for(const read of [()=>source(),()=>{throw Error('Unavailable')}]){
  assert.equal((await indexBrandSources(source(),{...job,brand},read)).baseline,undefined)
 }
 let reads=0
 for(const patch of [{file_key:'other'},{source_revision:1},{frame_hashes:{}},{file_version:'v2'}]){
  await indexBrandSources(source(),{...job,brand:{...brand,...patch}},()=>{reads++;return old})
 }
 assert.equal(reads,0)
})
