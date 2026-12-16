import * as indexTools from '../../supabase/functions/_shared/sphereDesignIndex.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import {figmaCopyChecksum,orderApprovedFigmaCopy} from './figmaCopyLink.js'
import {compareFigmaPageCopy} from './figmaPageCopy.js'
import {pageWorkspacePath} from './websitePageWorkspace.js'
const require=createRequire(resolve(process.env.FIGMA_TEST_DEPENDENCIES||'.','package.json'))
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client'),{transformSync}=require('esbuild')
const old='10000000-0000-4000-8000-000000000001',newer='10000000-0000-4000-8000-000000000002',page={id:'10000000-0000-4000-8000-000000000003',title:'Page',path:'/page/'},project={id:'project',organization_id:'org'}
const approvals=[{version_id:old,title:'Original',version:1,approved_at:'2026-12-10'},{version_id:newer,title:'Newer',version:2,approved_at:'2026-12-14'}]
const props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
function loadComponent(name,resolveImport){
 const code=transformSync(readFileSync(new URL('../components/'+name+'.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code,mod={exports:{}}
 new Function('require','module','exports','React',code)(resolveImport,mod,mod.exports,React)
 return mod.exports
}
async function mount(t,name,componentProps,rpc,invoke=async()=>({data:{}})){
 const env=mountedEnvironment(),prior=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT','ResizeObserver'].map(k=>[k,globalThis[k]]))
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}disconnect(){}}})
 const supabase={rpc,functions:{invoke}}
 const Empty=()=>null
 const component=loadComponent(name,path=>{
  if(path==='react')return React
  if(path.includes('sphereDesignIndex'))return indexTools
  if(path.endsWith('/FigmaOriginalFrames.jsx'))return loadComponent('FigmaOriginalFrames',require)
  if(path.includes('/lib/supabase'))return {supabase}
  if(path.includes('figmaCopyLink'))return {figmaCopyChecksum,orderApprovedFigmaCopy}
  if(path.includes('figmaPageCopy'))return {compareFigmaPageCopy}
  if(path.includes('websitePageWorkspace'))return {pageWorkspacePath}
  if(path.includes('figmaWebsiteBuild'))return {figmaPreviewDocument:()=>'<p>fixture</p>',validateFrameMappings:()=>{}}
  if(path.includes('AuthContext'))return {useAuth:()=>({user:{id:'actor'}})}
  if(path.includes('FigmaWorkshopMedia'))return {__esModule:true,default:({onChange})=>React.createElement('button',{onClick:()=>onChange(page.id,'fixture-slot',{version_id:'photo',video_version_id:'video'})},'Use fixture video'),useWorkshopPhotos:(_project,build,ready)=>{React.useEffect(()=>{ready?.(true)},[ready]);return {preview:build}}}
  return {__esModule:true,default:Empty}
 })
 const root=createRoot(env.container);await act(async()=>root.render(React.createElement(component.default,componentProps)))
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
 const button=label=>elements(env.container,'button').find(n=>n.textContent===label)
 const click=async label=>act(async()=>props(button(label)).onClick())
 const select=async(label,value)=>act(async()=>props(elements(env.container,'select').find(n=>props(n)['aria-label']===label)).onChange({target:{value}}))
 return {env,click,select}
}
test('reviewed photo backgrounds identify the Figma plate and only normal image layers offer video',async t=>{
 const selected={version_id:old,alt:''}
 const slots=[{page_id:page.id,slots:[{id:'header',name:'Hero background',breakpoint:'desktop',plate_node_id:'404:1923'},{id:'portrait',name:'Engineer',breakpoint:'mobile'}]}]
 const changes=[]
 const f=await mount(t,'FigmaWorkshopMedia',{project,pages:[page],slots,photos:[{version_id:old,name:'Original PNG',version_number:1}],mappings:[{page_id:page.id,workshop_media:{header:selected,portrait:selected}}],onChange:(...args)=>changes.push(args)})
 assert.match(f.env.container.textContent,/approved 1× PNG of Figma layer 404:1923/)
 assert.equal(elements(f.env.container,'input').length,1)
 assert.equal(elements(f.env.container,'button').filter(b=>b.textContent==='Add a Workshop video using this poster').length,1)
 await act(async()=>props(elements(f.env.container,'select')[0]).onChange({target:{value:old}}))
 assert.deepEqual(changes,[[page.id,'header',selected]])
})

