import {zipSync,strToU8} from 'fflate'
import gifenc from 'gifenc'
const {GIFEncoder,quantize,applyPalette}=gifenc
export function compositionFrames(frames,format){
 if(['carousel','gif'].includes(format))return validateFrames(frames)
 const mime=format==='still'?['image/png','image/jpeg']:format==='video'?['video/mp4','video/quicktime']:[]
 if(!Array.isArray(frames)||frames.length!==1||!frames[0]?.id||!mime.includes(frames[0].mime_type)||!(/^[a-f0-9]{64}$/.test(frames[0].checksum||'')))throw Error('Choose one retained original of the selected format')
 return frames
}
export function validateFrames(frames){
 if(!Array.isArray(frames)||frames.length<2||frames.length>10)throw Error('Choose 2–10 ordered stills')
 const seen=new Set()
 for(const frame of frames){if(!frame?.id||seen.has(frame.id)||!['image/png','image/jpeg'].includes(frame.mime_type)||!(/^[a-f0-9]{64}$/.test(frame.checksum||'')))throw Error('Distinct retained PNG or JPEG originals required');seen.add(frame.id)}
 return frames
}
export async function verifiedFrameBytes(frame,fetcher=fetch,signal){
 const response=await fetcher(frame.signed_url,{signal,credentials:'omit',redirect:'error'})
 if(!response.ok)throw Error('Original download failed')
 const bytes=new Uint8Array(await response.arrayBuffer())
 if(bytes.length>30*1024*1024||bytes.length!==frame.byte_length)throw Error('Original size changed')
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
 const png=bytes.slice(0,8).join(',')==='137,80,78,71,13,10,26,10',jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255
 const movie=bytes.length>=12&&String.fromCharCode(...bytes.slice(4,8))==='ftyp'
 const valid={'image/png':png,'image/jpeg':jpeg,'video/mp4':movie,'video/quicktime':movie}[frame.mime_type]
 if(hash!==frame.checksum||!valid)throw Error('Original checksum or file type changed')
 return bytes
}
export function carouselArchive(frames,canvas){
 validateFrames(frames)
 const files={},manifest=[]
 for(const [index,frame] of frames.entries()){
  if(!(frame.bytes instanceof Uint8Array))throw Error('Verified original bytes required')
  if(canvas&&(frame.width!==canvas.width||frame.height!==canvas.height||!frame.source_width||!frame.source_height))throw Error('Carousel slide dimensions do not match the canvas')
  const name=`${String(index+1).padStart(2,'0')}.${frame.mime_type==='image/png'?'png':'jpg'}`
  files[name]=frame.bytes;manifest.push({order:index+1,filename:name,output_id:frame.id,checksum:frame.checksum,...(canvas?{source_width:frame.source_width,source_height:frame.source_height,export_width:frame.width,export_height:frame.height}:{}),...(frame.crop?{source_checksum:frame.source_checksum,crop:frame.crop}:{})})
 }
 files['manifest.json']=strToU8(JSON.stringify({schema:'anka_creative_carousel',version:canvas?2:1,...(canvas?{canvas}:{}),slides:manifest},null,2))
 return zipSync(files,{level:0})
}
export function animatedGif(frames,{width,height,delay=1000}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>1080||height>1080||!Number.isInteger(delay)||delay<100||delay>10000||frames.length<2||frames.length>10)throw Error('Bounded GIF dimensions, timing and frames required')
 const gif=GIFEncoder()
 for(const rgba of frames){if(!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||rgba.length!==width*height*4)throw Error('Matching decoded frames required');const palette=quantize(rgba,256);gif.writeFrame(applyPalette(rgba,palette),width,height,{palette,delay,repeat:0})}
 gif.finish();return gif.bytes()
}
