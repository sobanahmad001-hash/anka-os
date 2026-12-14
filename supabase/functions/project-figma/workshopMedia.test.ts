import {applyWorkshopMedia,originalResponse,originalClipResponse,sameWorkshopMedia} from './workshopMedia.ts'
import {retainBuildAssets} from './buildAssets.ts'

const version='11111111-1111-4111-8111-111111111111'
const photo={id:version,asset_id:'root',version_number:2,asset:{name:'HomeSentra exterior'},mime_type:'image/png',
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
