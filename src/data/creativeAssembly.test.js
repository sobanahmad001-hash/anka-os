import test from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,strFromU8} from 'fflate'
import {GifReader} from 'omggif'
import {compositionFrames,validateFrames,carouselArchive,animatedGif,verifiedFrameBytes} from './creativeAssembly.js'
const frames=()=>[1,2].map(n=>({id:`output:${n}`,mime_type:'image/png',checksum:String(n).repeat(64),bytes:new Uint8Array([n])}))
test('ordered ZIP preserves original bytes and identity manifest',()=>{const files=unzipSync(carouselArchive(frames().reverse()));assert.equal(files['01.png'][0],2);assert.equal(JSON.parse(strFromU8(files['manifest.json'])).slides[0].output_id,'output:2')})
test('duplicate and non-still frames are rejected',()=>{assert.throws(()=>validateFrames([frames()[0],frames()[0]]));assert.throws(()=>validateFrames(frames().map(x=>({...x,mime_type:'video/mp4'}))))})
test('GIF is an actual GIF89a stream with trailer; dimensions and timing bounded',()=>{const bytes=animatedGif([new Uint8Array([255,0,0,255]),new Uint8Array([0,255,0,255])],{width:1,height:1});assert.equal(new TextDecoder().decode(bytes.slice(0,6)),'GIF89a');assert.equal(bytes.at(-1),59);assert.throws(()=>animatedGif([],{width:99999,height:1}));assert.throws(()=>animatedGif([new Uint8Array(1),new Uint8Array(1)],{width:1,height:1}))})
test('download refuses mismatched real file bytes before export',async()=>{await assert.rejects(verifiedFrameBytes({...frames()[0],byte_length:3},async()=>({ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer})))})
test('independent GIF decoder confirms ordered colour frames and duration',()=>{
 const bytes=animatedGif([new Uint8Array([255,0,0,255]),new Uint8Array([0,255,0,255])],{width:1,height:1,delay:750})
 const reader=new GifReader(bytes);assert.equal(reader.numFrames(),2);assert.equal(reader.frameInfo(0).delay,75)
 const first=new Uint8Array(4),second=new Uint8Array(4);reader.decodeAndBlitFrameRGBA(0,first);reader.decodeAndBlitFrameRGBA(1,second)
 assert.deepEqual([...first],[255,0,0,255]);assert.deepEqual([...second],[0,255,0,255])
})

test('campaign links accept one still or video and reject relabelled or multiple originals',()=>{
 const still=frames()[0],video={...still,mime_type:'video/mp4'}
 assert.deepEqual(compositionFrames([still],'still'),[still])
 assert.deepEqual(compositionFrames([video],'video'),[video])
 assert.throws(()=>compositionFrames([video],'still'))
 assert.throws(()=>compositionFrames([still],'video'))
 assert.throws(()=>compositionFrames([still,still],'still'))
 assert.throws(()=>compositionFrames([undefined],'still'))
})

test('carousel manifest records one export canvas and both original dimensions',()=>{
 const originals=frames()
 const rows=originals.map((frame,index)=>({...frame,source_checksum:frame.checksum,crop:{aspect:'4:5',x:.5,y:.5,zoom:1},source_width:index?90:140,source_height:index?140:90,width:1080,height:1350}))
 const canvas={width:1080,height:1350}
 const manifest=JSON.parse(strFromU8(unzipSync(carouselArchive(rows,canvas))['manifest.json']))
 assert.equal(manifest.version,2)
 assert.deepEqual(manifest.canvas,canvas)
 assert.deepEqual(manifest.slides.map(s=>[s.source_width,s.source_height,s.export_width,s.export_height]),[[140,90,1080,1350],[90,140,1080,1350]])
 assert.throws(()=>carouselArchive([{...rows[0],height:900},rows[1]],canvas))
})