test('mapping defaults latest, selects older, preserves Workshop video and saves canonical checksum',async t=>{
 const calls=[],reads=[],checksum=await figmaCopyChecksum('Original')
 const rpc=async(name,args)=>{
  reads.push({name,args})
  return {data:name==='work_figma_settings'?{revision:4,file:{name:'Fixture'}}:name==='website_page_content_state'?{approved:approvals}:[]}
 }
 const invoke=async(_name,{body})=>{calls.push(body);if(body.action==='frames')return {data:{version:'figma-v1',frames:[{id:'1:2',name:'Desktop',page:'Page'},{id:'1:3',name:'Mobile',page:'Page'}]}};if(body.action==='inspect-media')return {data:{pages:[]}};if(body.action==='list-workshop-photos')return {data:{photos:[]}};if(body.action==='save-build')return {data:{saved:[{}]}};return {data:{version:'figma-v1',sources:body.mappings.map(m=>({id:m.id,page_id:m.page_id,build:{source:{desktop_width:1200,mobile_width:390,content:{version_id:m.content_version_id,checksum}},assets:[],issues:[],executable:true}}))}}}
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages:[page]},rpc,invoke)
 await f.click('Choose frames from bound file');await f.select('Page desktop frame','1:2');await f.select('Page mobile frame','1:3')
 assert.equal(props(elements(f.env.container,'select').find(n=>props(n)['aria-label']==='Page approved page copy')).value,newer)
 await f.click('Choose Workshop media');await f.click('Use fixture video');await f.select('Page approved page copy',old)
 await f.click('Preview mapped pages')
 const preview=calls.find(c=>c.action==='preview-build');assert.equal(preview.mappings[0].content_version_id,old);assert.equal(preview.mappings[0].workshop_media['fixture-slot'].video_version_id,'video')
 await act(async()=>props(elements(f.env.container,'input').find(n=>props(n).type==='checkbox')).onChange({target:{checked:true}}))
 await f.click('Save reviewed source versions')
 const saved=calls.find(c=>c.action==='save-build');assert.equal(saved.mappings[0].content_version_id,old);assert.equal(saved.mappings[0].content_checksum,checksum)
 const scope={p_org:project.organization_id,p_project:project.id},pageScope={...scope,p_page:page.id}
 assert.deepEqual(reads.filter(r=>r.name==='website_figma_history').map(r=>r.args),[pageScope,pageScope])
 assert.deepEqual(reads.filter(r=>r.name==='work_figma_settings').map(r=>r.args),[scope,scope])
})
test('multi-page mapping reads project history and connection settings at project scope',async t=>{
 const calls=[],scope={p_org:project.organization_id,p_project:project.id}
 const pages=[page,{id:'other',title:'Other'}]
 const summaries=pages.map(p=>({id:'build-'+p.id,evidence:{action:'website_figma_build',page_id:p.id,checksum:p.id,file_version:'v1'}}))
 const rpc=async(name,args)=>{
  calls.push({name,args})
  if(name==='website_figma_history')return {data:summaries}
  if(name==='read_website_figma_build_request'){
   const summary=summaries.find(s=>s.id===args.p_ids[0])
   return {data:[{...summary,evidence:{...summary.evidence,build:{source:{file_key:'file',file_version:'v1'},assets:[],issues:[],frames:{}}}}]}
  }
  return {data:null}
 }
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages},rpc)
 assert.deepEqual(calls.slice(0,2),[{name:'work_figma_settings',args:scope},{name:'website_figma_history',args:scope}])
 const opened=()=>calls.filter(c=>c.name==='read_website_figma_build_request').map(c=>c.args)
 assert.deepEqual(opened(),[{...scope,p_ids:[summaries[0].id]}])
 await f.select('Saved page build','other')
 assert.deepEqual(opened(),summaries.map(s=>({...scope,p_ids:[s.id]})))
 assert.match(f.env.container.textContent,/Other · Saved Figma build/)
})
test('saved comparison pins old linked version despite newer approval',async t=>{
 const checksum=await figmaCopyChecksum('Original'),calls=[]
 const rpc=async(name,args)=>{calls.push({name,args});return {data:name==='website_page_content_state'?{approved:approvals,selected_approval:approvals[0]}:{id:old,body:'Original'}}}
 const f=await mount(t,'FigmaPageCopyReview',{project,page,build:{source:{content:{version_id:old,checksum}},frames:{desktop:{text:'Original'},mobile:{text:'Original'}}}},rpc)
 await act(async()=>props(elements(f.env.container,'details')[0]).onToggle({currentTarget:{open:true}}))
 await act(async()=>{await new Promise(r=>setTimeout(r,20))})
 assert.equal(calls[0].args.p_version,old);assert.equal(calls[1].args.p_id,old)
 assert.match(f.env.container.textContent,/Linked approved copy: Original · v1/);assert.doesNotMatch(f.env.container.textContent,/Newer/)
 assert.match(props(elements(f.env.container,'a')[0]).href,new RegExp('reviewVersion='+old))
})
test('mapping with no approved copy stays explicitly unlinked',async t=>{
 const calls=[]
 const rpc=async name=>({data:name==='work_figma_settings'?{revision:4,file:{name:'Fixture'}}:name==='website_page_content_state'?{approved:[]}:[]})
 const invoke=async(_name,{body})=>{calls.push(body);return {data:body.action==='frames'?{version:'v1',frames:[{id:'1:2',name:'Desktop',page:'Page'},{id:'1:3',name:'Mobile',page:'Page'}]}:{version:'v1',sources:body.mappings.map(m=>({id:m.id,page_id:m.page_id,build:{source:{content:null},assets:[],issues:[],executable:true}}))}}}
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages:[page]},rpc,invoke)
 await f.click('Choose frames from bound file');await f.select('Page desktop frame','1:2');await f.select('Page mobile frame','1:3');await f.click('Preview mapped pages')
 assert.equal(calls.find(c=>c.action==='preview-build').mappings[0].content_version_id,null)
 assert.match(f.env.container.textContent,/this page has no approved copy/)
})
test('legacy no-link build is transparent and does not silently read latest copy',async t=>{
 let reads=0;const f=await mount(t,'FigmaPageCopyReview',{project,page,build:{source:{},frames:{}}},async()=>{reads++;return {data:{}}})
 await act(async()=>props(elements(f.env.container,'details')[0]).onToggle({currentTarget:{open:true}}))
 assert.match(f.env.container.textContent,/No linked copy/);assert.equal(reads,0)
})
test('linked checksum failure never substitutes newer wording',async t=>{
 const f=await mount(t,'FigmaPageCopyReview',{project,page,build:{source:{content:{version_id:old,checksum:'a'.repeat(64)}},frames:{}}},async name=>({data:name==='website_page_content_state'?{selected_approval:approvals[0]}:{id:old,body:'Changed'}}))
 await act(async()=>props(elements(f.env.container,'details')[0]).onToggle({currentTarget:{open:true}}));await act(async()=>{await new Promise(r=>setTimeout(r,20))})
 assert.match(f.env.container.textContent,/checksum could not be verified/);assert.doesNotMatch(f.env.container.textContent,/Linked approved copy:/)
})
test('original mapped frames open before conversion and survive a failed conversion',async t=>{
 const calls=[]
 const rpc=async name=>({data:name==='work_figma_settings'?{revision:3,file:{file_key:'FixtureKey'}}:name==='website_page_content_state'?{approved:[]}:[]})
 const invoke=async(_name,{body})=>{
  calls.push(body.action)
  if(body.action==='frames')return {data:{version:'357100',frames:[{id:'2:3',name:'Desktop',page:'Home'},{id:'2:4',name:'Mobile',page:'Home'}]}}
  return {error:new Error('Unavailable')}
 }
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages:[page]},rpc,invoke)
 await f.click('Choose frames from bound file');await f.select('Page desktop frame','2:3');await f.select('Page mobile frame','2:4')
 assert.equal(elements(f.env.container,'iframe').length,0)
 await f.click('View original Figma design')
 const original=()=>new URL(props(elements(f.env.container,'iframe')[0]).src)
 assert.equal(original().origin,'https://embed.figma.com');assert.equal(original().pathname,'/proto/FixtureKey')
 assert.equal(original().searchParams.get('node-id'),'2-3');assert.equal(original().searchParams.get('version-id'),'357100')
 await f.click('Mobile');assert.equal(original().searchParams.get('starting-point-node-id'),'2:4')
 assert.deepEqual(calls,['frames']);await f.click('Preview mapped pages')
 assert.equal(original().searchParams.get('node-id'),'2-4');assert.equal(original().searchParams.get('version-id'),'357100')
 const source=new URL(props(elements(f.env.container,'a').find(a=>a.textContent==='Open this frame in Figma')).href)
 assert.equal(source.origin,'https://www.figma.com');assert.equal(source.searchParams.get('version-id'),'357100');assert.equal(source.searchParams.get('node-id'),'2-4')
 const work=new URL(props(elements(f.env.container,'a').find(a=>a.textContent.includes('Work card'))).href,'https://app.example')
 assert.equal(work.searchParams.get('pipelineCard'),'page:'+page.id);assert.equal(work.searchParams.get('pageArea'),'content')
 await f.click('Hide original Figma design');assert.equal(elements(f.env.container,'iframe').length,0)
 assert.deepEqual(calls,['frames','preview-build'])
})
test('missing version or unsupported source cannot embed a different design',async t=>{
 const f=await mount(t,'FigmaOriginalFrames',{pageTitle:'Page',fileKey:'https://other.invalid',version:'',desktop:'2:3',mobile:'2:4'},async()=>({}))
 assert.equal(elements(f.env.container,'button').length,0);assert.equal(elements(f.env.container,'iframe').length,0)
})
test('saved original reopens its own file and version after a project reconnect',async t=>{
 const build={source:{file_key:'OriginalFile',file_version:'5581',desktop_id:'35:65',mobile_id:'44:29'},frames:{},assets:[],issues:[],executable:false}
 const row={id:'saved',evidence:{action:'website_figma_build',page_id:page.id,build}}
 const earlier={id:'historical',evidence:{action:'website_figma_build',page_id:page.id,file_version:'5580'}}
 const summary={id:row.id,evidence:{action:'website_figma_build',page_id:page.id,file_version:'5581'}}
 const rpc=async(name,args)=>{
  if(name==='work_figma_settings')return {data:{revision:5,file:{file_key:'Replacement',name:'Replacement'}}}
  if(name==='website_figma_history')return {data:[summary,earlier]}
  if(name==='read_website_figma_build_request'){
   assert.deepEqual(args,{p_org:project.organization_id,p_project:project.id,p_ids:[row.id]})
   return {data:[row]}
  }
  return {data:null}
 }
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages:[page]},rpc)
 await f.click('View original Figma design');await f.click('Mobile')
 const frame=elements(f.env.container,'iframe').find(n=>props(n).title.includes('original mobile'))
 const url=new URL(props(frame).src)
 assert.match(f.env.container.textContent,/historical · Figma 5580/);assert.equal(url.pathname,'/proto/OriginalFile');assert.equal(url.searchParams.get('version-id'),'5581')
 assert.equal(url.searchParams.get('starting-point-node-id'),'44:29')
 assert.equal(elements(f.env.container,'button').some(n=>n.textContent==='Approve this version for WordPress draft'),false)
})

test('scanned page pair prefills both selectors, excludes logos and never publishes',async t=>{
 const frames=[{id:'1:2',name:'Page Desktop',page:'Website',kind:'website'},{id:'1:3',name:'Page Mobile',page:'Website',kind:'website'},{id:'2:2',kind:'brand',name:'Logo',page:'Identity'}]
 const rpc=async name=>({data:{
  work_figma_settings:{revision:4,file:{name:'Fixture',file_key:'FixtureA'}},
  website_figma_history:[],website_page_content_state:{approved:approvals},
  sphere_delivery:{source:{revision:4,file_key:'FixtureA',file_version:'101',catalog:{frames},pins:{[page.id]:{version:'101',desktop:'1:2',mobile:'1:3'}}}}
 }[name]})
 let external=0
 const f=await mount(t,'WebsiteFigmaBuild',{project,pages:[page]},rpc,async()=>{external++;return {data:{}}})
 const selects=elements(f.env.container,'select')
 for(const [label,id] of [['Page desktop frame','1:2'],['Page mobile frame','1:3']]){
  const select=selects.find(n=>props(n)['aria-label']===label)
  assert.equal(props(select).value,id)
  assert.doesNotMatch(select.textContent,/Logo/)
 }
 assert.equal(external,0)
})
