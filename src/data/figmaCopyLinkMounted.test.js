import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import {figmaCopyChecksum,orderApprovedFigmaCopy} from './figmaCopyLink.js'
import {compareFigmaPageCopy} from './figmaPageCopy.js'
const require=createRequire(resolve(process.env.FIGMA_TEST_DEPENDENCIES||'.','package.json'))
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client'),{transformSync}=require('esbuild')
const old='10000000-0000-4000-8000-000000000001',newer='10000000-0000-4000-8000-000000000002',page={id:'10000000-0000-4000-8000-000000000003',title:'Page',path:'/page/'},project={id:'project',organization_id:'org'}
const approvals=[{version_id:old,title:'Original',version:1,approved_at:'2026-12-10'},{version_id:newer,title:'Newer',version:2,approved_at:'2026-12-14'}]
const props=n=>n?.[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
async function mount(t,name,componentProps,rpc,invoke=async()=>({data:{}})){
 const env=mountedEnvironment(),prior=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT','ResizeObserver'].map(k=>[k,globalThis[k]]))
 Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}disconnect(){}}})
 const supabase={rpc,functions:{invoke}}
 const code=transformSync(readFileSync(new URL('../components/'+name+'.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code,mod={exports:{}}
 const Empty=()=>null
 new Function('require','module','exports','React',code)(path=>{
  if(path==='react')return React
  if(path.includes('/lib/supabase'))return {supabase}
  if(path.includes('figmaCopyLink'))return {figmaCopyChecksum,orderApprovedFigmaCopy}
  if(path.includes('figmaPageCopy'))return {compareFigmaPageCopy}
  if(path.includes('websitePageWorkspace'))return {pageWorkspacePath:()=>'/page?tab=content'}
  if(path.includes('figmaWebsiteBuild'))return {figmaPreviewDocument:()=>'<p>fixture</p>',validateFrameMappings:()=>{}}
  if(path.includes('AuthContext'))return {useAuth:()=>({user:{id:'actor'}})}
  if(path.includes('FigmaWorkshopMedia'))return {__esModule:true,default:({onChange})=>React.createElement('button',{onClick:()=>onChange(page.id,'fixture-slot',{version_id:'photo',video_version_id:'video'})},'Use fixture video'),useWorkshopPhotos:(_project,build,ready)=>{React.useEffect(()=>{ready?.(true)},[ready]);return {preview:build}}}
  return {__esModule:true,default:Empty}
 },mod,mod.exports,React)
 const root=createRoot(env.container);await act(async()=>root.render(React.createElement(mod.exports.default,componentProps)))
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
 const button=label=>elements(env.container,'button').find(n=>n.textContent===label)
 const click=async label=>act(async()=>props(button(label)).onClick())
 const select=async(label,value)=>act(async()=>props(elements(env.container,'select').find(n=>props(n)['aria-label']===label)).onChange({target:{value}}))
 return {env,click,select}
}
test('mapping defaults latest, selects older, preserves Workshop video and saves canonical checksum',async t=>{
 const calls=[],checksum=await figmaCopyChecksum('Original')
 const rpc=async(name)=>({data:name==='work_figma_settings'?{revision:4,file:{name:'Fixture'}}:name==='website_page_content_state'?{approved:approvals}:[]})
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
