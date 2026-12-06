import test from 'node:test'
import assert from 'node:assert/strict'
import {validateWebsitePageDesign} from '../../supabase/functions/_shared/websitePageDesign.js'
const fixture=()=>({brief:{objective:'Fixture',audience:'Fixture',intent:'Fixture',conversion_goal:'Fixture',rationale:'Fixture',constraints:[],evidence_gaps:[]},site:{title:'Fixture',language:'en',navigation:[{label:'Contact',path:'https://fixture.org/contact/'}],footer:'Fixture'},tokens:{palette:{background:'#f2f3ef',surface:'#ffffff',ink:'#20364c',muted:'#20364c',accent:'#20364c',border:'#90999b'},typography:{heading_family:'Inter',body_family:'Inter',heading_weight:500,body_weight:400},spacing_unit:8,radius:0},content:{title:'Fixture',summary:'Fixture only',sections:['hero','services','contact'].map(key=>({key,eyebrow:'',heading:key,paragraphs:['Fixture copy'],items:[],action:{label:'Contact',path:'#contact'},secondary_action:null}))},layout:{desktop:{width:1440,max_content_width:1200,gutter:64},mobile:{width:390,gutter:24},sections:['hero','services','contact'].map(source_key=>({source_key,component:'prose',desktop:{columns:1,padding_top:64,padding_bottom:64,heading_size:48,body_size:18,alignment:'left'},mobile:{columns:1,padding_top:32,padding_bottom:32,heading_size:32,body_size:16,alignment:'left'},surface:'background',media_key:null}))},media:[],review_notes:['Fixture, not generated content']})
const paths=['https://fixture.org/contact/']
test('native type and photo placements use bounded plain text and exclude asset URLs',()=>{
 const v=fixture()
 Object.assign(v.tokens.typography,{heading_family:'Libre Baskerville',body_family:'DM Sans'})
 v.media=[{key:'residence',kind:'photo_placement',description:'Warm light through a private entrance'}]
 v.layout.sections[0].media_key='residence'
 assert.deepEqual(validateWebsitePageDesign(v,paths),v)
 v.media[0].url='https://unverified.example/image.jpg'
 assert.throws(()=>validateWebsitePageDesign(v,paths))
})
test('validated design retains all copy and both viewport layouts',()=>assert.deepEqual(validateWebsitePageDesign(fixture(),paths),fixture()))
test('rejects unknown CTA, lost section, arbitrary media and extra fields',()=>{
 for(const mutate of [v=>v.site.navigation[0].path='https://evil.org/',v=>v.layout.sections.pop(),v=>v.media.push({key:'image',kind:'photo',description:'Fabricated photo',foreground:'#000000',background:'#ffffff',stroke_width:1}),v=>v.html='<script>evil</script>',v=>v.layout.sections[0].mobile.columns=2]){
  const v=fixture();mutate(v);assert.throws(()=>validateWebsitePageDesign(v,paths))
 }
})
test('rejects duplicate and unknown section references',()=>{
 const v=fixture();v.layout.sections[1].source_key='hero';assert.throws(()=>validateWebsitePageDesign(v,paths));v.layout.sections[1].source_key='missing';assert.throws(()=>validateWebsitePageDesign(v,paths))
})
