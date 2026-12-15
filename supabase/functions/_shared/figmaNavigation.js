// Navigation annotations belong to an exact source frame in the versioned project file.
const nodeId = /^\d+:\d+$/
const pathPattern = /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*\/?$/
const blockedPath = /^\/(?:wp-admin|wp-json|wp-content|wp-includes|wp-login)(?:\/|$)/
// These site adapter fragments open an existing enquiry dialog without submitting it.
const enquiryFragments = new Set(['hs-quote','hs-contact','hs-postcode'])
export const figmaAnchor = id => 'anka-layer-' + id.replaceAll(':','-').replaceAll(';','-')

export function applyFigmaNavigation(build,document,pages) {
 const library=document.children.filter(p=>p.type==='CANVAS'&&p.name==='Anka · Website navigation')
 if(!library.length)return
 if(library.length!==1)throw Error('Choose one navigation library in this Figma file.')
 const pathKey=path=>path.replace(/\/$/,'')||'/'
 const paths=new Set(pages.filter(page=>typeof page.path==='string').map(page=>pathKey(page.path)))
 for(const mode of ['desktop','mobile']){
  const frame=build.frames[mode]
  const maps=library[0].children.filter(n=>n.type==='TEXT'&&n.name==='Navigation for '+frame.id)
  if(!maps.length)continue
  if(maps.length!==1||maps[0].characters.length>24000)throw Error('Use one bounded navigation map per frame.')
  const links=JSON.parse(maps[0].characters)
  if(!Array.isArray(links)||links.length>64)throw Error('Invalid frame navigation map.')
  const nodes=new Map()
  const visit=n=>{nodes.set(n.id,n);n.children.forEach(visit)}
  visit(frame)
  const seen=new Set()
  const warnings=[]
  const replacedAssets=new Set()
  function markReplacedArtwork(node){
   if(node.asset_id)replacedAssets.add(node.asset_id)
   node.children.forEach(markReplacedArtwork)
  }
  function target(item,source){
   if(typeof item.label!=='string'||!item.label.trim()||item.label.length>120)throw Error('Each navigation item needs a label.')
   const keys=['section','path','pending','unavailable'].filter(k=>item[k]!==undefined)
   if(keys.length!==1)throw Error('Choose one navigation destination.')
   if(item.fragment!==undefined&&(keys[0]!=='path'||!enquiryFragments.has(item.fragment)))throw Error('Choose a supported enquiry action on an existing project page.')
   if(item.pending===true||item.unavailable===true){
    if(item.pending)warnings.push({node_id:source.id,node_name:source.name,breakpoint:mode,code:'navigation-publication-hold',severity:'warning',message:'Awaiting a live destination for '+item.label+'. Public release is on hold.'})
    return null
   }
   if(item.section&&nodeId.test(item.section)&&nodes.has(item.section))return '#'+figmaAnchor(item.section)
   if(typeof item.path==='string'&&pathPattern.test(item.path)&&!item.path.startsWith('//')&&!blockedPath.test(item.path)&&paths.has(pathKey(item.path)))return item.fragment?item.path+'#'+item.fragment:item.path
   throw Error('Choose an existing page or a section in the same frame for '+item.label+'.')
  }
  for(const link of links){
   const src=nodes.get(link.source)
   if(!src||seen.has(src.id)||!nodeId.test(src.id))throw Error('Navigation source missing or repeated. Refresh the frame map.')
   seen.add(src.id)
   if(src.kind!=='group'&&src.kind!=='paragraph'&&src.kind!=='heading')throw Error('Choose a text or group layer for navigation.')
   if(Array.isArray(link.items)){
    if(link.items.length<1||link.items.length>20||typeof link.label!=='string'||!link.label.trim()||link.label.length>120)throw Error('Add a menu label and items.')
    const entries=link.items.map((item,index)=>{
     const href=target(item,src)
     // Instance-style IDs keep generated menu rows distinct from actual source layers.
     return {id:'I'+src.id+';0:'+index,kind:'paragraph',name:item.label,text:item.label,style:{margin:'0',padding:'8px',backgroundColor:'#ffffff',color:'#14283b'},children:[],...(href?{href}:{})}
    })
    // Preserve the foreground treatment of the source trigger when its prototype
    // contents become a native menu. Icon-only controls use their stroke/fill.
    const label=src.children.find(child=>typeof child.text==='string')
    if(label){
     for(const key of ['color','fontFamily','fontSize','fontWeight','lineHeight','letterSpacing']){
      if(label.style[key])src.style[key]=label.style[key]
     }
     if(link.label.toLowerCase()===label.text.trim().toLowerCase())link.label=label.text.trim()
    }else{
     const mark=src.children.find(child=>child.style?.backgroundColor||child.style?.borderColor)
     const ink=mark?.style.backgroundColor||mark?.style.borderColor
     if(ink)src.style.color=ink
    }
    src.children.forEach(markReplacedArtwork)
    src.kind='disclosure';src.summary=link.label;src.open=false;src.menu=true;src.children=entries
    delete src.text;delete src.href
   }else{
    const href=target(link,src)
    const texts=[]
    const collect=n=>{if(n.text?.trim())texts.push(n);n.children.forEach(collect)}
    collect(src)
    if(texts.length!==1||texts[0].text.trim()!==link.label.trim())throw Error('The selected link label has changed. Recheck '+link.label+'.')
    if(href)texts[0].href=href
    else delete texts[0].href
   }
  }
  const remainingAssets=new Set()
  function collectRemaining(node){
   if(node.asset_id)remainingAssets.add(node.asset_id)
   node.children.forEach(collectRemaining)
  }
  collectRemaining(frame)
  const removedNodes=new Set()
  build.assets=build.assets.filter(asset=>{
   if(asset.breakpoint!==mode||!replacedAssets.has(asset.id)||remainingAssets.has(asset.id))return true
   removedNodes.add(asset.node_id)
   return false
  })
  build.issues=build.issues.filter(issue=>{
   if(issue.breakpoint!==mode)return true
   if(issue.code==='asset-pending'&&removedNodes.has(issue.node_id))return false
   return issue.code!=='interaction'||!seen.has(issue.node_id)
  }).concat(warnings)
 }
 build.executable=!build.issues.some(i=>i.severity==='blocked')
}
