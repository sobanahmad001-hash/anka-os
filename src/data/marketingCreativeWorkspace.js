export function creativeScopeKey(scope){
 const keys=['organizationId','projectId','engagementId','serviceId','actorId']
 if(keys.some(key=>!scope[key]))throw Error('Choose an authorized project Design service')
 return JSON.stringify(keys.map(key=>scope[key]))
}
export function creativePromptContent(prompt,mode,title){
 if(!['image','video'].includes(mode)||typeof prompt!=='string'||!prompt.trim()||prompt.length>8000)throw Error('Describe the creative in up to 8,000 characters')
 return {title:title.slice(0,180),output_type:'image',purpose:prompt.trim().slice(0,4000),instructions:prompt.trim(),
  audience:'Use only the audience stated in the supplied instructions; otherwise make no audience claims.',
  objective:'Produce the visual described in the supplied instructions for review.',placement_destination:'Project creative review',
  requested_outputs:[mode==='image'?'One still image':'One video clip'],exclusions_constraints:'',rights_notes:''}
}
export function createCreativeConversationRepository(client){
 async function invoke(name,args,signal){signal?.throwIfAborted();let query=client.rpc(name,args);if(signal)query=query.abortSignal(signal);const {data,error}=await query;signal?.throwIfAborted();if(error)throw error;return data}
 return {
  async list(scope,mode,signal){creativeScopeKey(scope);const rows=await invoke('list_marketing_creative_conversations',{p_org:scope.organizationId,p_project:scope.projectId,p_service:scope.serviceId,p_mode:mode},signal)
   if(!Array.isArray(rows)||rows.some(row=>row.organization_id!==scope.organizationId||row.project_id!==scope.projectId||row.engagement_id!==scope.engagementId||row.service_id!==scope.serviceId||row.mode!==mode))throw Error('Creative conversation scope changed')
   return rows
  },
  async create(scope,input,signal){creativeScopeKey(scope);const row=await invoke('create_marketing_creative_conversation',{p_org:scope.organizationId,p_project:scope.projectId,p_engagement:scope.engagementId,p_service:scope.serviceId,p_campaign:input.campaignId||null,p_request:input.id,p_mode:input.mode,p_title:input.title,p_source:input.source||null},signal)
   if(!row||row.id!==input.id||row.organization_id!==scope.organizationId||row.project_id!==scope.projectId||row.engagement_id!==scope.engagementId||row.service_id!==scope.serviceId||row.actor_id!==scope.actorId||row.mode!==input.mode||!row.brief_id)throw Error('Saved creative conversation scope changed')
   return row
  }
 }
}
