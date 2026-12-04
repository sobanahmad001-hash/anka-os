// This function is bundled into Figma Desktop. Text is measured by Figma after loading the saved design's fonts.
async function renderHomepageFrames(figma, job) {
  const {versionId,proposal} = job
  const {tokens,content,layout,site,media} = proposal
  if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(versionId))throw Error('A saved Homepage version is required.')
  const board=await figma.getNodeByIdAsync('223:4')
  if(figma.root.getPluginData('ankaBoardV4')!=='223:4'||!board||board.getPluginData('ankaBoardV4')!=='a471f60e-25ed-4c99-be5b-6ead037e092a')throw Error('Open the Raahbaan file with the approved v4 board.')
  const key='ankaHomepage'+versionId.replace(/-/g,'')
  const palette=tokens.palette,unit=tokens.spacing_unit
  const paint=color=>{
    const hex=palette[color]||color
    if(!/^#[\da-f]{6}$/i.test(hex))throw Error('Unsupported saved design color: '+color)
    return [{type:'SOLID',color:{r:parseInt(hex.slice(1,3),16)/255,g:parseInt(hex.slice(3,5),16)/255,b:parseInt(hex.slice(5,7),16)/255}}]
  }
  const available=(await figma.listAvailableFontsAsync()).map(f=>f.fontName)
  const substitutions=[]
  async function font(family,weight){
    const style=({400:'Regular',500:'Medium',600:'SemiBold',700:'Bold'})[weight]||String(weight)
    const normalized=s=>s.replace(/\s/g,'').toLowerCase()
    const same=available.filter(f=>normalized(f.family)===normalized(family))
    const chosen=same.find(f=>normalized(f.style)===normalized(style))||same.find(f=>f.style==='Regular')||available.find(f=>f.family==='Inter'&&f.style==='Regular')
    if(!chosen)throw Error('Required design fonts unavailable.')
    if(normalized(chosen.family)!==normalized(family)||normalized(chosen.style)!==normalized(style))substitutions.push(family+' '+style+' → '+chosen.family+' '+chosen.style)
    await figma.loadFontAsync(chosen)
    return chosen
  }
  const head=await font(tokens.typography.heading_family,tokens.typography.heading_weight)
  const body=await font(tokens.typography.body_family,tokens.typography.body_weight)
  function block(parent,name,x,y,w,h,fill){
    const n=figma.createFrame();parent.appendChild(n);n.name=name;n.x=x;n.y=y;n.resize(w,Math.max(h,1));n.fills=fill?paint(fill):[];n.clipsContent=false
    return n
  }
  function rect(parent,name,x,y,w,h,fill){
    const n=figma.createRectangle();parent.appendChild(n);n.name=name;n.x=x;n.y=y;n.resize(Math.max(1,w),Math.max(1,h));n.fills=paint(fill);return n
  }
  function label(p,name,value,x,y,w,size,face,fill,align='left',href){
    const n=figma.createText();p.appendChild(n);n.name=name;n.fontName=face;n.fontSize=size;n.characters=value
    n.lineHeight={unit:'PERCENT',value:face===head?114:145}
    if(w){n.resize(Math.max(1,w),Math.max(1,n.height));n.textAutoResize='HEIGHT'}
    n.textAlignHorizontal=String(align).toLowerCase()==='center'?'CENTER':'LEFT'
    n.fills=paint(fill);n.x=x;n.y=y
    if(href)n.hyperlink={type:'URL',value:href.startsWith('https://')?href:'https://rahbaanproperties.com/'+href.replace(/^\//,'')}
    return n
  }
  function threshold(p,asset,x,y,w,h){
    const g=block(p,asset.description,x,y,w,h,asset.background)
    g.clipsContent=true
    const stroke=Math.max(1,asset.stroke_width)
    const left=w*.20,top=h*.13,opening=w*.48,bottom=h*.93
    // Editable elevation and reveal lines implement the bounded threshold_vector medium.
    for(let i=0;i<4;i++){
      const step=Math.min(w,h)*.026*i
      rect(g,'Left reveal',left+step,top+step,stroke,bottom-top-step,asset.foreground)
      rect(g,'Lintel',left+step,top+step,opening-step*2,stroke,asset.foreground)
      rect(g,'Right reveal',left+opening-step,top+step,stroke,bottom-top-step,asset.foreground)
    }
    for(let i=0;i<7;i++)rect(g,'Entry screen',left+opening+w*.04+i*w*.028,h*.31,stroke*1.25,h*.62,asset.foreground)
    rect(g,'Ground line',w*.08,bottom,w*.84,stroke,asset.foreground)
  }
  function actions(p,values,x,y,w,s,align,dark){
    let cx=x,cy=y,rowHeight=0
    for(const [i,action] of values.filter(Boolean).entries()){
      const sample=label(p,'Action label',action.label,0,0,null,s,body,i?(dark?palette.background:palette.ink):(dark?palette.ink:palette.background))
      const pad=unit*2,buttonW=Math.min(w,Math.ceil(sample.width+pad*2))
      sample.resize(Math.max(1,buttonW-pad*2),sample.height);sample.textAutoResize='HEIGHT'
      if(cx>x && cx+buttonW>x+w){cx=x;cy+=rowHeight+unit;rowHeight=0}
      const h=Math.ceil(sample.height+unit*2)
      const btn=block(p,action.label,cx,cy,buttonW,h,i?undefined:(dark?palette.background:palette.accent))
      btn.cornerRadius=tokens.radius
      if(i){btn.strokes=paint(palette.border);btn.strokeWeight=1}
      btn.appendChild(sample);sample.x=pad;sample.y=unit
      sample.hyperlink={type:'URL',value:action.path.startsWith('https://')?action.path:'https://rahbaanproperties.com/'+action.path.replace(/^\//,'')}
      if(align==='center'&&values.filter(Boolean).length===1)btn.x=x+(w-buttonW)/2
      cx+=buttonW+unit;rowHeight=Math.max(rowHeight,h)
    }
    return cy+rowHeight
  }
  function render(page,mode){
    const mobile=mode==='mobile',viewport=layout[mode],width=viewport.width
    const inner=Math.min(width-viewport.gutter*2,viewport.max_content_width||width),left=(width-inner)/2
    const frame=block(page,(mobile?'Mobile':'Desktop')+' · '+content.title,mobile?layout.desktop.width+160:0,0,width,1,palette.background)
    const nav=block(frame,'Navigation',0,0,width,1,palette.background)
    const brand=label(nav,'Site title',site.title,left,unit*2,mobile?inner:inner*.34,mobile?20:24,head,palette.ink)
    let nx=mobile?left:left+inner*.38,ny=mobile?brand.y+brand.height+unit:unit*2,nh=0
    for(const link of site.navigation){
      const n=label(nav,link.label,link.label,0,0,null,mobile?12:14,body,palette.ink,'left',link.path)
      if(n.width>inner){n.resize(inner,n.height);n.textAutoResize='HEIGHT'}
      if(nx+n.width>width-left){nx=mobile?left:left+inner*.38;ny+=nh+unit;nh=0}
      n.x=nx;n.y=ny;nx+=n.width+unit*2;nh=Math.max(nh,n.height)
    }
    let y=Math.ceil(Math.max(ny+nh,brand.y+brand.height)+unit*2)
    nav.resize(width,y);rect(nav,'Navigation divider',left,y-1,inner,1,palette.border)
    for(const plan of layout.sections){
      const copy=content.sections.find(s=>s.key===plan.source_key),v=plan[mode],align=v.alignment
      if(!copy)throw Error('Section has no bound content.')
      const sec=block(frame,copy.heading,0,y,width,1,plan.surface)
      const art=media.find(m=>m.key===plan.media_key)
      const dark=plan.surface==='ink',ink=dark?palette.background:palette.ink,muted=dark?palette.surface:palette.muted
      const gap=unit*3,start=v.padding_top
      const beside=art&&!mobile&&v.columns>1
      const copyW=beside?(inner-gap)*.52:inner
      let cy=start
      if(copy.eyebrow){cy+=label(sec,'Eyebrow',copy.eyebrow,left,cy,copyW,Math.max(12,v.body_size*.78),body,muted,align).height+unit*2}
      cy+=label(sec,'Heading',copy.heading,left,cy,copyW,v.heading_size,head,ink,align).height+unit*2
      const paragraphW=Math.min(copyW,mobile?copyW:Math.max(650,copyW*.76)),paragraphX=align==='center'?left+(copyW-paragraphW)/2:left
      for(const para of copy.paragraphs){cy+=label(sec,'Paragraph',para,paragraphX,cy,paragraphW,v.body_size,body,ink,align).height+unit*1.5}
      if(copy.items.length){
        const cols=Math.max(1,Math.min(v.columns,copy.items.length)),cardW=(copyW-(cols-1)*gap)/cols
        for(let i=0;i<copy.items.length;i+=cols){
          let rowH=0
          for(let j=0;j<Math.min(cols,copy.items.length-i);j++){
            const item=copy.items[i+j],card=block(sec,item.title,left+j*(cardW+gap),cy,cardW,1)
            rect(card,'Divider',0,0,cardW,1,palette.border)
            const title=label(card,'Item title',item.title,0,unit*2,cardW,Math.max(v.body_size*1.2,18),head,ink)
            const desc=label(card,'Item text',item.body,0,title.y+title.height+unit,cardW,v.body_size,body,ink)
            card.resize(cardW,Math.ceil(desc.y+desc.height));rowH=Math.max(rowH,card.height)
          }
          cy+=rowH+gap
        }
      }
      if(copy.action||copy.secondary_action)cy=actions(sec,[copy.action,copy.secondary_action],left,cy+unit,copyW,v.body_size,align,dark)
      if(art){
        const w=beside?inner-copyW-gap:inner,h=Math.round(beside?Math.max(w*.8,cy-start):w*.62)
        threshold(sec,art,beside?left+copyW+gap:left,beside?start:cy+gap,w,h)
        cy=beside?Math.max(cy,start+h):cy+gap+h
      }
      const height=Math.ceil(cy+v.padding_bottom)
      sec.resize(width,height);y+=height
    }
    const footer=block(frame,'Footer',0,y,width,1,palette.ink)
    const foot=label(footer,'Footer text',site.footer,left,unit*3,inner,16,body,palette.background)
    footer.resize(width,Math.ceil(foot.height+unit*6))
    frame.resize(width,y+footer.height);frame.clipsContent=true;frame.setPluginData(key,versionId)
    return frame
  }
  const saved=figma.root.getPluginData(key)
  let page,frames=[]
  if(saved){
    for(const id of JSON.parse(saved)){
      const node=await figma.getNodeByIdAsync(id)
      if(!node||node.type!=='FRAME'||node.getPluginData(key)!==versionId)throw Error('Previously saved Homepage frame unavailable.')
      frames.push(node)
    }
    if(frames.length!==2||frames[0].parent.id!==frames[1].parent.id)throw Error('Incomplete Homepage frame pair.')
    page=frames[0].parent
  }else{
    page=figma.createPage();page.name='Homepage design · '+versionId.slice(0,8)
    try{
      frames=['desktop','mobile'].map(mode=>render(page,mode))
      figma.root.setPluginData(key,JSON.stringify(frames.map(f=>f.id)))
    }catch(e){page.remove();throw e}
  }
  await figma.setCurrentPageAsync(page);figma.currentPage.selection=frames;figma.viewport.scrollAndZoomIntoView(frames)
  const exportPng=(n,width)=>n.exportAsync({format:'PNG',constraint:{type:'WIDTH',value:width}})
  const [desktop,mobile]=frames,foldHeight=Math.min(900,desktop.height),slice=figma.createSlice()
  let above
  try{
    page.appendChild(slice);slice.resize(desktop.width,foldHeight);slice.x=desktop.x;slice.y=desktop.y
    above=await exportPng(slice,desktop.width)
  }finally{slice.remove()}
  return {versionId,nodes:frames.map(f=>f.id),dimensions:frames.map(f=>({width:f.width,height:f.height})),foldHeight,substitutions,
    above,desktop:await exportPng(desktop,desktop.width),mobile:await exportPng(mobile,mobile.width)}
}
