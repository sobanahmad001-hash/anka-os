import {compileFigmaFrames} from '../_shared/figmaWebsiteBuild.js'
import {indexPaintSources} from '../_shared/figmaPaintSources.js'
import {applyFigmaNavigation} from '../_shared/figmaNavigation.js'

function transcript(node:any):string[] {
  const own=node.kind==='disclosure'?[node.summary]:['heading','paragraph'].includes(node.kind)?[node.text]:[]
  return own.concat((node.children||[]).flatMap(transcript))
}
function normalized(text:string){return text.trim().replace(/\s+/gu,' ')}
async function hash(text:string){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}
export async function externalDesign(db:any,admin:any,user:string,body:any,file:string,read:()=>Promise<any>){
 const {data:source,error}=await db.rpc('page_figma_reference',{p_project:body.project,p_page:body.page,p_build:body.original})
 if(error||!source||source.file!==file)throw Error(error?.message||'The signed source or project connection changed.')
 let {saved_desktop:desktop,saved_mobile:mobile,version}=source
 if(body.mode==='current'){
   const design=await read(),nodes=new Map(),components=new Map()
   function visit(n:any,parent?:any){nodes.set(n.id,n);if(n.type==='COMPONENT'&&parent?.type==='COMPONENT_SET')components.set(n.id,{setId:parent.id,node:n});for(const c of n.children||[])visit(c,n)}
   visit(design.document)
   if(!design.frames.some((f:any)=>f.id===source.desktop)||!design.frames.some((f:any)=>f.id===source.mobile))throw Error('The original mapped desktop or mobile frame is unavailable.')
   const build=compileFigmaFrames({fileKey:file,version:design.version,desktop:nodes.get(source.desktop),mobile:nodes.get(source.mobile),components,paintSources:indexPaintSources(design.document)})
   const inventory=await db.rpc('website_manual_inventory',{p_org:body.org,p_project:body.project})
   if(inventory.error||!Array.isArray(inventory.data))throw Error('The project page inventory could not be verified.')
   applyFigmaNavigation(build,design.document,inventory.data)
   // This step checks the source wording. The normal importer subsequently
   // resolves prototype links and retains original assets before a build can execute.
   if(build.issues.some((issue:any)=>issue.severity==='blocked'&&issue.code!=='asset-pending'))
     throw Error('The current Figma layouts have conversion issues. Review the source before submission.')
   desktop=transcript(build.frames.desktop);mobile=transcript(build.frames.mobile);version=design.version
 }else if(body.mode!=='saved')throw Error('Select the saved or current Figma version.')
 if(!desktop.length||!mobile.length||normalized(desktop.join(' '))!==normalized(source.copy_text))throw Error('The desktop wording differs from the approved Work copy. Check the current Figma frames or the copy before recording.')
 const reference={mode:body.mode,file,desktop:source.desktop,mobile:source.mobile,version,checksum:source.checksum,
   copy_checksum:await hash(source.copy_text),desktop_checksum:await hash(JSON.stringify(desktop)),mobile_checksum:await hash(JSON.stringify(mobile))}
 const fingerprint=await hash(JSON.stringify([source.page,source.copy,source.original,reference]))
 if(body.action==='review-external-design')return {reference,fingerprint,desktop,mobile}
 if(body.fingerprint!==fingerprint||body.confirmed!==true||typeof body.client_required!=='boolean')throw Error('Review both original frames and confirm the exact selection.')
 const {error:check}=await admin.rpc('attest_page_figma_reference',{p_project:body.project,p_page:body.page,p_copy:source.copy,
   p_build:source.original,p_actor:user,p_request:body.request,p_reference:reference})
 if(check)throw Error('The checked design could not be recorded. Reopen the original selection.')
 const result=await db.rpc('record_page_figma_design',{p_project:body.project,p_page:body.page,p_request:body.request,p_client_required:body.client_required})
 if(result.error)throw Error(result.error.message)
 return {design:result.data}
}
