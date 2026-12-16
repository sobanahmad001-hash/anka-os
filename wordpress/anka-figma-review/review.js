/* global ankaReview, ajaxurl */
;(()=>{
 const run=document.querySelector('#anka-run'),results=document.querySelector('#anka-results')
 const holder=document.querySelector('#anka-preview')
 const note=(msg)=>{const p=document.createElement('p');p.textContent=msg;results.appendChild(p)}
 const widths=[1920,1440,1024,768,390,360]
 const frame=document.createElement('iframe')
 frame.style.cssText='border:0;height:820px;display:block;max-width:none'
 frame.title='Saved WordPress draft'
 const ready=async w=>{
  frame.style.width=w+'px'
  if(!frame.isConnected)await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Preview timed out')),25000)
   frame.onload=()=>{clearTimeout(timer);resolve()}
   frame.src=ankaReview.url
   holder.replaceChildren(frame)
  })
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  const doc=frame.contentDocument
  if(!doc||!doc.querySelector('.anka-figma-page'))throw Error('Open the saved Anka draft and verify your session.')
  const root=doc.querySelector(w>=768?'.anka-figma-desktop':'.anka-figma-mobile')
  if(!root?.offsetWidth)throw Error('Missing responsive frame')
  await Promise.all([...root.querySelectorAll('img')].map(async img=>{
   img.loading='eager'
   try{await img.decode()}catch{ /* checked below */ }
  }))
  await doc.fonts.ready
  if(root.querySelector('img[loading="lazy"]'))throw Error('Incomplete media load')
  return {doc,root}
 }
 async function review(width){
  const {doc,root}=await ready(width),errors=new Set(),warnings=new Set()
  const rect=n=>n.getBoundingClientRect()
  const visible=n=>rect(n).width>0&&rect(n).height>0
  const nodes=[...root.querySelectorAll('p,h1,h2,h3,h4,h5,h6,button,figure,img')].filter(visible)
  const headings=nodes.filter(n=>n.tagName==='H1').length
  if(headings!==1)errors.add('Expected one visible H1')
  if(doc.documentElement.scrollWidth>width+2)errors.add('Page overflows viewport')
  let images=0
  const fonts=new Set(),labels=[]
  for(const node of nodes){
   const b=rect(node),label=node.innerText?.slice(0,20)||node.alt||node.tagName
   if(b.left< -2||b.right>width+2)errors.add('Off screen '+label)
   if(node.tagName==='IMG'){
    images++
    const slot=node.closest('[data-figma-paint]')||node.closest('[data-figma-node]')
    if(!node.complete||!node.naturalWidth)errors.add('Missing '+label)
    else if(node.naturalWidth+2<b.width||node.naturalHeight+2<b.height)errors.add('Low resolution '+label)
    if(slot&&b.width+2<rect(slot).width)errors.add('Image does not fill its slot '+label)
   }else if(!['FIGURE','BUTTON'].includes(node.tagName)){
    const style=frame.contentWindow.getComputedStyle(node)
    const family=style.fontFamily.split(',')[0].replace(/["']/g,'').trim()
    if(!/^(Arial|Georgia|Times New Roman|Verdana|Helvetica|sans-serif|serif|monospace|system-ui)$/i.test(family))fonts.add(family)
    if(parseFloat(style.fontSize)<11)warnings.add('Small text '+label)
    if(node.clientHeight+3<node.scrollHeight||node.clientWidth+3<node.scrollWidth)errors.add('Text overflow '+label)
    labels.push([b,label])
   }
   for(let p=node.parentElement;p&&p!==root;p=p.parentElement){
    const box=rect(p)
    if(frame.contentWindow.getComputedStyle(p).overflow==='hidden'&&(b.top<box.top-3||b.bottom>box.bottom+3||b.left<box.left-3||b.right>box.right+3)){
     errors.add('Clipped '+label);break
    }
   }
  }
  for(const [i,[a,name]] of labels.entries())for(const [b,other] of labels.slice(i+1)){
   if(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>4&&Math.min(a.right,b.right)-Math.max(a.left,b.left)>4)errors.add('Overlap '+name+' / '+other)
  }
  for(const family of fonts){
   if(![...doc.fonts].some(f=>f.family.replace(/["']/g,'')===family&&f.status==='loaded'))errors.add('Unverified font '+family)
  }
  if(!images&&root.querySelector('figure'))errors.add('Image not visible')
  const reference=ankaReview.reference?.[width>=768?'desktop':'mobile']
  if(reference){
   const sections=[...root.firstElementChild.children]
   if(sections.length!==reference.sections.length)errors.add('Section count changed')
   if([390,1440,1920].includes(width)){
    reference.sections.forEach(({height,name},i)=>{
     const section=sections[i]
     if(!section)return
     const delta=Math.abs(rect(section).height-height)/height
     if(delta>.25)errors.add('Section height '+name)
     else if(delta>.1)warnings.add(name+' spacing '+Math.round(delta*100)+'%')
    })
    if(images!==reference.images)errors.add('Image count changed')
   }
  }
  note(width+' px · '+images+' images · '+(errors.size?[...errors].join(' | '):'Passed')+(warnings.size?' · Review '+[...warnings].join(' | '):''))
  return {width,images,headings,errors:[...errors]}
 }
 run.onclick=async()=>{
  run.disabled=true;results.replaceChildren()
  try{
   if(frame.isConnected)frame.remove()
   const report=[]
   for(const w of widths)report.push(await review(w))
   const response=await fetch(ajaxurl,{method:'POST',body:new URLSearchParams({action:'anka_flow_review',draft:ankaReview.draft,token:ankaReview.token,report:JSON.stringify(report)})})
   const result=await response.json()
   if(!result.success)throw Error('Draft changed. Refresh this review.')
   note(result.data.passed?'Checks passed for this version. Manager approval is still required.':'Release held. Resolve the reported issues and verify the saved source.')
  }catch(e){note('Review incomplete. '+e.message)}
  finally{run.disabled=false}
 }
})()
