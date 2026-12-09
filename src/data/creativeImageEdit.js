export const IMAGE_ASPECTS={'1:1':[1080,1080],'4:5':[864,1080],'9:16':[608,1080],'16:9':[1080,608]}
export const CAROUSEL_CANVASES={'1:1':[1080,1080],'4:5':[1080,1350],'9:16':[1080,1920],'16:9':[1920,1080]}
export function carouselDimensions(aspect,scale){
 const dimensions=CAROUSEL_CANVASES[aspect]
 if(!dimensions||![.5,1].includes(scale))throw Error('Choose a supported carousel resolution')
 return dimensions.map(value=>value*scale)
}
export function validateImageEdit(edit){
 if(!edit||!IMAGE_ASPECTS[edit.aspect]||![edit.x,edit.y,edit.zoom].every(Number.isFinite)||edit.x<0||edit.x>1||edit.y<0||edit.y>1||edit.zoom<1||edit.zoom>4)throw Error('Choose a valid image crop')
 return edit
}
export function imageCropRect(width,height,edit,dimensions=IMAGE_ASPECTS[edit?.aspect]){
 validateImageEdit(edit);if(!(width>0&&height>0))throw Error('Image dimensions are unavailable')
 const [w,h]=dimensions,scale=Math.max(w/width,h/height)*edit.zoom,sw=w/scale,sh=h/scale
 return [(width-sw)*edit.x,(height-sh)*edit.y,sw,sh]
}
export async function renderImageEdit(original,edit,signal,dimensions=IMAGE_ASPECTS[edit?.aspect]){
 validateImageEdit(edit);signal?.throwIfAborted()
 if(!(original.bytes instanceof Uint8Array)||!['image/png','image/jpeg'].includes(original.mime_type))throw Error('Verified image bytes are required')
 const bitmap=await createImageBitmap(new Blob([original.bytes],{type:original.mime_type}))
 try{
  signal?.throwIfAborted();const [width,height]=dimensions,canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
  canvas.getContext('2d').drawImage(bitmap,...imageCropRect(bitmap.width,bitmap.height,edit,dimensions),0,0,width,height)
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Image encoding failed')),'image/png'))
  signal?.throwIfAborted();const bytes=new Uint8Array(await blob.arrayBuffer()),checksum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
  return {...original,source_width:bitmap.width,source_height:bitmap.height,bytes,checksum,source_checksum:original.checksum,mime_type:'image/png',crop:edit,width,height}
 }finally{bitmap.close()}
}
