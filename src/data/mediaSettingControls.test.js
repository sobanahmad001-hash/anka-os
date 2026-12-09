import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaSettingFields,selectMediaSetting,mediaDimensions,restoreMediaSelection} from './mediaSettingControls.js'
const request={provider:'openai',model_id:'gpt-image-1.5',connector_connection_id:'one',settings:{size:'1024x1024',quality:'medium'},output_count:1}
const configurations=[{request},{request:{...request,settings:{size:'1536x1024',quality:'high'}}}]
test('dependent settings cannot synthesize an unsupported combination',()=>{
 const fields=mediaSettingFields(configurations,request)
 assert.equal(fields.find(f=>f.key==='size').options.find(o=>o.value==='1536x1024').compatible,false)
 assert.equal(selectMediaSetting(configurations,request,'size','1536x1024'),null)
 assert.equal(selectMediaSetting(configurations,request,'quality','medium'),request)
})
test('fixed settings remain explicit and exact pixel sizes do not invent tier dimensions',()=>{
 assert.equal(mediaSettingFields([{request}],request).find(f=>f.key==='size').options.length,1)
 assert.deepEqual(mediaDimensions(request.settings),{width:1024,height:1024})
 assert.equal(mediaDimensions({resolution:'1080p',aspect_ratio:'16:9'}),null)
})
test('refresh restores settings onto fresh server identity and preserves unavailable previous selection',()=>{
 const fresh={id:'fresh',selection:{...request,creative_brief_version_id:'new'}}
 const restored=restoreMediaSelection([fresh],request,null,()=>true)
 assert.equal(restored.creative_brief_version_id,'new')
 assert.deepEqual(restored.settings,request.settings)
 assert.equal(restoreMediaSelection([],null,request,()=>true),request)
 assert.equal(restoreMediaSelection([],request,null,()=>true),null)
})
