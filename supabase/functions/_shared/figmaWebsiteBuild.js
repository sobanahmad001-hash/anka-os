import {responsiveSections} from './figmaFlow.js'
// Shared by the authenticated importer and the preview. No model-generated copy.
import {figmaDisclosure,interactionList} from './figmaDisclosure.js'
import {figmaLayoutGeometry} from './figmaLayoutGeometry.js'
import {figmaAnchor} from './figmaNavigation.js'
import {isVectorArtwork,verifiedPaintSource} from './figmaPaintSources.js'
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
function paintColor(paint){
 const base=color(paint.color),alpha=(paint.opacity??1)*(paint.color?.a??1)
 if(!base||!Number.isFinite(alpha)||alpha<0||alpha>1)return null
 return alpha===1?base:base+Math.round(alpha*255).toString(16).padStart(2,'0')
}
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

export function compileFigmaFrames({fileKey,version,desktop,mobile,components,paintSources}) {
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
  const artwork=depth>0&&isVectorArtwork(n)
  const childrenVisible=n.children?.some(c=>c.visible!==false)
  const complexPaint=fills.some(f=>!['SOLID','IMAGE'].includes(f.type))||fills.length>1
  const plate=!artwork && ['FRAME','GROUP','RECTANGLE','INSTANCE','COMPONENT'].includes(n.type) && (complexPaint||image&&childrenVisible)
   ? verifiedPaintSource(n,paintSources):null
  if(solid&&!plate&&!artwork){const c=paintColor(solid);if(c)style[n.type==='TEXT'?'color':'backgroundColor']=c}
  if(complexPaint&&!plate&&!artwork)issue(n,mode,'paint','The layer needs a matching background-only paint export.')
  if(image&&childrenVisible&&!plate&&!artwork)issue(n,mode,'image-children','Provide a matching background-only paint export to keep the content editable.')
  const effects=(n.effects||[]).filter(effect=>effect.visible!==false)
  if(!artwork&&effects.length){
   const effect=effects[0]
   if(effects.length===1&&effect.type==='BACKGROUND_BLUR'&&['NORMAL',undefined].includes(effect.blurType)&&Number.isFinite(effect.radius)&&effect.radius>=0&&effect.radius<=128)
    style.backdropFilter='blur('+number(effect.radius)+'px)'
   else issue(n,mode,'effects','This layer effect is not supported.')
  }
  if(n.rotation)issue(n,mode,'rotation','Rotated layers are not supported.')
  if(n.isMask)issue(n,mode,'mask','Masks are not supported.')
  if(n.layoutPositioning==='ABSOLUTE'&&!geometry.positioned)issue(n,mode,'absolute-position','Absolute-positioned layers require layout conversion.')
  if(n.strokeDashes?.length)issue(n,mode,'stroke-dashes','Dashed strokes are not supported.')
  if(depth>0&&n.layoutSizingHorizontal==='FIXED'&&Number.isFinite(n.absoluteBoundingBox?.width))style.width=number(n.absoluteBoundingBox.width)+'px'
  if(interactionList(n).length||n.transitionNodeID)issue(n,mode,'interaction','Prototype interactions require a separate implementation.')
  if(n.opacity!==undefined&&n.opacity!==1)style.opacity=number(n.opacity,1)
  if(n.cornerRadius)style.borderRadius=number(n.cornerRadius)+'px'
  if(n.strokes?.some(s=>s.visible!==false)){
   const stroke=n.strokes.find(s=>s.visible!==false),c=paintColor(stroke)
   if(stroke.type==='SOLID'&&c){style.borderStyle='solid';style.borderColor=c;style.borderWidth=number(n.strokeWeight,1)+'px'}else issue(n,mode,'stroke','This stroke cannot be reproduced.')
  }
  const out={id:n.id,name:n.name||n.id,kind:'group',style,children:[]}
  const disclosure=figmaDisclosure(n,components)
  if(artwork){
   out.kind='image';out.asset_id=mode+':'+n.id;out.alt=n.name==='Vector'||n.name==='Frame'?'':n.name||''
   // Export the artwork with its local paints, strokes and effects exactly once.
   for(const key of ['opacity','backgroundColor','borderWidth','borderColor','borderStyle','borderRadius'])delete style[key]
   if(n.absoluteBoundingBox){style.width=number(n.absoluteBoundingBox.width)+'px';style.height=number(n.absoluteBoundingBox.height)+'px'}
   assets.push({id:out.asset_id,node_id:n.id,breakpoint:mode,render_role:'artwork'})
   issue(n,mode,'asset-pending','Retain the source artwork before execution.')
  }else if(disclosure){
   out.kind='disclosure';out.summary=disclosure.summary;out.open=disclosure.open
   out.expanded_component_id=disclosure.sourceComponent
   const answer=convert(disclosure.answer,mode,depth+1)
   out.children=[answer]
   const rowHeight=disclosure.row.absoluteBoundingBox?.height
   const marker=disclosure.marker.fills?.find(p=>p.type==='SOLID'&&p.visible!==false)
   if(marker&&Number.isFinite(rowHeight)&&rowHeight>0&&rowHeight<=4096){
    out.markerColor=paintColor(marker)
    const label=convert(disclosure.label,mode,depth+1)
    for(const key of ['color','fontFamily','fontSize','fontWeight','lineHeight','letterSpacing']){
     if(label.style[key]!==undefined)style[key]=label.style[key]
    }
    const gap=number(disclosure.body.itemSpacing)
    const top=number(disclosure.body.paddingTop),bottom=number(disclosure.body.paddingBottom)
    // The entire original header row, including surrounding space, toggles the native disclosure.
    style.minHeight=Math.max(44,top+rowHeight+gap)+'px'
    if(disclosure.divider){
     const ink=disclosure.divider.fills?.find(p=>p.type==='SOLID'&&p.visible!==false)
     if(ink){style.borderColor=paintColor(ink);style.borderStyle='solid';style.borderWidth='0 0 '+number(disclosure.divider.absoluteBoundingBox?.height,1)+'px'}
    }
    answer.style.margin='0 0 '+(gap+bottom)+'px'
   }else issue(n,mode,'disclosure-style','Review the native FAQ marker and spacing.','warning')
  }else if(n.type==='TEXT'){
   out.kind=/^h[1-6](?:\b|:)/i.test(n.name||'')?'heading':'paragraph';out.level=out.kind==='heading'?Number(n.name[1]):undefined
   out.text=String(n.characters||'');if(out.text.length>16000)throw new FigmaFrameError('Text layer exceeds the supported length.')
   const s=n.style||{};style.fontSize=number(s.fontSize,16)+'px';style.fontWeight=number(s.fontWeight,400)
   if(s.fontFamily){
    const family=String(s.fontFamily).replace(/[^\w -]/g,'').trim().slice(0,80)
    if(family){
     const generic=/\b(?:mono\w*|courier|consolas)\b/i.test(family)?'monospace':
      !/sans/i.test(family)&&/serif|georgia|garamond|baskerville|times|playfair|cambria/i.test(family)?'serif':'sans-serif'
     style.fontFamily=family+', '+generic
     issue(n,mode,'font','Font “'+family+'” must be available on the WordPress site; otherwise the browser uses its '+generic+' fallback.','warning')
    }
   }
   if(s.lineHeightPx)style.lineHeight=number(s.lineHeightPx)+'px'
   if(s.letterSpacing)style.letterSpacing=number(Math.abs(s.letterSpacing))*(s.letterSpacing<0?-1:1)+'px'
   style.textAlign=({LEFT:'left',CENTER:'center',RIGHT:'right',JUSTIFIED:'justify'})[s.textAlignHorizontal]||'left'
   style.whiteSpace='pre-wrap';style.margin='0'
   if(n.characterStyleOverrides?.some(v=>v!==0))issue(n,mode,'rich-text','Mixed text styling or links require a dedicated rich-text conversion.')
   if(s.hyperlink){out.href=safeFigmaLink(s.hyperlink.url);if(!out.href)issue(n,mode,'link','The text link is not a supported safe web destination.')}
  }else if(image&&!childrenVisible&&!plate){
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
   if(plate){
    style.position='relative'
    if(!children.length||n.layoutSizingVertical==='FIXED')style.height=number(n.absoluteBoundingBox.height)+'px'
    const id=mode+':'+plate.id
    out.children.unshift({id:plate.id,name:'Background',kind:'paint',asset_id:id,alt:'',style:{},children:[]})
    assets.push({id,node_id:plate.id,source_node_id:n.id,breakpoint:mode,render_role:'paint',...(image?{image_ref:image.imageRef}:{})})
    issue(plate,mode,'asset-pending','Retain the verified background paint before execution.')
   }
  }else issue(n,mode,'node-type',n.type+' layers are not supported as editable blocks.')
  Object.assign(style,geometry.style)
  return out
 }
 const frames={desktop:convert(desktop,'desktop'),mobile:convert(mobile,'mobile')}
 for(const [mode,node] of [['desktop',desktop],['mobile',mobile]]){
  if(responsiveSections(frames[mode],node.absoluteBoundingBox?.width)){
   issues.push({severity:'warning',code:'responsive-sections',node_id:node.id,node_name:node.name,breakpoint:mode,
    message:'Sections now flow with their copy. Check heading levels, wrapping and spacing in the six-width WordPress review.'})
  }
 }
 return {schema:FIGMA_BUILD_SCHEMA,renderer:FIGMA_BUILD_RENDERER,source:{file_key:fileKey,file_version:version,desktop_id:desktop.id,mobile_id:mobile.id,desktop_width:number(desktop.absoluteBoundingBox?.width,1200),mobile_width:number(mobile.absoluteBoundingBox?.width,390)},frames,assets,issues,executable:!issues.some(i=>i.severity==='blocked')}
}

