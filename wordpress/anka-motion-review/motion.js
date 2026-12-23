// Enhance existing editable nodes. No remote resources or injected HTML.
;(()=>{
 const allowed=['journey','capabilities','workspace','case','marquee','orbit','footer','trails','faq']
 const errors=[]
 const byId=id=>document.getElementById('anka-layer-'+String(id).replace(/[:;]/g,'-'))
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 const touch=matchMedia('(hover: none)')
 function setup(spec){
  const root=byId(spec.root),items=(spec.items||[]).map(byId),buttons=(spec.buttons||[]).map(byId)
  if(!root||!allowed.includes(spec.kind)||items.some(n=>!n||!root.contains(n))||
     buttons.some(n=>!n||!root.contains(n)))throw Error('Missing approved layer')
  if(!items.length)throw Error('Missing states')
  let visible=false,hover=false,focused=false,index=0,timer
  const running=[],kind=spec.kind
  const requireCount=n=>{if(items.length!==n)throw Error('Expected '+n+' states')}
  const animate=(node,keys,options)=>{const a=node.animate(keys,{iterations:Infinity,...options});a.pause();running.push(a)}
  const select=i=>{
   index=i
   items.forEach((node,j)=>{
    node.style.opacity=i===j?'1':'0'
    node.style.pointerEvents=i===j?'':'none'
    node.inert=i!==j
    node.setAttribute('aria-hidden',String(i!==j))
    if(buttons[j])buttons[j].setAttribute('aria-pressed',String(i===j))
   })
   root.dataset.state=String(i)
  }
  if(kind==='capabilities'){
   requireCount(5)
   if(buttons.length!==5||buttons.some(b=>items.some(n=>n.contains(b))))throw Error('Five independent selectors required')
   buttons.forEach((b,i)=>{
    if(b.tagName!=='BUTTON'){b.tabIndex=0;b.setAttribute('role','button')}
    b.setAttribute('aria-controls',items[i].id)
    for(const event of ['pointerenter','focus','click'])b.addEventListener(event,()=>select(i))
    b.addEventListener('keydown',e=>{
     if(['Enter',' '].includes(e.key)){e.preventDefault();select(i)}
     if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();buttons[(i+(e.key==='ArrowLeft'?4:1))%5].focus()}
    })
   })
   select(0)
  }else if(kind==='journey'){
   requireCount(1)
   const path=root.querySelector('svg path[data-journey]')
   if(!path||!path.getTotalLength()||items[0].namespaceURI!==path.namespaceURI||
      path.parentElement!==items[0].parentElement)throw Error('Approved SVG path and light must share a coordinate system')
   const points=Array.from({length:27},(_,i)=>{
    const p=path.getPointAtLength(path.getTotalLength()*i/26)
    return {transform:'translate('+p.x+'px,'+p.y+'px)'}
   })
   animate(items[0],points,{duration:spec.duration||5200,easing:'steps(26,end)'})
  }else if(kind==='marquee'){
   requireCount(2)
   for(const item of items)animate(item,[{translate:'0%'},{translate:'-100%'}],{duration:24000})
   items[1].inert=true;items[1].setAttribute('aria-hidden','true')
  }else if(kind==='workspace'||kind==='case'){
   if(kind==='workspace')requireCount(7)
   if(items.length<2)throw Error('Case sequence required')
   select(0)
  }else if(kind==='trails'){
   requireCount(6)
   items.forEach((n,i)=>animate(n,[{translate:'0 0'},{translate:'0 -50%'}],{duration:spec.duration||18000,delay:-900*i}))
  }else if(kind==='footer'){
   requireCount(9)
   items.forEach((n,i)=>animate(n,[{opacity:0},{opacity:1,offset:.05},{opacity:0,offset:.1},{opacity:0}],{duration:3200,delay:i*340}))
  }else if(kind==='orbit'){
   items.forEach((n,i)=>animate(n,[{rotate:'0deg'},{rotate:i%2?'-360deg':'360deg'}],{duration:spec.duration||16000}))
   root.addEventListener('pointermove',e=>{
    if(reduce.matches||!visible)return
    const r=root.getBoundingClientRect()
    root.style.setProperty('--glow-x',e.clientX-r.left+'px')
    root.style.setProperty('--glow-y',e.clientY-r.top+'px')
   })
  }else if(kind==='faq'){
   if(items.some(n=>n.tagName!=='DETAILS'))throw Error('Native disclosures required')
   items.forEach(n=>n.addEventListener('toggle',()=>{if(n.open)for(const other of items)if(other!==n)other.open=false}))
  }
  function sync(){
   clearTimeout(timer)
   const active=kind!=='case'||touch.matches||hover||focused
   const play=active&&visible&&!reduce.matches&&!document.hidden
   for(const a of running){
    if(play)a.play()
    else{a.pause();if(reduce.matches)a.currentTime=0}
   }
   if(kind==='workspace'||kind==='case'){
    items.forEach(n=>n.style.transition=reduce.matches?'none':'opacity 250ms ease')
    if(!active||reduce.matches)select(0)
    else if(play)timer=setTimeout(()=>{select((index+1)%items.length);sync()},(kind==='workspace'?850:spec.dwell||850)+250)
   }
  }
  if(kind==='case'){
   root.addEventListener('pointerenter',()=>{hover=true;sync()})
   root.addEventListener('pointerleave',()=>{hover=false;sync()})
   root.addEventListener('focusin',()=>{focused=true;sync()})
   root.addEventListener('focusout',e=>{focused=root.contains(e.relatedTarget);sync()})
  }
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(root)
  document.addEventListener('visibilitychange',sync)
  reduce.addEventListener('change',sync);touch.addEventListener('change',sync)
  root.dataset.motion=kind
  sync()
 }
 for(const spec of window.ankaReviewNodes||[]){
  try{setup(spec)}catch(e){errors.push({root:spec.root,reason:e.message})}
 }
 window.ankaReviewErrors=errors
})()
