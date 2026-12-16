// Convert only measured, non-overlapping section stacks. Retain art-directed
// overlays in their local coordinate space, and never guess a missing section.
const num=v=>parseFloat(v)||0
const px=v=>Math.round(v*100)/100+'px'
const pct=(v,w)=>Math.round(10000*v/w)/100+'%'
const x=n=>num(n.style.left), y=n=>num(n.style.top), w=n=>num(n.style.width), h=n=>num(n.style.height)
const bottom=n=>y(n)+h(n)
const words=n=>['paragraph','heading'].includes(n.kind)
const photo=n=>n.kind==='image'||(n.kind==='group'&&n.children.length===1&&n.children[0].kind==='image')
const axis=(direction='column')=>({display:'flex',flexDirection:direction,boxSizing:'border-box',minWidth:'0',maxWidth:'100%'})
function flow(n,width,wrap=true){
 const s=n.style
 for(const key of ['left','top','height','overflow','position'])delete s[key]
 Object.assign(s,{width,maxWidth:'100%',minWidth:'0'})
 if(wrap&&photo(n)&&n.kind==='group')flow(n.children[0],'100%')
}
function auto(n){
 if(n.kind!=='group')return
 if(n.style.display==='flex'&&n.children.some(c=>c.kind!=='paint'&&c.style.position!=='absolute')){
  delete n.style.overflow
  if(n.style.height&&num(n.style.height)>60){n.style.minHeight=n.style.height;delete n.style.height}
  if(n.children.some(c=>c.kind==='paint'))n.style.position='relative'
  for(const c of n.children)if(c.style.position!=='absolute')auto(c)
 }
}
export function responsiveSections(frame,width){
 const sections=frame.children||[]
 if(!/^\d+:\d+$/.test(frame.id))return false
 if(!Number.isFinite(width)||width<=0||sections.length<2||!sections.every((s,i)=>s.kind==='group'&&s.style.position==='absolute'&&
    Math.abs(w(s)-width)<2&&Math.abs(x(s))<2&&h(s)>0&&(!i||y(s)>=bottom(sections[i-1])-1)))return false
 const plans=[]
 for(const s of sections){
  const nodes=s.children.filter(n=>n.kind!=='paint')
  if(nodes.length&&nodes.every(n=>n.style.position!=='absolute')){plans.push({s});continue}
  if(s.children.length!==nodes.length||!nodes.length||!nodes.every(n=>n.style.position==='absolute'&&(words(n)||photo(n)||h(n)<=2)))return false
  const sorted=nodes.slice().sort((a,b)=>y(a)-y(b)||x(a)-x(b))
  const image=sorted.find(photo)
  const side=image&&sorted.some(n=>words(n)&&y(n)<bottom(image)&&bottom(n)>y(image))
  const copy=side?sorted.filter(n=>n!==image):sorted
  if(!copy.length||side&&copy.some(n=>x(n)<x(image)+w(image)-1&&x(n)+w(n)>x(image)+1))return false
  const rows=[]
  for(const n of copy){
   const row=rows.at(-1)
   if(row&&y(n)<row.end-2){
    if(row.nodes.some(a=>x(n)<x(a)+w(a)-1&&x(n)+w(n)>x(a)+1))return false
    row.nodes.push(n);row.end=Math.max(row.end,bottom(n))
   }else rows.push({nodes:[n],start:y(n),end:bottom(n)})
  }
  plans.push({s,rows,side,image,copy})
 }
 let index=0
 const group=(children,style)=>({id:'I'+frame.id+';990000:'+ ++index,name:'Responsive group',kind:'group',children,style:{...axis(),...style}})
 const all=[]
 function collect(n){if(words(n)&&!n.href&&n.text?.trim())all.push(n);if(n.kind!=='disclosure')n.children?.forEach(collect)}
 collect(frame)
 const title=n=>num(n.style.fontSize)
 if(!all.some(n=>n.kind==='heading'&&n.level===1)){
  const lead=all.filter(n=>title(n)>=30).sort((a,b)=>title(b)-title(a))[0]
  if(lead)Object.assign(lead,{kind:'heading',level:1})
 }
 let previous=0
 for(const {s,rows,side,image,copy} of plans){
  const top=y(s),height=h(s)
  flow(s,'100%',false)
  if(top>previous)s.style.margin=px(top-previous)+' 0 0 0'
  previous=top+height
  if(!rows){
   s.style.minHeight=px(height)
   if(s.style.padding)s.style.padding=s.style.padding.split(' ').map((v,i)=>i%2?pct(num(v),width):v).join(' ')
   auto(s);continue
  }
  const heading=copy.filter(n=>words(n)&&!n.href&&title(n)>=28).sort((a,b)=>title(b)-title(a))[0]
  if(heading&&heading.kind==='paragraph')Object.assign(heading,{kind:'heading',level:2})
  const left=side?Math.min(...copy.map(x)):0,right=side?Math.max(...copy.map(n=>x(n)+w(n))):width
  const span=right-left
  let end=0
  const content=rows.map(row=>{
   const gap=Math.max(0,row.start-end);end=row.end
   const nodes=row.nodes.sort((a,b)=>x(a)-x(b))
   let cursor=left
   for(const n of nodes){
    const shift=x(n)-cursor,size=w(n),line=h(n)<=2
    cursor=x(n)+size
    flow(n,pct(size,span))
    if(line)n.style.height='1px'
    n.style.margin=[nodes.length===1?px(gap):'0','0','0',pct(shift,span)].join(' ')
   }
   return nodes.length===1?nodes[0]:group(nodes,{...axis('row'),width:'100%',margin:px(gap)+' 0 0 0'})
  })
  const tail=Math.max(0,height-end)
  Object.assign(s.style,axis(side?'row':'column'),{alignItems:'stretch',justifyContent:'flex-start',gap:'0',padding:'0 0 '+px(side?0:tail)+' 0'})
  if(side){
   const imageLeft=x(image),imageWidth=w(image),imageTop=y(image),after=height-bottom(image)
   const first=imageLeft<left
   flow(image,pct(imageWidth,width))
   image.style.margin=[px(imageTop),'0',px(Math.max(0,after)),pct(first?imageLeft:imageLeft-right,width)].join(' ')
   image.style.alignItems='stretch'
   const column=group(content,{width:pct(span,width),margin:'0 0 '+px(tail)+' '+pct(first?left-imageLeft-imageWidth:left,width)})
   s.children=first?[image,column]:[column,image]
   s.style.alignItems='flex-start'
  }else s.children=content
 }
 flow(frame,'100%')
 Object.assign(frame.style,axis(),{maxWidth:px(width),margin:'0 auto',gap:'0',padding:'0'})
 return true
}
