import test from 'node:test'
import assert from 'node:assert/strict'
import {applyEdit,readEdit,layer,pose,shiftLayer,readReelPlan,fromPlan,resizeStudio,inventory,openStudio,readyForExport} from './studioTimeline.js'
import {validEnvelope} from '../../supabase/functions/_shared/reelStudio.js'

const brief={reel:1,title:'Front door',duration:10,aspect:'9:16',shots:[{visual:'Street',caption:'Coming home',seconds:6},{visual:'Door',caption:'A familiar view',seconds:4}],cta:'Book a survey',music:'Piano',voice:'Welcome home.'}
const fromChat=()=>fromPlan(readReelPlan(JSON.stringify(brief)))
const a={job_id:'job',id:'job:0',checksum:'a'.repeat(64),mime_type:'video/mp4'}
const doc={...fromChat(),layers:[layer('media',10,{ref:a.id}),layer('media',8,{from:2,ref:a.id,size:32,mask:'circle'}),layer('text',8,{text:'Hello'})]}
test('bounded, editable chat storyboard with separate tracks and optional audio',()=>{
 const recipe=fromChat()
 assert.equal(recipe.layers.length,8)
 assert.equal(recipe.layers[1].from,6)
 assert.equal(recipe.layers[2].to,6)
 assert.deepEqual(recipe.layers.slice(-4).map(l=>l.kind),['logo','cta','music','voice'])
 assert.equal(validEnvelope(inventory(recipe,[])),true)
 assert.throws(()=>readyForExport(recipe,[]),/source/)
 for(const bad of [{shots:[]},{shots:[{...brief.shots[0],seconds:-1}]},{aspect:'3:4'},{duration:20},{duration:0}]){
  assert.equal(readReelPlan(JSON.stringify({...brief,...bad})),null)
 }
 assert.equal(readReelPlan('no plan'),null)
 assert.equal(readReelPlan('~~~json\n'+JSON.stringify(brief)+'\n~~~').title,brief.title)
})
test('chat edits preserve source identity, block stale revisions and respect bounds',()=>{
 const request={edit:1,token:'snapshot',index:0,changes:{size:72,animation:'zoom'}}
 const patch=readEdit(JSON.stringify(request))
 const next=applyEdit(doc,'snapshot',patch)
 assert.equal(next.layers[0].size,72)
 assert.equal(next.layers[0].ref,a.id)
 assert.equal(next.layers[1],doc.layers[1])
 assert.throws(()=>applyEdit(doc,'changed',patch))
 assert.throws(()=>applyEdit(doc,'snapshot',{...patch,changes:{from:11}}))
 assert.equal(readEdit(JSON.stringify({...request,changes:{ref:'arbitrary'}})),null)
})
test('overlap, eased keyframes, trim, fade and mute stay bounded',()=>{
 const l=layer('media',6,{from:2,x:10,x2:70,y:30,y2:50,size:10,size2:30,animation:'fade',volume:25,trim:3})
 assert.equal(pose(l,1),null)
 assert.equal(pose(l,2).alpha,0)
 assert.deepEqual(pose(l,4),{x:40,y:40,size:20,alpha:1,volume:.25,time:5})
 assert.equal(pose(l,6),null)
 assert.equal(shiftLayer(l,9,10).from,6)
 assert.equal(shiftLayer(l,-5,10).from,0)
 assert.equal(resizeStudio(doc,20).layers[1].from,4)
 assert.throws(()=>resizeStudio(doc,61))
})
test('duplicate layers share one verified project source, no private URLs in version',()=>{
 const frames=inventory(doc,[{...a,signed_url:'private-url'}])
 assert.equal(frames[0].sources.length,1)
 assert.equal(JSON.stringify(frames).includes('private-url'),false)
 assert.deepEqual(openStudio(frames,[a]),doc)
 assert.throws(()=>openStudio(frames,[{...a,checksum:'b'.repeat(64)}]))
 assert.throws(()=>inventory(doc,[]))
 assert.equal(readyForExport(doc,[a]),true)
})
test('local audio recipe persists only its fingerprint, and requires relinking to export',()=>{
 const sound={local:true,checksum:'c'.repeat(64),mime_type:'audio/wav',label:'private.wav'}
 const copy={...doc,layers:[...doc.layers,layer('music',8,{ref:'file:'+sound.checksum})]}
 const frames=inventory(copy,[a,sound])
 assert.equal(JSON.stringify(frames).includes('private.wav'),false)
 assert.throws(()=>readyForExport(copy,[a]))
 assert.equal(readyForExport(copy,[a,sound]),true)
})
test('reject malformed, external, out-of-range and unknown layer data',()=>{
 for(const bad of [{text:'a'.repeat(301)},{ref:'https://remote.invalid'},{to:30},{size:0},{opacity:-1},{trim:301},{animation:'unknown'},{script:'x'},{from:5,to:4},{kind:'voice',ref:a.id}]){
  assert.throws(()=>inventory({...doc,layers:[{...doc.layers[0],...bad}]},[a]))
 }
 assert.throws(()=>inventory({...doc,layers:Array(25).fill(doc.layers[0])},[a]))
})
