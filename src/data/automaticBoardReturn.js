export const bridgePath='/sphere/workspace/projects/a4556902-376b-4c5f-b1ca-f1b5a9fadb90?tab=project-chat&channel=branding&cardKind=engagement_work_item&cardId=797f0863-82fb-43e9-b01a-6dd9113d054f&figmaHandoff=v4'
export const fileKey = 'uiZQzLFrbzCC4CLIAWFUKz'
export const nodeId = '223:4'
export const frameUrl = 'https://www.figma.com/design/'+fileKey+'/raahbaan-estate-web-design?node-id=223-4'
export const pluginId = '1710402028207869687'
export const queueText = 'Queue editable Figma handoff · The measured threshold v4 · a471f60e-25ed-4c99-be5b-6ead037e092a · '+fileKey+' · 797f0863-82fb-43e9-b01a-6dd9113d054f'
export const receiptText = 'Editable Figma handoff completed · The measured threshold v4 · '+frameUrl
export function latestQueue(messages,project,now=Date.now()) {
  const ownerRows=messages.filter(r=>r.role==='user' && r.author_id===project.owner_id && r.channel==='branding' && r.project_id===project.id && r.organization_id===project.organization_id)
  return ownerRows.filter(r=>r.body===queueText && Date.parse(r.created_at)<=now && now-Date.parse(r.created_at)<15*60000)
    .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0]
}
export async function attachReturnedFrame(client,project,card,reply,request) {
  if (!request || reply.request!==request.id || reply.file!==fileKey || reply.node!==nodeId) throw Error('The returned frame did not match the queued handoff.')
  const {data,error}=await client.rpc('attach_work_card_asset',{p_org:project.organization_id,p_project:project.id,p_card_kind:'engagement_work_item',p_card_id:card,p_kind:'link',p_url:frameUrl})
  if(error)throw error
  if(!data)throw Error('Missing attachment receipt.')
  return data
}
