import {compileFigmaFrames,validateFrameMappings} from '../src/data/figmaWebsiteBuild.js'
import {applyWorkshopMedia,publicPhoto} from '../supabase/functions/project-figma/workshopMedia.ts'
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
export const project={id:id(1),organization_id:id(2),owner_id:id(3)}
export const pages=[{id:id(4),title:'Buyer',path:'/buyer/'},{id:id(5),title:'Seller',path:'/seller/'}]
export const useAuth=()=>({user:{id:id(3)}})
const state=JSON.parse(localStorage.getItem('figma-build-fixture')||'{"rows":[],"version":"v1"}')
const persist=()=>localStorage.setItem('figma-build-fixture',JSON.stringify(state))
function frame(n,title,size){return {id:n+':1',name:title,type:'FRAME',layoutMode:'VERTICAL',itemSpacing:24,paddingTop:40,paddingRight:24,paddingBottom:40,paddingLeft:24,absoluteBoundingBox:{width:size===48?1200:390,height:600},fills:[{type:'SOLID',color:{r:.96,g:.94,b:.9}}],children:[{id:n+':2',type:'TEXT',name:'H1: title',characters:title+' with a clear plan',style:{fontSize:size,fontWeight:600}},{id:n+':3',type:'TEXT',name:'Description',characters:'A page-specific editable fixture, using the exact selected source copy.',style:{fontSize:18}},{id:n+':4',type:'TEXT',name:'CTA',characters:'Talk about your next step',style:{fontSize:18,hyperlink:{url:'/contact/'}}}]}}
const nodes=[frame(1,'Buyer',48),frame(2,'Buyer',30),frame(3,'Seller',48),frame(4,'Seller',30)]
const photo={id:id(40),asset_id:id(41),asset:{name:'Workshop entrance'},version_number:1,mime_type:'image/png',
 review:[{id:id(42),object_checksum:'e'.repeat(64)}]}
for(const n of nodes.slice(0,2))n.children.push({id:n.id.split(':')[0]+':5',type:'RECTANGLE',name:'Entrance photo',fills:[{type:'IMAGE',imageRef:'fixture'}]})
const picture=document.createElement('canvas')
picture.width=80;picture.height=20;picture.getContext('2d').fillRect(0,0,40,20)
window.figmaFixture={state,changeSource:()=>{state.version='v2';persist()}}
export const supabase={
 rpc:async(name,args)=>{
  if(name==='work_figma_settings')return {data:{revision:1,file:{id:id(6),file_key:'FixtureFile',name:'Disposable Buyer and Seller'},manage:true}}
  if(name==='website_figma_history')return {data:[...state.rows].reverse()
   .filter(r=>!args.p_page||r.evidence.page_id===args.p_page)
   .map(({id,author_id,created_at,evidence:{action,page_id,version_id,checksum,build}})=>({id,author_id,created_at,evidence:{action,page_id,version_id,checksum,file_version:build?.source.file_version}}))}
  if(name==='read_website_figma_build_request')return {data:state.rows.filter(r=>args.p_ids.includes(r.id)&&r.evidence.action==='website_figma_build')}
  if(name==='website_page_content_state')return {data:{approved:[],selected_approval:null}}
  if(name==='website_figma_draft_target')return {data:{target_id:id(20),base_url:'https://figma-fixture.example.test',site_id:id(21)}}
  if(name==='approve_website_figma_build'){
   const row=state.rows.find(r=>r.id===args.p_version);if(!row||row.evidence.checksum!==args.p_checksum)return {error:Error('Exact source required')}
   const approval={id:args.p_request,author_id:id(3),created_at:new Date().toISOString(),evidence:{action:'website_figma_build_approval',page_id:args.p_page,version_id:row.id}}
   if(!state.rows.some(r=>r.id===approval.id))state.rows.push(approval);persist();return {data:approval}
  }
  return {error:Error('Unsupported fixture RPC '+name)}
 },
 functions:{invoke:async(_name,{body})=>{
  const frames=nodes.map(n=>({id:n.id,name:n.name+' '+(n.id.startsWith('1')||n.id.startsWith('3')?'Desktop':'Mobile'),page:'Fixture pages'}))
  if(body.action==='frames')return {data:{version:state.version,frames}}
  if(body.action==='list-workshop-photos')return {data:{photos:[publicPhoto(photo)],more:false}}
  if(body.action==='workshop-photo')return {data:await new Promise(resolve=>picture.toBlob(resolve))}
  if(body.version!==state.version)return {data:{error:'The Figma source changed. Refresh frames and review the new version.'}}
  validateFrameMappings(body.mappings,pages,frames)
  const sources=body.mappings.map(m=>({...m,build:compileFigmaFrames({fileKey:'FixtureFile',version:state.version,desktop:nodes.find(n=>n.id===m.desktop),mobile:nodes.find(n=>n.id===m.mobile)})}))
  if(body.action==='inspect-media')return {data:{pages:sources.map(s=>({page_id:s.page_id,slots:s.build.assets.map(a=>({id:a.id,name:'Entrance photo',breakpoint:a.breakpoint}))}))}}
  applyWorkshopMedia(sources,body.mappings,[photo])
  for(const {build} of sources){
   for(const a of build.assets.filter(a=>!a.workshop))a.bytes_base64=picture.toDataURL().split(',')[1]
   build.issues=build.issues.filter(i=>i.code!=='asset-pending')
   build.executable=!build.issues.some(i=>i.severity==='blocked')
  }
  if(body.action==='preview-build')return {data:{sources,version:state.version}}
  if(body.action==='save-build'){
   for(const s of sources)if(!state.rows.some(r=>r.id===s.id))state.rows.push({id:s.id,created_at:new Date().toISOString(),author_id:id(3),evidence:{action:'website_figma_build',page_id:s.page_id,work_item_id:id(10),checksum:'a'.repeat(64),build:s.build}})
   persist();return {data:{saved:sources,version:state.version}}
  }
  return {error:Error('Unsupported fixture action')}
 }}
}
