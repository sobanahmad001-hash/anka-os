import test from 'node:test'
import assert from 'node:assert/strict'
import {validateReel,reelRect,reelSupport,retainReel,reelManifest,projectVideoGenerationPath} from './reelAssembly.js'
import {parseWorkshopNavigation} from './workshopNavigation.js'
import {verifiedFrameBytes} from './creativeAssembly.js'
const clip={job_id:'job',output_id:'one',checksum:'a'.repeat(64),aspect:'9:16',fit:'cover',duration_ms:2000,start_ms:0,caption:'A retained original'}
test('audio is versioned, old recipes stay silent, and mixed settings are rejected',()=>{
 assert.equal(reelManifest('Old',[clip]).audio,'silent')
 assert.equal(reelManifest('Sound',[{...clip,audio:'preserve'}]).audio,'preserve')
 assert.throws(()=>validateReel([{...clip,audio:'invented'}]))
 assert.throws(()=>validateReel([{...clip,audio:'preserve'},{...clip,output_id:'two',audio:'silent'}]))
})
test('generation handoff preserves project scope and does not fall back to private or foreign engagement',()=>{
 const project={id:'project',organization_id:'org'},engagement={id:'engagement',project_id:'project',organization_id:'org'}
 const url=new URL(projectVideoGenerationPath(project,engagement),'https://anka.invalid'),scope=parseWorkshopNavigation(url.searchParams)
 assert.equal(url.pathname,'/sphere/design');assert.equal(scope.projectId,'project');assert.equal(scope.organizationId,'org');assert.equal(scope.engagementId,'engagement');assert.equal(scope.workshopTab,'chat')
 assert.equal(projectVideoGenerationPath(project,{...engagement,project_id:'other'}),null)
 assert.equal(projectVideoGenerationPath(project,{...engagement,organization_id:'other'}),null)
})
test('reel recipe retains order, timing, caption and crop; bounded edits reject invalid or duplicate sources',()=>{
 const frames=[clip,{...clip,output_id:'two',fit:'contain',start_ms:2000}]
 assert.deepEqual(reelManifest('Draft',frames).frames,frames)
 for(const changed of [{aspect:'4:3'},{fit:'stretch'},{duration_ms:0},{duration_ms:11000},{start_ms:-1},{caption:'x'.repeat(121)},{checksum:'bad'}])assert.throws(()=>validateReel([{...clip,...changed}]))
 assert.throws(()=>validateReel([clip,clip]));assert.throws(()=>validateReel([clip,{...clip,output_id:'two',aspect:'1:1'}]))
 assert.throws(()=>validateReel(Array.from({length:7},(_,i)=>({...clip,output_id:String(i),duration_ms:10000}))))
 assert.deepEqual(reelRect(1600,900,720,1280,'contain'),[0,437.5,720,405])
 const cover=reelRect(1600,900,720,1280,'cover');assert.ok(cover[0]<0);assert.equal(cover[1],0);assert.equal(cover[3],1280)
})
test('browser support is explicitly detected without assuming MP4',()=>{
 assert.equal(reelSupport({}),null)
 assert.equal(reelSupport({HTMLCanvasElement:{prototype:{captureStream(){}}},MediaRecorder:{isTypeSupported:type=>type==='video/webm;codecs=vp8'}}),'video/webm;codecs=vp8')
})
test('fresh original authorization, scope cancellation and checksum/type verification precede render',async()=>{
 let reads=0;const access={read:async()=>{reads++;return {outputs:[]}}}
 await assert.rejects(retainReel([clip],[],access),/Reload/);assert.equal(reads,0)
 await assert.rejects(retainReel([clip],[{id:'job',status:'ready'}],access),/Original changed/)
 const abort=new AbortController();abort.abort();await assert.rejects(retainReel([clip],[],access,abort.signal));assert.equal(reads,1)
 const bytes=Uint8Array.from([0,0,0,20,102,116,121,112,105,115,111,109,0,0,0,0,105,115,111,109])
 const checksum=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex'),fetcher=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer})
 assert.deepEqual(await verifiedFrameBytes({signed_url:'fixture',mime_type:'video/mp4',byte_length:bytes.length,checksum},fetcher),bytes)
 await assert.rejects(verifiedFrameBytes({mime_type:'image/jpeg',byte_length:bytes.length,checksum},fetcher),/file type/)
 await assert.rejects(verifiedFrameBytes({mime_type:'video/mp4',byte_length:bytes.length,checksum:'a'.repeat(64)},fetcher),/checksum/)
})
