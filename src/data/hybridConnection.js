export async function changeConnectionProject(client, grant, projects, projectId, canSave) {
  const selected=projects.find(p=>p.id===projectId)
  if(!grant?.client_id||!selected||typeof canSave!=='boolean')throw new Error('Choose an available project and access scope.')
  // One atomic RPC replaces this client's single project; never revoke first.
  const {error}=await client.rpc(grant.revoked_at?'reauthorize_hybrid_oauth_grant':'set_hybrid_oauth_grant',{
    p_client:grant.client_id,p_org:selected.organization_id,p_project:selected.id,p_save:canSave,...(grant.revoked_at?{}:{p_revoke:false}),
  })
  if(error)throw new Error('Could not confirm the change. Reload connection settings to check the saved project before retrying.')
  const {data,error:readError}=await client.rpc('list_hybrid_oauth_connections')
  if(readError)throw new Error('The change was saved, but confirmation could not load. Reload connection settings.')
  const persisted=data?.find(g=>g.client_id===grant.client_id)
  if(!persisted||persisted.revoked_at||persisted.project_id!==selected.id||persisted.organization_id!==selected.organization_id||persisted.can_save!==canSave)
    throw new Error('The saved connection changed. Reload connection settings before trying again.')
  return data
}
