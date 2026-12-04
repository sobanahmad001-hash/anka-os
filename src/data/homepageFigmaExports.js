import {duplicateUpload,uploadIdentity} from './workCardAssetUpload.js'

export const homepageProject='a4556902-376b-4c5f-b1ca-f1b5a9fadb90'
export const homepageCard='ad8fc168-3938-4490-91cd-bdda60892305'
export const homepageFile='uiZQzLFrbzCC4CLIAWFUKz'
export const homepagePath='/sphere/workspace/items/engagement_work_item/'+homepageCard
export const previewKinds=['above fold','desktop','mobile']
export const previewLabels={'above fold':'Above the fold',desktop:'Full desktop design',mobile:'Full mobile design'}
export const pngFilename=(kind,id)=>'Raahbaan Homepage '+kind+' - '+id+'.png'
const pngHeader=[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]
export function validateFrameExports(result,job){
  if(!result||result.versionId!==job.versionId||!Array.isArray(result.nodes)||result.nodes.length!==2||new Set(result.nodes).size!==2||result.nodes.some(x=>!/^\d+:\d+$/.test(x)||['223:4','92:2','32:2','24:2'].includes(x)))throw Error('The returned frames do not match this Homepage design.')
  if(!Array.isArray(result.dimensions)||result.dimensions.length!==2||result.dimensions.some((f,i)=>f.width!==job.proposal.layout[i?'mobile':'desktop'].width||!Number.isInteger(f.height)||f.height<1||f.height>32768))throw Error('Invalid exported frame bounds.')
  const [desktop,mobile]=result.dimensions
  const widths=[desktop.width,desktop.width,mobile.width]
  const heights=[Math.min(900,desktop.height),desktop.height,mobile.height]
  return [result.above,result.desktop,result.mobile].map((bytes,i)=>{
    if(!(bytes instanceof Uint8Array)||bytes.length<33||bytes.length>15*1024*1024||!pngHeader.every((v,k)=>bytes[k]===v))throw Error('Figma returned an invalid PNG preview.')
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const expectedHeight=heights[i]
    if(view.getUint32(16)!==widths[i]||Math.abs(view.getUint32(20)-expectedHeight)>1)throw Error('Preview dimensions differ from the saved design.')
    return new File([bytes],pngFilename(previewKinds[i],job.versionId),{type:'image/png'})
  })
}
export async function attachHomepageExports(client,project,job,result){
  if(project.id!==homepageProject)throw Error('Incorrect project for Homepage exports.')
  const files=validateFrameExports(result,job)
  const {data,error}=await client.auth.getUser()
  if(error||!data?.user||data.user.id!==project.owner_id)throw Error('Sign in as the project owner to attach these frames.')
  const scope={p_org:project.organization_id,p_project:project.id,p_card_kind:'engagement_work_item',p_card_id:homepageCard}
  async function attach(params){
    const {data,error}=await client.rpc('attach_work_card_asset',{...scope,...params})
    if(error||!data)throw Error(error?.message||'Attachment receipt unavailable.')
    return data
  }
  const ids=[]
  for(const node of result.nodes){
    ids.push(await attach({p_kind:'link',p_url:'https://www.figma.com/design/'+homepageFile+'/?node-id='+node.replace(':','-')}))
  }
  for(const file of files){
    const id=await uploadIdentity(file)
    const {error}=await client.storage.from('work-card-files').upload(project.id+'/'+data.user.id+'/'+id,file,{upsert:false,contentType:'image/png'})
    if(error&&!duplicateUpload(error))throw error
    ids.push(await attach({p_kind:'file',p_upload:id,p_filename:file.name}))
  }
  return ids
}
