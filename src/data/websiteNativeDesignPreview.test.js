import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {transformSync} from 'esbuild'

const input = readFileSync(new URL('../components/WebsiteNativeDesignPreview.jsx',import.meta.url),'utf8')
const module = {exports:{}}
const compiled = transformSync(input,{loader:'jsx',format:'cjs'}).code
new Function('require','exports','module',compiled)(()=>({}),module.exports,module)
const {buildWebsitePreviewDocument:render} = module.exports

function proposal() {
 const desktop = {columns:2,padding_top:96,padding_bottom:88,heading_size:64,body_size:19,alignment:'left'}
 const mobile = {columns:1,padding_top:40,padding_bottom:32,heading_size:36,body_size:16,alignment:'center'}
 const section = {key:'home',eyebrow:'Pakistan',heading:'A private advisory',paragraphs:['A measured approach.'],items:[],action:{label:'Learn more',path:'#faqs'},secondary_action:null}
 return {
  site:{title:'Raahbaan',language:'en',navigation:[{label:'Representation',path:'https://example.test/representation'}],footer:'Private advisory'},
  tokens:{palette:{background:'#f3f0e9',surface:'#ffffff',ink:'#302833',muted:'#655c65',accent:'#a44836',border:'#cccaca'},typography:{heading_family:'Georgia',heading_weight:400,body_family:'Arial',body_weight:400},radius:0,spacing_unit:8},
  content:{title:'Home',sections:[{...section,key:'faqs',heading:'Questions',items:[{title:'How do we start?',body:'Request a consultation.'}]},section]},
  layout:{desktop:{width:1440,gutter:64,max_content_width:1200},mobile:{width:390,gutter:24},sections:[
   {source_key:'home',component:'hero',media_key:'arch',surface:'background',desktop,mobile},
   {source_key:'faqs',component:'faq',media_key:null,surface:'ink',desktop,mobile}]},
  media:[{key:'arch',kind:'threshold_vector',description:'Layered entrance',background:'#f3f0e9',foreground:'#302833',stroke_width:2}]
 }
}

test('interactions retain accessible content and support explicit and OS reduced motion',()=>{
 const v=proposal();v.layout.sections[0].effects={hero:'immersive',sticky:true,hover:'lift',reveal:true}
 const desktop=render(v,'desktop',{},true),mobile=render(v,'mobile')
 assert.match(desktop,/class="immersive sticky hover-lift reveal"/)
 assert.match(desktop,/@media\(prefers-reduced-motion:reduce\)/)
 assert.match(desktop,/animation:none!important/)
 assert.doesNotMatch(mobile,/class="immersive sticky/)
 assert.match(mobile,/<h1>A private advisory/)
})

test('saved layout drives copy order, native FAQ, palette and vector artwork',()=>{
 const html=render(proposal(),'desktop')
 assert.ok(html.indexOf('A private advisory')<html.indexOf('Questions'))
 for (const value of ['<h1>A private advisory','<h2>Questions','<summary>How do we start?','href="#faqs"','aria-label="Layered entrance"','<div class="inner split">','--heading:64px','--button:#a44836','max-width:1200px']) assert.ok(html.includes(value),value)
 assert.equal((html.match(/<svg /g)||[]).length,1)
})

test('390px review uses saved mobile layout and stacks the hero visual',()=>{
 const html=render(proposal(),'mobile')
 for (const value of ['--heading:36px','padding-block:40px 32px','text-align:center','max-width:390px','width:calc(100% - 48px)']) assert.ok(html.includes(value),value)
 assert.doesNotMatch(html,/<div class="inner split">/)
})

test('copy, image descriptions and link destinations cannot execute or navigate outside the preview',()=>{
 const data=proposal()
 data.content.sections[1].heading='<img src=x onerror=alert(1)>'
 data.site.navigation=[{label:'External',path:'javascript:alert(1)'},{label:'Unknown',path:'#missing'}]
 data.media[0].description='" onload="bad'
 const html=render(data,'desktop')
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/)
 assert.ok(html.includes('aria-label="&quot; onload=&quot;bad"'))
 assert.doesNotMatch(html,/<img |href="javascript:|href="#missing"|<script/i)
 assert.ok(html.includes("default-src 'none'"))
})


test('Private Atlas typography uses the original bundled fonts and photography stays visibly pending',()=>{
 const data=proposal()
 data.tokens.typography.heading_family='Libre Baskerville'
 data.tokens.typography.body_family='DM Sans'
 data.media=[{key:'arch',kind:'photo_placement',description:'A warm limestone courtyard in evening light.'}]
 const html=render(data,'desktop')
 for(const value of ['Photo placement','Image pending approval','A warm limestone courtyard','"Libre Baskerville",Georgia','"DM Sans",Arial',"font-src 'self'"]) assert.ok(html.includes(value),value)
 assert.doesNotMatch(html,/<svg|<img|https:\/\/fonts/)
 for(const name of ['libre-baskerville','dm-sans']) {
   assert.ok(html.includes('/fonts/website-preview/'+name+'.ttf'))
   const dir=new URL('../../public/fonts/website-preview/',import.meta.url)
   assert.ok(readFileSync(new URL(name+'.ttf',dir)).length>10000)
   assert.match(readFileSync(new URL(name+'-OFL.txt',dir),'utf8'),/SIL OPEN FONT LICENSE/i)
 }
})
