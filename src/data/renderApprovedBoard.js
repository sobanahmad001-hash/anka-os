async function renderBoard(figma, board) {
  const key = 'ankaBoardV4'
  const source = await figma.getNodeByIdAsync('32:2')
  const identity = await figma.getNodeByIdAsync('24:2')
  if (!source || !identity || !/private atlas/i.test(source.name)) throw Error('Open the linked Private Atlas design file first.')
  const existing = figma.root.getPluginData(key)
  let frame
  if (existing) {
    frame = await figma.getNodeByIdAsync(existing)
    if (!frame || frame.getPluginData(key) !== board.id) throw Error('The saved frame was removed or its provenance changed. Inspect version history.')
  } else {
    await figma.loadFontAsync({family:'Inter',style:'Regular'})
    const page = figma.createPage()
    page.name = board.title+' · Anka v4'
    try {
      frame = figma.createFrame()
      page.appendChild(frame)
      frame.name = page.name
      frame.resize(1200,810)
      const paint = hex => [{type:'SOLID',color:Object.fromEntries(['r','g','b'].map((k,i)=>[k,parseInt(hex.slice(i*2+1,i*2+3),16)/255]))}]
      const [paper,ink,stone] = board.colors
      frame.fills = paint(paper)
      const label = (value,x,y,size,width) => {
        const layer = figma.createText()
        frame.appendChild(layer)
        layer.fontName = {family:'Inter',style:'Regular'}
        layer.fontSize = size
        layer.characters = value
        layer.resize(width,layer.height)
        layer.textAutoResize = 'HEIGHT'
        layer.x=x
        layer.y=y
        layer.fills=paint(ink)
      }
      label(board.title,48,48,52,1100)
      label(board.direction,48,128,20,1100)
      board.panels.forEach((caption,i)=>{
        const x=48+i*374
        const rect=(name,dx,dy,w,h,color)=>{
          const shape=figma.createRectangle()
          frame.appendChild(shape)
          shape.name=name
          shape.resize(w,h)
          shape.x=x+dx
          shape.y=270+dy
          shape.fills=paint(color)
        }
        rect('Material field',0,0,352,256,stone)
        if(i===0) {rect('Threshold',92,30,168,226,ink);rect('Opening',120,58,112,198,paper)}
        if(i===1) for(let j=0;j<8;j++)rect('Screen slat',12+j*43,0,22,256,ink)
        if(i===2) {rect('Wall',56,0,225,256,paper);rect('Shadow',56,180,160,76,ink)}
        label(caption,x,550,21,350)
        rect('Palette swatch',0,424,48,40,board.colors[i])
        label(board.colors[i],x+64,700,18,240)
      })
      frame.setPluginData(key,board.id)
      figma.root.setPluginData(key,frame.id)
    } catch(error) {page.remove();throw error}
  }
  await figma.setCurrentPageAsync(frame.parent)
  figma.currentPage.selection=[frame]
  figma.viewport.scrollAndZoomIntoView([frame])
  return frame.id
}
