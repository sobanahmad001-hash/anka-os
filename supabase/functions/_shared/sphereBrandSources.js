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
 const catalog=await catalogFor(data.document)
 // A legacy approval has no fingerprints. Only the exact approved revision
 // can supply them, even if the first scan is months after the approval.
 if(!brand?.version||brand.frame_hashes||brand.file_key!==file||brand.source_revision!==revision||
    brand.file_version===data.version||!brand.frames?.length)return catalog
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
export async function readDesignIndex(job,readFile){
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
