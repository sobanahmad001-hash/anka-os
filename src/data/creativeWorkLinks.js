export function creativeSourceKey(source){
 if(source?.kind==='composition'&&source.id)return `composition:${source.id}`
 if(source?.kind==='original'&&source.job_id&&source.output_id&&/^[a-f0-9]{64}$/.test(source.checksum))return `original:${source.job_id}:${source.output_id}`
 throw Error('Choose an exact retained creative version')
}
export function creativeAssetsHref(projectId,source,serviceId=null){
 const params=new URLSearchParams({tab:'project-chat',channel:'branding',designBranch:'marketing',creativeSource:creativeSourceKey(source)})
 if(serviceId)params.set('creativeService',serviceId)
 return `/sphere/workspace/projects/${encodeURIComponent(projectId)}?${params}`
}
export function createCreativeWorkRepository(client){
 async function read(query,signal){signal?.throwIfAborted();if(signal&&query.abortSignal)query=query.abortSignal(signal);const {data,error}=await query;signal?.throwIfAborted();if(error)throw error;return data}
 return {
  async targets(scope,signal){
   const [tasks,items]=await Promise.all([
    read(client.from('tasks').select('id,title,due_date,organization_id,project_id,department_id').eq('organization_id',scope.organizationId).eq('project_id',scope.projectId).eq('department_id','marketing').is('archived_at',null).order('title'),signal),
    read(client.from('work_items').select('id,title,due_date,organization_id,project_id,engagement_id,department_id').eq('organization_id',scope.organizationId).eq('project_id',scope.projectId).eq('engagement_id',scope.engagementId).eq('department_id','marketing').is('deleted_at',null).order('title'),signal)])
   const result=[...tasks.map(t=>({...t,recordKind:'project_task'})),...items.map(t=>({...t,recordKind:'engagement_work_item'}))]
   if(result.some(t=>t.organization_id!==scope.organizationId||t.project_id!==scope.projectId||t.department_id!=='marketing'||t.recordKind==='engagement_work_item'&&t.engagement_id!==scope.engagementId))throw Error('Post scope changed')
   return result
  },
  async links(scope,signal){const rows=await read(client.rpc('list_marketing_creative_work_links',{p_org:scope.organizationId,p_project:scope.projectId}),signal);if(!Array.isArray(rows)||rows.some(r=>r.organization_id!==scope.organizationId||r.project_id!==scope.projectId))throw Error('Creative link scope changed');return rows},
  async link(scope,input,signal){
   const key=creativeSourceKey(input.source)
   const row=await read(client.rpc('link_marketing_creative_to_work',{p_org:scope.organizationId,p_project:scope.projectId,p_request:input.requestId,p_target_kind:input.targetKind,p_target_id:input.targetId,p_source:input.source}),signal)
   if(!row||row.organization_id!==scope.organizationId||row.project_id!==scope.projectId||row.engagement_id!==scope.engagementId||row.target_kind!==input.targetKind||row.target_id!==input.targetId||row.source_key!==key||!row.source||Object.keys(row.source).length!==Object.keys(input.source).length||Object.keys(input.source).some(k=>row.source[k]!==input.source[k]))throw Error('Creative link receipt changed')
   return row
  }
 }
}
