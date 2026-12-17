// Keep stable frame IDs. Never use file order to break ties.
const words=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const archive=/\b(archive[d]?|old|deprecated|obsolete|draft|prototype|explorations?|discarded|backup|hover|pressed|state[s]?)\b/
const brand=/\b(brand|branding|logo[s]?|palette|typography|mood ?board|guidelines?|wordmark|visual identity|colour[s]?|color[s]?)\b/
const device=/\b(mobile|phone|iphone|android|desktop|laptop|web|responsive|tablet)\b/
const clean=s=>words(s).replace(/\b(mobile|phone|iphone|android|desktop|laptop|web|website|responsive|release|sources?|screen|final|designs?|page|px|v\d+|hd|full|approved|[0-9]{3,4}px)\b/g,' ').replace(/\b(1920|1440|1280|1366|390|375|414|430)\b/g,' ').replace(/\s+/g,' ').trim().replace(/^home$/,'homepage')
export function frameKind(f){
 const name=words(f.name),path=words([f.page,f.section,name].join(' '))
 if(archive.test(path))return 'hidden'
 if(brand.test(name)||brand.test(words(f.section))||brand.test(words(f.page))&&!device.test(name))return 'brand'
 if(/\b(components?|navigation|icons?|tokens?|ui kit|design system|handover)\b/.test(path))return 'components'
 if(f.nested&&!device.test(name))return 'detail'
 return 'website'
}
function sizeOf(f){
 const s=words([f.name,f.section,f.page].join(' '))
 const mobile=/\b(mobile|phone|iphone|android)\b/.test(s),desktop=/\b(desktop|laptop)\b/.test(s)
 if(mobile&&desktop||/\btablet\b/.test(s))return ''
 if(mobile||desktop)return mobile?'mobile':'desktop'
 return f.width>=1024?'desktop':f.width>=300&&f.width<=520?'mobile':''
}
export function matchPages(pages,frames,pins={}){
 const candidates=frames.filter(f=>frameKind(f)==='website').map(f=>({...f,device:sizeOf(f),label:clean(f.name)||clean(f.section)}))
 const aliases=pages.map(p=>new Set([clean(p.title?.split('|')[0]),clean(p.path),clean(p.path?.split('/').filter(Boolean).at(-1)),p.path==='/'?'homepage':''].filter(Boolean)))
 const used=new Map()
 const results=pages.map((page,i)=>{
  const row={id:page.id,desktop:'',mobile:'',issues:[]}
  for(const mode of ['desktop','mobile']){
   const pinned=pins[page.id]?.[mode]
   const matches=pinned?candidates.filter(f=>f.id===pinned):candidates.filter(f=>f.device===mode&&aliases[i].has(f.label)&&f.label.length>1)
   if(matches.length===1){
    const id=matches[0].id
    row[mode]=id
    if(!used.has(id))used.set(id,[])
    used.get(id).push([row,mode])
   }else row.issues.push(mode+(pinned?' source changed':matches.length?' has variants':' missing'))
  }
  return row
 })
 for(const group of used.values())if(group.length>1)for(const [row,mode] of group){row[mode]='';row.issues.push(mode+' used twice')}
 return results
}
export function indexDesign(document,onBrandFrame){
 const frames=[],fonts=new Set(),colors=new Set(),notes=new Set()
 function visit(n,page,section,depth,inside){
  const frame=n.type==='FRAME',name=String(n.name||'').slice(0,200)
  const f={id:n.id,name,page,section,nested:depth>0,width:Math.round(n.absoluteBoundingBox?.width||0)}
  if(archive.test(words(name)))return
  const isBrand=inside||frameKind(f)==='brand'
  if(frame&&(depth===0||device.test(words(name))||(!inside&&isBrand))){
   if(isBrand||frameKind(f)==='website')frames.push({...f,kind:isBrand?'brand':'website'})
   if(isBrand)onBrandFrame?.(n)
  }
  if(isBrand){
   if(n.style?.fontFamily)fonts.add(n.style.fontFamily)
   if(n.type==='TEXT'&&n.characters?.trim()&&notes.size<100)notes.add(n.characters.trim().slice(0,160))
   for(const fill of Array.isArray(n.fills)?n.fills:[]){
    if(fill.visible!==false&&fill.type==='SOLID'&&fill.color)colors.add('#'+['r','g','b'].map(k=>Math.round(fill.color[k]*255).toString(16).padStart(2,'0')).join(''))
   }
  }
  for(const child of n.children||[])visit(child,page,n.type==='SECTION'?name:section,depth+Number(frame),isBrand)
 }
 for(const page of document.children||[])if(!archive.test(words(page.name)))for(const node of page.children||[])visit(node,page.name,'',0,false)
 return {frames,fonts:[...fonts].slice(0,24),colors:[...colors].slice(0,32),notes:[...notes]}
}
