// Only non-interactive vector artwork can become an image. Text and controls
// always travel through the normal editable node conversion.
import {interactionList} from './figmaDisclosure.js'

const vectors=new Set(['VECTOR','LINE','STAR','POLYGON','ELLIPSE','BOOLEAN_OPERATION'])
const containers=new Set(['FRAME','GROUP','COMPONENT','INSTANCE'])
const visible=items=>(items||[]).filter(item=>item.visible!==false)

export function isVectorArtwork(node){
 let count=0
 function check(n){
  if(++count>512 || interactionList(n).length || n.transitionNodeID || n.style?.hyperlink)return false
  const children=visible(n.children)
  if(vectors.has(n.type))return children.every(check)
  return containers.has(n.type)&&children.length>0&&children.every(check)
 }
 return check(node)
}

// Paint rectangles are plain, childless source layers. An entire frame export
// would rasterize its copy, form controls and FAQ into the background.
export function indexPaintSources(document){
 const plates=new Map()
 for(const page of document?.children||[]){
  if(page.type!=='CANVAS'||page.name!=='Anka · WordPress paint sources')continue
  for(const plate of page.children||[]){
   const id=/^Anka paint · (\d+:\d+)$/.exec(plate.name||'')?.[1]
   if(id)plates.set(id,plates.has(id)?null:plate)
  }
 }
 return plates
}
function canonical(value){
 if(Array.isArray(value))return value.map(canonical)
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]))
 return value
}
export function verifiedPaintSource(node,plates){
 const plate=plates?.get(node.id)
 if(!plate || plate.type!=='RECTANGLE' || plate.visible===false || plate.children?.length ||
    plate.rotation || plate.isMask || plate.opacity!==undefined&&plate.opacity!==1 ||
    !['NORMAL','PASS_THROUGH',undefined].includes(plate.blendMode) ||
    visible(plate.effects).length||visible(plate.strokes).length||plate.cornerRadius||plate.rectangleCornerRadii?.some(r=>r!==0))return null
 const a=node.absoluteBoundingBox,b=plate.absoluteBoundingBox
 if(!a||!b||![a.width,a.height,b.width,b.height].every(n=>Number.isFinite(n)&&n>0)||
   Math.abs(a.width-b.width)>0.01||Math.abs(a.height-b.height)>0.01)return null
 const paints=visible(node.fills)
 if(!paints.length || JSON.stringify(canonical(paints))!==JSON.stringify(canonical(visible(plate.fills))))return null
 return plate
}
