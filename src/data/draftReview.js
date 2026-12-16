export const widths=[1920,1440,1024,768,390,360]
export function nextStep(page,stale,issues){
 const d=page.delivery||{}
 if(page.release?.outcome==='unresolved'||d.stage==='reconcile')return 'Hold · check original publication'
 if(d.hold||d.stage==='hold')return 'Release on hold'
 if(d.stage==='prerequisite')return 'Resolve dependency'
 if(d.client)return 'Waiting for client review'
 if(d.site?.current===false)return 'Update shared layout'
 if(stale)return 'Review changed Figma version'
 if(d.build&&!d.current)return 'Prepare latest draft'
 if(d.stage==='verified')return 'Verified live'
 if(d.stage==='verification')return 'Check live page and SEO'
 if(d.stage==='stale')return 'Refresh changed work'
 if(!d.approved){
  if(page.mode==='undecided')return 'Set search intent and brief'
  if(issues?.length)return 'Check design pair'
  return 'Complete copy and design review'
 }
 if(d.current){
  if(d.check?.widths?.some(w=>w.issues))return 'Resolve draft issues'
  if(!d.check?.widths)return 'Check saved WordPress draft'
  if(!d.qa||!d.accepted)return 'Review current draft and design'
 }
 if(!d.seoMatches)return 'Review SEO'
 if(d.stage==='release')return d.authorized?'Confirm release':'Authorize release'
 if(d.stage==='qa')return 'Complete page QA'
 return 'Prepare WordPress draft'
}

export function safePreview(raw,origin){
 if(!/^https:\/\/[a-z0-9.-]+$/.test(origin)||new URL(origin).origin!==origin||!raw.startsWith('<!doctype html>'))throw Error('Unexpected draft origin or format.')
 // Parsing in a detached document keeps the response inert. Never import its
 // nodes into the dashboard. The visible and measured frames both block scripts.
 const doc=document.implementation.createHTMLDocument('')
 doc.documentElement.innerHTML=raw
 doc.querySelectorAll('script,iframe,object,embed,base,link,meta,form,svg,math,noscript,portal,frame,frameset,audio,video,source').forEach(n=>n.remove())
 for(const node of doc.querySelectorAll('*')){
  for(const attr of [...node.attributes]){
   if(/^on|^(?:srcdoc|srcset|href|action|formaction|ping|target|poster|background)$/i.test(attr.name))node.removeAttribute(attr.name)
  }
  if(node.hasAttribute('src')){
   const url=new URL(node.getAttribute('src'),origin)
   if(node.tagName!=='IMG'||url.origin!==origin||url.username||url.password)throw Error('Review images must belong to the paired site.')
   node.setAttribute('src',url.href)
   node.setAttribute('loading','eager')
  }
 }
 if(!doc.querySelector('.anka-figma-page')||doc.querySelector('[data-migration="preview"]'))throw Error('Rebuild the current full-resolution Figma draft.')
 return '<!doctype html><html><head><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src '+origin+'; form-action \'none\'; base-uri \'none\'">'+doc.head.innerHTML+'</head>'+doc.body.outerHTML+'</html>'
}

export function measure(frame,width){
 const doc=frame.contentDocument, view=frame.contentWindow
 const mode=width>=768?'desktop':'mobile'
 const root=doc.querySelector('.anka-figma-'+mode)
 const warnings=new Set(),errors=new Set(),labels=[],fonts=new Set()
 let images=0,headings=0
 if(doc.documentElement.scrollWidth>width+2)errors.add('Horizontal overflow')
 if(!root?.offsetWidth)errors.add('Missing '+mode+' layout')
 const rect=n=>n.getBoundingClientRect()
 for(const n of root?.querySelectorAll('img,h1,h2,h3,h4,h5,h6,p,button')||[]){
  const b=rect(n),label=(n.innerText||n.alt||n.tagName).trim().slice(0,30)
  if(!b.width||!b.height||view.getComputedStyle(n).visibility==='hidden'){
   if(n.tagName==='IMG'&&!n.naturalWidth)errors.add('Missing image · '+label)
   continue
  }
  if(b.left< -2||b.right>width+2)errors.add('Off screen · '+label)
  if(n.tagName==='IMG'){
   images++
   if(!n.complete||!n.naturalWidth)errors.add('Missing image · '+label)
   else if(n.naturalWidth+2<b.width||n.naturalHeight+2<b.height)errors.add('Low resolution · '+label)
   if(!n.hasAttribute('alt'))warnings.add('Review alternative text')
  }else{
   if(n.tagName==='H1')headings++
   const style=view.getComputedStyle(n)
   fonts.add(style.fontFamily.split(',')[0].replace(/['"]/g,'').trim())
   const menuIcon=n.matches('button[aria-haspopup][popovertarget]')&&style.fontSize==='0px'&&
    parseFloat(view.getComputedStyle(n,'::before').width)>0
   if(!menuIcon&&parseFloat(style.fontSize)<11)warnings.add('Small text · '+label)
   if(n.scrollWidth>n.clientWidth+3||n.scrollHeight>n.clientHeight+3)errors.add('Text overflow · '+label)
   if(n.tagName!=='BUTTON')labels.push([b,label])
  }
  for(let p=n.parentElement;p&&p!==root;p=p.parentElement){
   const a=rect(p)
   if(view.getComputedStyle(p).overflow==='hidden'&&(b.top<a.top-3||b.bottom>a.bottom+3||b.left<a.left-3||b.right>a.right+3)){
    errors.add('Clipped · '+label);break
   }
  }
 }
 if(headings!==1)errors.add('Expected one visible H1')
 labels.sort(([a],[b])=>a.top-b.top)
 for(let i=0;i<labels.length;i++){
  const [a,name]=labels[i]
  for(let j=i+1;j<labels.length&&labels[j][0].top<a.bottom-4;j++){
   const [b,other]=labels[j]
   if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>4&&Math.min(a.bottom,b.bottom)-b.top>4)errors.add('Overlap · '+name+' / '+other)
  }
 }
 return {width,images,fonts:[...fonts],errors:[...errors],warnings:[...warnings]}
}

export async function runWidths(html,signal,progress){
 const frame=document.createElement('iframe')
 frame.setAttribute('sandbox','allow-same-origin')
 frame.setAttribute('aria-hidden','true')
 frame.style.cssText='position:fixed;left:-6000px;top:0;border:0;pointer-events:none;max-width:none;height:920px;width:1920px'
 const results=[]
 try{
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Draft preview timed out.')),30000)
   frame.onload=()=>{clearTimeout(timer);resolve()}
   frame.srcdoc=html
   document.body.appendChild(frame)
  })
  const doc=frame.contentDocument
  await Promise.all([...doc.images].map(img=>img.decode().catch(()=>{})))
  await doc.fonts.ready
  for(const width of widths){
   signal.throwIfAborted()
   progress(width)
   frame.style.width=width+'px'
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
   results.push(measure(frame,width))
  }
  return results
 }finally{frame.remove()}
}

export const summary=rows=>rows.map(r=>({width:r.width,images:r.images,issues:r.errors.length,warnings:r.warnings.length}))
