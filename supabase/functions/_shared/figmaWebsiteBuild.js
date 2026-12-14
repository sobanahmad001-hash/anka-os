// Shared by the authenticated importer and the preview. No model-generated copy.
import {figmaDisclosure,interactionList} from './figmaDisclosure.js'
import {figmaLayoutGeometry} from './figmaLayoutGeometry.js'
export const FIGMA_BUILD_SCHEMA = 'anka.figma-website-build.v1'
export const FIGMA_BUILD_RENDERER = 'anka-figma-blocks-v1'
export class FigmaFrameError extends Error {}
const nodeId = /^\d+:\d+$/
// Figma instance descendants retain the path from the instance to the original layer.
const layerId = /^(?:\d+:\d+|I\d+:\d+(?:;\d+:\d+)+)$/
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const number = (value, fallback=0) => Number.isFinite(value) ? Math.max(0, Math.min(4096, Math.round(value*100)/100)) : fallback
const color = c => c && ['r','g','b'].every(k=>Number.isFinite(c[k])&&c[k]>=0&&c[k]<=1) ? '#'+['r','g','b'].map(k=>Math.round(c[k]*255).toString(16).padStart(2,'0')).join('') : null
export const safeFigmaLink = value => typeof value==='string' && /^(https:\/\/[^\s<>"'\\]+|\/(?!\/)[^\s<>"'\\]*|#[a-zA-Z][\w-]*)$/.test(value) ? value : null

export function validateFrameMappings(mappings, pages, frames) {
 if(!Array.isArray(mappings)||!mappings.length||mappings.length>24)throw Error('Choose between 1 and 24 pages per batch.')
 const selected=new Set(), used=new Set()
 for(const m of mappings){
  if(!uuid.test(m.page_id)||!pages.some(p=>p.id===m.page_id))throw Error('Every mapping must use a page in this project.')
  if(selected.has(m.page_id))throw Error('Map each page once per batch.')
  selected.add(m.page_id)
  for(const key of ['desktop','mobile']){
   if(!nodeId.test(m[key])||!frames.some(f=>f.id===m[key]))throw Error('Select current frames from the bound file.')
   if(used.has(m[key]))throw Error('A frame can belong to only one page and breakpoint in this batch.')
   used.add(m[key])
  }
 }
 return mappings
}

export function compileFigmaFrames({fileKey,version,desktop,mobile,components}) {
 if(!/^[A-Za-z0-9]{1,160}$/.test(fileKey)||typeof version!=='string'||!version||version.length>160)throw new FigmaFrameError('Exact Figma file version required.')
 if(!desktop||!mobile||desktop.id===mobile.id||[desktop,mobile].some(n=>n.type!=='FRAME'||!nodeId.test(n.id)))throw new FigmaFrameError('Two distinct source frames required.')
 const issues=[],assets=[];let count=0
 function issue(node,mode,code,message,severity='blocked'){issues.push({node_id:node.id,node_name:node.name||node.id,breakpoint:mode,code,message,severity})}
 function convert(n,mode,depth=0,parent=null){
  if(n.visible===false)return null
  if(++count>1600||depth>30)throw new FigmaFrameError('Frame exceeds the supported build size.')
  if(typeof n.id!=='string'||n.id.length>512||!layerId.test(n.id))throw new FigmaFrameError('Invalid source layer identifier.')
  const style={boxSizing:'border-box',minWidth:'0',maxWidth:'100%'}
  const geometry=figmaLayoutGeometry(n,parent)
  const fills=(n.fills||[]).filter(f=>f.visible!==false), solid=fills.find(f=>f.type==='SOLID'), image=fills.find(f=>f.type==='IMAGE')
  if(solid){const c=color(solid.color);if(c)style[n.type==='TEXT'?'color':'backgroundColor']=c;if(solid.opacity!==undefined&&solid.opacity!==1)issue(n,mode,'paint-opacity','Transparent paint requires visual review.','warning')}
  if(fills.some(f=>!['SOLID','IMAGE'].includes(f.type))||fills.length>1)issue(n,mode,'paint','Multiple fills and gradients are not supported.')
  if(n.effects?.some(e=>e.visible!==false))issue(n,mode,'effects','Layer effects are not supported.')
  if(n.rotation)issue(n,mode,'rotation','Rotated layers are not supported.')
  if(n.isMask)issue(n,mode,'mask','Masks are not supported.')
  if(n.layoutPositioning==='ABSOLUTE'&&!geometry.positioned)issue(n,mode,'absolute-position','Absolute-positioned layers require layout conversion.')
  if(n.strokeDashes?.length)issue(n,mode,'stroke-dashes','Dashed strokes are not supported.')
  if(depth>0&&n.layoutSizingHorizontal==='FIXED'&&Number.isFinite(n.absoluteBoundingBox?.width))style.width=number(n.absoluteBoundingBox.width)+'px'
  if(interactionList(n).length||n.transitionNodeID)issue(n,mode,'interaction','Prototype interactions require a separate implementation.')
  if(n.opacity!==undefined&&n.opacity!==1)style.opacity=number(n.opacity,1)
  if(n.cornerRadius)style.borderRadius=number(n.cornerRadius)+'px'
  if(n.strokes?.some(s=>s.visible!==false)){
   const stroke=n.strokes.find(s=>s.visible!==false),c=color(stroke.color)
   if(stroke.type==='SOLID'&&c){style.borderStyle='solid';style.borderColor=c;style.borderWidth=number(n.strokeWeight,1)+'px'}else issue(n,mode,'stroke','This stroke cannot be reproduced.')
  }
  const out={id:n.id,name:n.name||n.id,kind:'group',style,children:[]}
  const disclosure=figmaDisclosure(n,components)
  if(disclosure){
   out.kind='disclosure';out.summary=disclosure.summary;out.open=disclosure.open
   out.expanded_component_id=disclosure.sourceComponent
   out.children=[convert(disclosure.answer,mode,depth+1)]
   issue(n,mode,'disclosure-style','Native disclosure uses the source question and expanded answer. Review its marker and spacing.','warning')
  }else if(n.type==='TEXT'){
   out.kind=/^h[1-6](?:\b|:)/i.test(n.name||'')?'heading':'paragraph';out.level=out.kind==='heading'?Number(n.name[1]):undefined
   out.text=String(n.characters||'');if(out.text.length>16000)throw new FigmaFrameError('Text layer exceeds the supported length.')
   const s=n.style||{};style.fontSize=number(s.fontSize,16)+'px';style.fontWeight=number(s.fontWeight,400)
   if(s.fontFamily){style.fontFamily=String(s.fontFamily).replace(/[^\w -]/g,'').slice(0,80);issue(n,mode,'font','Font “'+style.fontFamily+'” must be available on the WordPress site; otherwise the browser uses its fallback.','warning')}
   if(s.lineHeightPx)style.lineHeight=number(s.lineHeightPx)+'px'
   if(s.letterSpacing)style.letterSpacing=number(Math.abs(s.letterSpacing))*(s.letterSpacing<0?-1:1)+'px'
   style.textAlign=({LEFT:'left',CENTER:'center',RIGHT:'right',JUSTIFIED:'justify'})[s.textAlignHorizontal]||'left'
   style.whiteSpace='pre-wrap';style.margin='0'
   if(n.characterStyleOverrides?.some(v=>v!==0))issue(n,mode,'rich-text','Mixed text styling or links require a dedicated rich-text conversion.')
   if(s.hyperlink){out.href=safeFigmaLink(s.hyperlink.url);if(!out.href)issue(n,mode,'link','The text link is not a supported safe web destination.')}
  }else if(image){
   if(n.children?.some(c=>c.visible!==false))issue(n,mode,'image-children','An image-filled container with visible children must be separated into image and content layers.')
   out.kind='image';out.asset_id=mode+':'+n.id;out.alt=n.name||''
   assets.push({id:out.asset_id,node_id:n.id,image_ref:image.imageRef,breakpoint:mode})
   style.width='100%';style.height='auto'
   issue(n,mode,'asset-pending','The original image layer must be exported and retained before draft execution.')
  }else if(['FRAME','GROUP','COMPONENT','INSTANCE','RECTANGLE'].includes(n.type)){
   const children=(n.children||[]).filter(c=>c.visible!==false)
   if(children.length&&!['HORIZONTAL','VERTICAL'].includes(n.layoutMode)&&!geometry.freeLayout)issue(n,mode,'free-layout','Free-positioned children need layout conversion; this preview uses document order.')
   style.display='flex';style.flexDirection=n.layoutMode==='HORIZONTAL'?'row':'column'
   style.gap=number(n.itemSpacing)+'px';style.flexWrap=n.layoutWrap==='WRAP'?'wrap':'nowrap'
   style.alignItems=({MIN:'flex-start',CENTER:'center',MAX:'flex-end',BASELINE:'baseline'})[n.counterAxisAlignItems]||'stretch'
   style.justifyContent=({MIN:'flex-start',CENTER:'center',MAX:'flex-end',SPACE_BETWEEN:'space-between'})[n.primaryAxisAlignItems]||'flex-start'
   style.padding=[n.paddingTop,n.paddingRight,n.paddingBottom,n.paddingLeft].map(v=>number(v)+'px').join(' ')
   if(n.type==='RECTANGLE')style.minHeight=number(n.absoluteBoundingBox?.height,1)+'px'
   if(n.layoutGrow)style.flexGrow=number(n.layoutGrow)
   out.children=children.map(c=>convert(c,mode,depth+1,n)).filter(Boolean)
  }else issue(n,mode,'node-type',n.type+' layers are not supported as editable blocks.')
  Object.assign(style,geometry.style)
  return out
 }
 const frames={desktop:convert(desktop,'desktop'),mobile:convert(mobile,'mobile')}
 return {schema:FIGMA_BUILD_SCHEMA,renderer:FIGMA_BUILD_RENDERER,source:{file_key:fileKey,file_version:version,desktop_id:desktop.id,mobile_id:mobile.id,desktop_width:number(desktop.absoluteBoundingBox?.width,1200),mobile_width:number(mobile.absoluteBoundingBox?.width,390)},frames,assets,issues,executable:!issues.some(i=>i.severity==='blocked')}
}

export function figmaNodeMarkup(n,assets=[]){
 const style=Object.entries(n.style).map(([k,v])=>k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+':'+v).join(';')
 const tag=n.kind==='disclosure'?'details':n.kind==='heading'?'h'+n.level:n.kind==='paragraph'?'p':'div'
 const asset=assets.find(a=>a.id===n.asset_id)
 if(n.kind==='video'){
  const poster=assets.find(a=>a.id===n.poster_id)
  return asset?.mime_type==='video/mp4'&&asset.bytes_base64&&poster?.mime_type==='image/png'&&poster.bytes_base64?
   '<video controls preload="metadata" style="width:100%;height:auto" aria-label="'+escape(n.alt||'Video')+'" src="data:video/mp4;base64,'+escape(asset.bytes_base64)+'" poster="data:image/png;base64,'+escape(poster.bytes_base64)+'"></video>':'<p>Video and poster pending</p>'
 }
 const body=n.kind==='image'?(asset?.bytes_base64?'<img style="width:100%;height:auto" alt="'+escape(n.alt)+'" src="data:image/png;base64,'+escape(asset.bytes_base64)+'">':'<p>Image pending: '+escape(n.alt)+'</p>'):n.text!==undefined?(n.href?'<a href="'+escape(n.href)+'">'+escape(n.text)+'</a>':escape(n.text)):n.children.map(child=>figmaNodeMarkup(child,assets)).join('')
 const open=n.kind==='disclosure'&&n.open?' open':''
 const summary=n.kind==='disclosure'?'<summary>'+escape(n.summary)+'</summary>':''
 return '<'+tag+open+' data-figma-node="'+escape(n.id)+'" style="'+escape(style)+'">'+summary+body+'</'+tag+'>'
}
export function figmaPreviewDocument(build,mode){
 if(!['desktop','mobile'].includes(mode))throw Error('Known breakpoint required.')
 return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; media-src data:; style-src &#39;unsafe-inline&#39;"><style>body{margin:0;font-family:Arial,sans-serif}*{box-sizing:border-box}a{color:inherit}p{overflow-wrap:anywhere}</style></head><body>'+figmaNodeMarkup(build.frames[mode],build.assets)+'</body></html>'
}
