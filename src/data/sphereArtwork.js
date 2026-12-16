export function fitText(text,box,measure) {
  const words=text.trim().split(/\s+/)
  if(!text.trim())throw Error('Add your headline.')
  for(let size=Math.min(240,Math.floor(box.height/1.18));size>=16;size--){
    const lines=[]
    let line=''
    for(const word of words){
      const next=line?line+' '+word:word
      if(line&&measure(next,size)>box.width){lines.push(line);line=word}
      else line=next
    }
    lines.push(line)
    if(lines.length*size*1.18<=box.height&&lines.every(value=>measure(value,size)<=box.width))return {lines,size}
  }
  throw Error('Shorten this headline to fit the approved area.')
}

export function approvedBox(layout,width,height){
  const area={x:width*layout.x/100,y:height*layout.y/100,width:width*layout.width/100,height:height*layout.height/100}
  if(!Object.values(area).every(Number.isFinite)||area.x<0||area.y<0||area.width<=0||area.height<=0||
    area.x+area.width>width+.001||area.y+area.height>height+.001)throw Error('Keep the text area inside the image.')
  return area
}

export async function checkTypeface(ctx,font,headline,fonts){
  const face='700 32px "' + font + '"'
  const loaded=await fonts.load(face,headline)
  await fonts.ready
  if(loaded.length&&fonts.check(face,headline))return
  // FontFaceSet.check alone may return true for a family the browser can't find.
  const probe='Anka 0123456789 WMiijj'
  for(const fallback of ['monospace','serif','sans-serif']){
    ctx.font='700 32px '+fallback
    const width=ctx.measureText(probe).width
    ctx.font=face+','+fallback
    if(ctx.measureText(probe).width!==width)return
  }
  throw Error('Install or load '+font+' before rendering the approved template.')
}

export async function composeArtwork(canvas,png,layout,headline,photo){
  const image=await createImageBitmap(png)
  try {
    const {width,height}=image
    if(width<128||height<128||width>4096||height>4096||width*height>12000000)throw Error('Use a PNG between 128 and 4096 pixels per side and up to 12 megapixels.')
    const box=approvedBox(layout,width,height)
    const font=size=>'700 '+size+'px "' + layout.font + '"'
    canvas.width=width
    canvas.height=height
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error('Canvas unavailable. Reopen the Workshop in a supported browser.')
    await checkTypeface(ctx,layout.font,headline,document.fonts)
    if(photo){
      const bg=await createImageBitmap(photo)
      try{
        const scale=Math.max(width/bg.width,height/bg.height)
        ctx.drawImage(bg,(width-bg.width*scale)/2,(height-bg.height*scale)/2,bg.width*scale,bg.height*scale)
      }finally{bg.close()}
    }
    ctx.drawImage(image,0,0)
    const {lines,size}=fitText(headline,box,(value,px)=>{ctx.font=font(px);return ctx.measureText(value).width})
    ctx.font=font(size)
    ctx.textBaseline='middle'
    ctx.textAlign=layout.align
    ctx.fillStyle=layout.color
    const x=box.x+box.width*({left:0,center:0.5,right:1}[layout.align])
    lines.forEach((line,i)=>ctx.fillText(line,x,box.y+box.height/2+(i-(lines.length-1)/2)*size*1.18))
  }finally{image.close()}
}
