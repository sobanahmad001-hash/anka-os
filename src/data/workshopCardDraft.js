// A reply is immutable. Use its ID for replay so recovering a send cannot
// produce another document or silently move that reply to another card.
export async function saveWorkshopReply(client,scope,target,answer){
  if(!target)return
  const [kind,id,...extra]=target.key.split(':')
  if(!['page','project_task','engagement_work_item'].includes(kind)||!id||extra.length||
     target.project!==scope.projectId||target.org!==scope.organizationId||
     answer?.organization_id!==target.org||answer.project_id!==target.project||
     answer.role!=='assistant'||answer.evidence?.action!=='ai_reply'||!answer.id||!answer.body?.trim())
    throw Error('Unable to verify this reply and its Work destination.')
  const params={p_org:target.org,p_project:target.project,p_card_kind:kind,p_card_id:id,
    p_request:answer.id,p_title:target.title.slice(0,140),p_body:answer.body,p_previous:null}
  const {data,error}=await client.rpc('save_hybrid_work_draft',params)
  if(error)throw error
  if(data?.project_id!==target.project||data.organization_id!==target.org||data.card_kind!==kind||
    data.card_id!==id||data.version_id!==answer.id||data.state!=='draft')throw Error('Save receipt did not match this card.')
  const reopened=await client.rpc('work_content_version',{p_org:target.org,p_project:target.project,p_id:answer.id})
  if(reopened.error||reopened.data?.id!==answer.id||reopened.data.body?.trim()!==answer.body.trim())
    throw Error('The draft could not be verified. Reopen the card before retrying.')
  return data
}
