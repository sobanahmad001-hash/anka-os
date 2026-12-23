import {indexDesign} from './sphereDesignIndex.js'

// Figma's canvas origin and object key order are incidental. Preserve layer
// order, relative geometry (including paths), text, paints and image references.
function canonical(value,root=false){
 if(Array.isArray(value))return value.map(entry=>canonical(entry))
 if(!value||typeof value!=='object')return value
 const result=Object.create(null)
 for(const key of Object.keys(value).sort()){
  if(key==='absoluteBoundingBox'||key==='absoluteRenderBounds'){
   const box=value[key]
   result[key]=box&&[box.width,box.height]
  }else if(root&&key==='relativeTransform'){
   result[key]=value[key].map(row=>row.slice(0,2))
  }else result[key]=canonical(value[key])
 }
 return result
}

async function fingerprint(frame){
 const bytes=new TextEncoder().encode(JSON.stringify(canonical(frame,true)))
 const digest=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
}

async function catalogFor(document){
 const nodes=[]
 const catalog=indexDesign(document,node=>nodes.push(node))
 const hashes=Object.create(null)
 for(const node of nodes){
  if(Object.hasOwn(hashes,node.id))throw Error('Duplicate Figma brand frame')
  hashes[node.id]=await fingerprint(node)
 }
 return {...catalog,brand_hashes:hashes}
}

export async function indexBrandSources(data,{file,revision,brand},readFile){
 return withBaseline(await catalogFor(data.document),data.version,{file,revision,brand},readFile)
}

async function withBaseline(catalog,version,{file,revision,brand},readFile){
 // A legacy approval has no fingerprints. Only the exact approved revision
 // can supply them, even if the first scan is months after the approval.
 if(!brand?.version||brand.frame_hashes||brand.file_key!==file||brand.source_revision!==revision||
    brand.file_version===version||!brand.frames?.length)return catalog
 try{
  const old=await readFile({geometry:'paths',version:brand.file_version,ids:brand.frames.join(',')})
  if(old.version===brand.file_version){
   const prior=await catalogFor(old.document)
   return {...catalog,baseline:{approval:brand.version,version:old.version,brand_hashes:prior.brand_hashes}}
  }
 }catch{
  // History can be unavailable. Save the current index, leave review required.
 }
 return catalog
}

// Large website files can exceed the edge worker budget before any frame is
// indexed. Bootstrap top-level pages and sections without parsing vector paths.
// A partial tree must never supply approval fingerprints or replace a prior scan.
async function readSingleIndex(job,readFile){
 if(job.brand?.version||(job.generation&&job.indexDepth!==3)){
  const data=await readFile({geometry:'paths'})
  return {version:data.version,catalog:await indexBrandSources(data,job,readFile)}
 }
 const summary=await readFile({depth:'3'})
 const catalog=indexDesign(summary.document)
 const ids=catalog.frames.filter(f=>f.kind==='brand').map(f=>f.id)
 if(!catalog.frames.length){
  const data=await readFile({geometry:'paths'})
  return {version:data.version,catalog:await indexBrandSources(data,job,readFile)}
 }
 const version=summary.version
 if(!ids.length)return {version,catalog:{...catalog,index_depth:3,brand_hashes:{}}}
 const detailed=await readFile({geometry:'paths',ids:ids.join(','),version})
 if(detailed.version!==version)throw Error('Design changed during indexing')
 const full=await indexBrandSources(detailed,job,readFile)
 if(ids.some(id=>!full.brand_hashes[id]))throw Error('Incomplete brand sources')
 return {version,catalog:{...full,index_depth:3,frames:[...catalog.frames.filter(f=>f.kind==='website'),...full.frames.filter(f=>f.kind==='brand')]}}
}

// Bound decompressed bytes, including chunked responses. A content-length
// header may describe only the compressed payload.
class LargeDesign extends Error {}
export async function readDesignResponse(response,limit=8*1024*1024){
 const reader=response.body.getReader()
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let bytes=0,text=''
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   bytes+=value.byteLength
   if(bytes>limit){
    await reader.cancel().catch(()=>{})
    throw new LargeDesign('Design exceeds single read limit')
   }
   text+=decoder.decode(value,{stream:true})
  }
  return JSON.parse(text+decoder.decode())
 }finally{reader.releaseLock()}
}

// Figma can include dependencies outside the requested IDs. Visit only the
// requested complete subtrees, in file order, at one immutable version.
async function readInParts(job,readFile){
 const {version,document}=await readFile({depth:'2'})
 const catalog={frames:[],notes:[],colors:[],fonts:[],brand_hashes:Object.create(null)}
 const seen=new Set()
 let remaining=20
 async function part(page,ids){
  if(--remaining<0)throw Error('Design scan request limit reached')
  let data
  try{data=await readFile({geometry:'paths',version,ids:ids.join(',')})}
  catch(error){
   if(!(error instanceof LargeDesign)||ids.length===1)throw error
   const mid=Math.floor(ids.length/2)
   await part(page,ids.slice(0,mid))
   await part(page,ids.slice(mid))
   return
  }
  if(data.version!==version)throw Error('Design changed during indexing')
  const canvas=data.document.children.find(node=>node.id===page.id)
  const roots=new Map(canvas?.children?.map(node=>[node.id,node]))
  const children=ids.map(id=>roots.get(id))
  if(children.some(node=>!node))throw Error('Incomplete design sources')
  const result=await catalogFor({children:[{name:page.name,children}]})
  for(const frame of result.frames){
   if(seen.has(frame.id))throw Error('Duplicate Figma frame')
   seen.add(frame.id)
   catalog.frames.push(frame)
  }
  Object.assign(catalog.brand_hashes,result.brand_hashes)
  for(const [field,max] of [['notes',100],['colors',32],['fonts',24]]){
   catalog[field]=[...new Set([...catalog[field],...result[field]])].slice(0,max)
  }
 }
 if(!version||!document.children?.length)throw Error('Incomplete design overview')
 for(const page of document.children){
  if(!page.id||!Array.isArray(page.children))throw Error('Incomplete design page')
  const ids=page.children.map(node=>node.id)
  if(ids.some(id=>!id))throw Error('Incomplete design identifiers')
  for(let i=0;i<ids.length;i+=12)await part(page,ids.slice(i,i+12))
 }
 if(!catalog.frames.length)throw Error('Incomplete design catalog')
 return {version,catalog:await withBaseline(catalog,version,job,readFile)}
}

export async function readDesignIndex(job,readFile){
 try{return await readSingleIndex(job,readFile)}
 catch(error){
  if(!(error instanceof LargeDesign))throw error
  return readInParts(job,readFile)
 }
}
