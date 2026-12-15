import {applyWorkshopMedia,originalResponse,originalClipResponse,sameWorkshopMedia} from './workshopMedia.ts'
import {retainBuildAssets} from './buildAssets.ts'

const version='11111111-1111-4111-8111-111111111111'
const photo={id:version,asset_id:'root',version_number:2,asset:{name:'Project exterior'},mime_type:'image/png',
 review:[{id:'decision',object_checksum:'2'.repeat(64)}]}
const photoLayer=()=>({id:'desktop:1:2',node_id:'1:2',breakpoint:'desktop'})
const fixture=()=>({source:{file_key:'fixture',file_version:'v1'},frames:{desktop:{asset_id:'desktop:1:2',alt:'Layer 2'}},
 assets:[photoLayer()],issues:[{node_id:'1:2',breakpoint:'desktop',severity:'blocked',code:'asset-pending'}],executable:false})
const mapping={page_id:'home',workshop_media:{'desktop:1:2':{version_id:version,alt:'An accessible entrance'}}}

Deno.test('exact project-approved photo replaces one frame layer, preserves alt text and requires no Figma asset export',async()=>{
 const build=fixture()
 applyWorkshopMedia([{page_id:'home',build}],[mapping],[photo])
 await retainBuildAssets([build],'unused',()=>{throw Error('The Workshop image must not be exported from Figma')})
 if(!build.executable||build.issues.length||build.frames.desktop.alt!=='An accessible entrance'||
   !sameWorkshopMedia(mapping,build)||sameWorkshopMedia({workshop_media:{}},build))throw Error('Placement mismatch')
 if(JSON.stringify(build).includes('bytes_base64')||!JSON.stringify(build).includes(photo.review[0].object_checksum))throw Error('Expected an immutable version and checksum')
})

Deno.test('a reviewed background matches the exact pinned full-scale PNG without embedding its bytes',async()=>{
 const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDEsAAAAASUVORK5CYII='),c=>c.charCodeAt(0))
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
 const approved={...photo,review:[{id:'decision',object_checksum:hash}]}
 const request={page_id:'home',workshop_media:{'desktop:1:2':{version_id:version,alt:''}}}
 const build:any=fixture()
 Object.assign(build.assets[0],{render_role:'paint',source_node_id:'1:9',image_ref:'cropped-photo'})
 build.frames.desktop={id:'1:9',kind:'group',children:[{id:'1:2',kind:'paint',asset_id:'desktop:1:2',alt:'',style:{}},{id:'2:1',kind:'heading',text:'Editable heading'}]}
 const originalGeometry=JSON.stringify(build.frames)
 applyWorkshopMedia([{page_id:'home',build}],[request],[approved])
 await retainBuildAssets([build],'fixture',async input=>{
  const url=new URL(String(input))
  if(url.hostname!=='api.figma.com')return new Response(bytes)
  if(url.searchParams.get('version')!=='v1'||url.searchParams.get('ids')!=='1:2'||url.searchParams.get('scale')!=='1')throw Error('Unpinned background')
  return Response.json({images:{'1:2':'https://s3.amazonaws.com/fixture/plate'}})
 })
 const a=build.assets[0]
 if(a.bytes_base64||a.byte_length!==bytes.length||a.width!==1||a.checksum!==hash||a.workshop.review_id!=='decision'||!build.executable||!sameWorkshopMedia(request,build)||JSON.stringify(build.frames)!==originalGeometry)throw Error('Background identity, layout, or approval lost')
 a.workshop.checksum='0'.repeat(64)
 let mismatch=false
 try{await retainBuildAssets([build],'fixture',async input=>String(input).includes('api.figma.com')?Response.json({images:{'1:2':'https://s3.amazonaws.com/fixture/plate'}}):new Response(bytes))}catch(e){mismatch=String(e).includes('exact approved PNG')}
 if(!mismatch)throw Error('Different artwork was accepted')
})

