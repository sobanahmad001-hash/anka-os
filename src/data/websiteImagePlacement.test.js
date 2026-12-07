import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {imagePlacementIdentity,loadPlacementImage} from './websiteImagePlacement.js'

test('private bytes match the owner-approved output before preview, and stale or incomplete sources fail closed',async t=>{
 const bytes=Buffer.from('disposable image bytes')
 const checksum=createHash('sha256').update(bytes).digest('hex')
 const row={source_card_id:'mood',output_id:'job:0',checksum,alt_text:'Courtyard'}
 const image={id:row.output_id,checksum,mime_type:'image/jpeg',byte_length:bytes.length,signed_url:'https://fixture.invalid/image'}
 const original={...row,approved_at:'2026-12-01',job:{id:'job'}}
 const inputs={readCard:async id=>{assert.equal(id,'mood');return [original]},access:{read:async job=>{assert.equal(job.id,'job');return {outputs:[image]}}}}
 t.mock.method(globalThis,'fetch',async()=>new Response(bytes))
 assert.deepEqual(imagePlacementIdentity(null),null)
 assert.deepEqual(imagePlacementIdentity(row),{output_id:'job:0',checksum,alt_text:'Courtyard'})
 const blob=await loadPlacementImage(row,inputs)
 assert.equal(blob.type,'image/jpeg')
 assert.equal(blob.size,bytes.length)
 await assert.rejects(loadPlacementImage(row,{...inputs,readCard:async()=>[{...original,approved_at:null}]}),/approved original/)
 await assert.rejects(loadPlacementImage({...row,checksum:'0'.repeat(64)},inputs),/approved original/)
 image.byte_length=5
 await assert.rejects(loadPlacementImage(row,inputs),/size changed/)
 image.byte_length=bytes.length
 bytes.fill(0)
 await assert.rejects(loadPlacementImage(row,inputs),/bytes did not match/)
})
