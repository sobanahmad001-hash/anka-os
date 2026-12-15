import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyFigmaNavigation} from '../../supabase/functions/_shared/figmaNavigation.js'
import {figmaPreviewDocument} from './figmaWebsiteBuild.js'

function fixture() {
 const paragraph={id:'1:2',kind:'paragraph',name:'Quote',text:'Quote',children:[],style:{}}
 const target={id:'1:3',kind:'group',name:'Form',children:[],style:{}}
 const menu={id:'1:4',kind:'group',name:'Menu',children:[],style:{}}
 const desktop={id:'1:1',kind:'group',name:'Desktop',children:[paragraph,target,menu],style:{}}
 return {frames:{desktop,mobile:{...desktop,id:'2:1',children:[]}},issues:[{breakpoint:'desktop',code:'interaction',node_id:'1:2',severity:'blocked'},{breakpoint:'desktop',code:'interaction',node_id:'1:4',severity:'blocked'}],assets:[],executable:false}
}
const file=entries=>({children:[{type:'CANVAS',name:'Anka · Website navigation',children:[{type:'TEXT',name:'Navigation for 1:1',characters:JSON.stringify(entries)}]}]})
test('only the three supported enquiry fragments travel on a known project page',()=>{
 const path='/services/visits/'
 for(const fragment of ['hs-quote','hs-contact','hs-postcode']){
  const build=fixture()
  applyFigmaNavigation(build,file([{source:'1:2',label:'Quote',path,fragment}]),[{path:path.slice(0,-1)}])
  assert.equal(build.frames.desktop.children[0].href,path+'#'+fragment)
 }
 for(const dest of [{path:'/missing/',fragment:'hs-quote'},{path,fragment:'anything'},{path,fragment:'hs-contact?email=x'},{section:'1:3',fragment:'hs-quote'},{pending:true,fragment:'hs-quote'}]){
  assert.throws(()=>applyFigmaNavigation(fixture(),file([{source:'1:2',label:'Quote',...dest}]),[{path}]))
 }
})
test('source-pinned navigation preserves a quote destination, renders a keyboard menu and retains the missing-page release hold',()=>{
 const build=fixture()
 applyFigmaNavigation(build,file([{source:'1:2',label:'Quote',section:'1:3'},{source:'1:4',label:'Menu',items:[{label:'CCTV',path:'/cctv/'},{label:'About',pending:true}]}]),[{path:'/cctv/'}])
 assert.equal(build.executable,true)
 assert.deepEqual(build.issues.map(i=>i.code),['navigation-publication-hold'])
 const html=figmaPreviewDocument(build,'desktop')
 for(const value of ['href="#anka-layer-1-3"','id="anka-layer-1-3"','popovertarget="menu-anka-layer-1-4"','<nav popover','href="/cctv/"'])assert.ok(html.includes(value),value)
 assert.ok(!html.includes('href="/about/"'))
})
test('navigation cannot approve changed text, unknown destinations or unrelated interactions',()=>{
 for(const dest of [{path:'//elsewhere.test'},{path:'/missing/'},{section:'2:3'},{path:'/wp-admin/'}]){
  assert.throws(()=>applyFigmaNavigation(fixture(),file([{source:'1:2',label:'Quote',...dest}]),[{path:'/wp-admin/'}]))
 }
 assert.throws(()=>applyFigmaNavigation(fixture(),file([{source:'1:2',label:'Changed',section:'1:3'}]),[]))
 const build=fixture()
 applyFigmaNavigation(build,file([{source:'1:2',label:'Quote',section:'1:3'}]),[])
 assert.equal(build.executable,false)
 assert.equal(build.issues[0].node_id,'1:4')
})

test('semantic menus remove their replaced icons from export while retaining other frame artwork',()=>{
 const build=fixture()
 const icon={id:'1:5',kind:'image',asset_id:'desktop:1:5',name:'Icon',children:[],style:{backgroundColor:'#fafafa'}}
 build.frames.desktop.children[2].children.push(icon)
 build.assets.push({id:icon.asset_id,node_id:icon.id,breakpoint:'desktop'},{id:'mobile:3:2',node_id:'3:2',breakpoint:'mobile'})
 build.issues.push({code:'asset-pending',node_id:icon.id,breakpoint:'desktop',severity:'blocked'})
 applyFigmaNavigation(build,file([{source:'1:4',label:'Menu',items:[{label:'Service',path:'/service/'}]}]),[{path:'/service'}])
 assert.deepEqual(build.assets.map(a=>a.id),['mobile:3:2'])
 assert.equal(build.frames.desktop.children[2].style.color,'#fafafa')
 assert.ok(!build.issues.some(i=>i.node_id===icon.id))
})