Deno.test('photo backgrounds cannot replace vector art, plain gradients or videos',()=>{
 for(const [attrs,choice] of [
  [{render_role:'artwork',source_node_id:'2:3',image_ref:'pic'},{}],
  [{render_role:'paint',source_node_id:'2:3'},{}],
  [{render_role:'paint',image_ref:'pic'},{}],
  [{render_role:'paint',source_node_id:'2:3',image_ref:'pic'},{video_version_id:version}],
  [{render_role:'paint',source_node_id:'2:3',image_ref:'pic'},{alt:'not decorative'}]
 ]){
  const build=fixture();Object.assign(build.assets[0],attrs)
  const choiceMap={page_id:'home',workshop_media:{'desktop:1:2':{version_id:version,alt:'',...choice}}}
  let rejected=false
  try{applyWorkshopMedia([{page_id:'home',build}],[choiceMap],[photo])}catch{rejected=true}
  if(!rejected)throw Error('Invalid background mapping accepted')
 }
})

Deno.test('a missing project approval, stale layer, or changed alt text cannot replay the placement',()=>{
 for(const [m,options] of [[mapping,[]],[{...mapping,workshop_media:{wrong:{version_id:version,alt:'door'}}},[photo]]] as const){
  let rejected=false
  try{applyWorkshopMedia([{page_id:'home',build:fixture()}],[m],[...options])}catch{rejected=true}
  if(!rejected)throw Error('Stale placement accepted')
 }
 const build=fixture()
 applyWorkshopMedia([{page_id:'home',build}],[mapping],[photo])
 if(sameWorkshopMedia({...mapping,workshop_media:{'desktop:1:2':{version_id:version,alt:'changed'}}},build))throw Error('Changed alt text replayed')
})

Deno.test('preview and draft original must agree with the approved checksum',async()=>{
 const bytes=new Uint8Array(24);bytes.set([137,80,78,71,13,10,26,10]);bytes[19]=1;bytes[23]=1
 const sum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
 const admin={storage:{from:()=>({download:()=>({data:new Blob([bytes])})})}}
 const row={...photo,review:[{id:'decision',object_checksum:sum}],byte_size:24,storage_path:'org/fixture'}
 const result=await originalResponse(admin,row,{})
 if(result.status!==200||new Uint8Array(await result.arrayBuffer())[0]!==137)throw Error('Original unavailable')
 let rejected=false
 try{await originalResponse(admin,{...row,review:photo.review},{})}catch{rejected=true}
 if(!rejected)throw Error('Changed original accepted')
})

Deno.test('clips are shared to one page and use a distinct reviewed poster in exact replay',async()=>{
 const id='22222222-2222-4222-8222-222222222222'
 const clip={page_id:'home',version_id:id,name:'Motion',mime_type:'video/mp4',checksum:'3'.repeat(64),byte_length:24}
 const m={...mapping,workshop_media:{'desktop:1:2':{...mapping.workshop_media['desktop:1:2'],video_version_id:id}}}
 const build:any=fixture()
 applyWorkshopMedia([{page_id:'home',build}],[m],[photo],[clip])
 if(build.frames.desktop.kind!=='video'||build.frames.desktop.poster_id!=='desktop:1:2:poster'||build.assets[1].workshop.version_id!==version||build.assets[0].workshop.checksum!==clip.checksum||!sameWorkshopMedia(m,build)||sameWorkshopMedia(mapping,build))throw Error('Lost the exact clip and poster')
 let failures=0
 for(const wrong of [{...clip,page_id:'another'}, {...clip,mime_type:'image/png'}]){
  try{applyWorkshopMedia([{page_id:'home',build:fixture()}],[m],[photo],[wrong])}catch{failures++}
 }
 const png=new Uint8Array(24);png.set([137,80,78,71,13,10,26,10])
 try{await originalClipResponse({storage:{from:()=>({download:async()=>({data:new Blob([png])})})}},{...clip,bucket:'design-generated-video',path:'clip'}, {})}catch{failures++}
 if(failures!==3)throw Error('Foreign clip or poster disguised as a clip was accepted')
})