export function figmaNodeMarkup(n,assets=[]){
 const style=Object.entries(n.style).map(([k,v])=>k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+':'+v).join(';')
 const tag=n.kind==='disclosure'?'details':n.kind==='heading'?'h'+n.level:n.kind==='paragraph'?'p':'div'
 const asset=assets.find(a=>a.id===n.asset_id)
 if(n.kind==='paint'){
  return asset?.bytes_base64?'<div data-figma-paint aria-hidden="true"><img alt="" src="data:image/png;base64,'+escape(asset.bytes_base64)+'"></div>':'<p>Background pending</p>'
 }
 if(n.kind==='video'){
  const poster=assets.find(a=>a.id===n.poster_id)
  return asset?.mime_type==='video/mp4'&&asset.bytes_base64&&poster?.mime_type==='image/png'&&poster.bytes_base64?
   '<video controls preload="metadata" style="width:100%;height:auto" aria-label="'+escape(n.alt||'Video')+'" src="data:video/mp4;base64,'+escape(asset.bytes_base64)+'" poster="data:image/png;base64,'+escape(poster.bytes_base64)+'"></video>':'<p>Video and poster pending</p>'
 }
 const body=n.kind==='image'?(asset?.bytes_base64?'<img style="width:100%;height:auto" alt="'+escape(n.alt)+'" src="data:image/png;base64,'+escape(asset.bytes_base64)+'">':'<p>Image pending: '+escape(n.alt)+'</p>'):n.text!==undefined?(n.href?'<a href="'+escape(n.href)+'">'+escape(n.text)+'</a>':escape(n.text)):n.children.map(child=>figmaNodeMarkup(child,assets)).join('')
 const open=n.kind==='disclosure'&&n.open?' open':''
 const faq=n.kind==='disclosure'&&/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(n.markerColor||'')
 const summary=n.kind==='disclosure'?(faq?'<summary style="min-height:'+escape(n.style.minHeight||'44px')+'"><span>'+escape(n.summary)+'</span><span data-faq-marker aria-hidden="true" style="color:'+n.markerColor+'"></span></summary>':'<summary>'+escape(n.summary)+'</summary>'):''
 const id=figmaAnchor(n.id)
 if(n.kind==='disclosure'&&n.menu===true){
  return '<div id="'+id+'" style="'+escape(style)+'"><button type="button" aria-haspopup="true" style="width:100%;height:100%;padding:0;font:inherit;color:inherit;background:transparent;border:0;cursor:pointer" popovertarget="menu-'+id+'">'+escape(n.summary)+'</button><nav popover id="menu-'+id+'" aria-label="'+escape(n.summary)+'">'+body+'<button type="button" popovertarget="menu-'+id+'" popovertargetaction="hide">Close menu</button></nav></div>'
 }
 return '<'+tag+open+(faq?' data-figma-faq':'')+' id="'+id+'" data-figma-node="'+escape(n.id)+'" style="'+escape(style)+'">'+summary+body+'</'+tag+'>'
}
export function figmaPreviewDocument(build,mode){
 if(!['desktop','mobile'].includes(mode))throw Error('Known breakpoint required.')
 return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; media-src data:; style-src &#39;unsafe-inline&#39;"><style>body{margin:0;font-family:Arial,sans-serif}*{box-sizing:border-box}a{color:inherit}p,h1,h2,h3,h4,h5,h6{margin:0;overflow-wrap:anywhere}img{display:block;max-width:100%}[data-figma-node]:has(>[data-figma-paint]){isolation:isolate}[data-figma-paint]{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden;border-radius:inherit}[data-figma-paint] img,[data-figma-paint] figure{display:block;width:100%;height:100%;max-width:none;margin:0}[data-figma-faq]>summary{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:inherit;cursor:pointer;list-style:none}[data-figma-faq]>summary::-webkit-details-marker{display:none}[data-faq-marker]{flex:0 0 24px;text-align:center;font-size:26px;line-height:1}[data-faq-marker]::after{content:\'+\'}[data-figma-faq][open]>summary [data-faq-marker]::after{content:\'−\'}</style></head><body>'+figmaNodeMarkup(build.frames[mode],build.assets)+'</body></html>'
}
