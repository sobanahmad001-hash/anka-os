const origin='https://anka-os.vercel.app'
const version='a471f60e-25ed-4c99-be5b-6ead037e092a'
const file='uiZQzLFrbzCC4CLIAWFUKz'
const card='797f0863-82fb-43e9-b01a-6dd9113d054f'
const url=origin+'/sphere/workspace/projects/a4556902-376b-4c5f-b1ca-f1b5a9fadb90?tab=project-chat&channel=branding&cardKind=engagement_work_item&cardId='+card+'&figmaHandoff=v4'
function openAnka(destination){
  figma.showUI('<script>location.replace('+JSON.stringify(destination)+')</script>',{width:680,height:540})
}
openAnka(url)
let fulfilled, resolving=false
figma.ui.onmessage=async (message,props)=>{
  if(props.origin!==origin || !message || typeof message.request!=='string')return
  if(message.action==='finished' && message.request===fulfilled){
    figma.closePlugin('Editable frame attached to the Mood board.')
    return
  }
  if(message.action!=='resolve'||message.file!==file||message.version!==version||!/^[-0-9a-f]{36}$/.test(message.proof))return
  if(fulfilled===message.request || resolving)return
  resolving=true
  try{
    const id=figma.root.getPluginData('ankaBoardV4')
    if(id!=='223:4')throw Error('Open the original Raahbaan file with the installed v4 plugin.')
    const frame=await figma.getNodeByIdAsync(id)
    if(!frame || frame.type!=='FRAME' || frame.getPluginData('ankaBoardV4')!==version)throw Error('Approved v4 frame unavailable. Check version history.')
    await figma.setCurrentPageAsync(frame.parent)
    figma.currentPage.selection=[frame]
    figma.viewport.scrollAndZoomIntoView([frame])
    fulfilled=message.request
    const fragment='#request='+encodeURIComponent(message.request)+'&node='+encodeURIComponent(frame.id)+'&proof='+encodeURIComponent(message.proof)
    figma.ui.close()
    openAnka(url+fragment)
  }catch(error){figma.closePlugin(error.message)}finally{resolving=false}
}
