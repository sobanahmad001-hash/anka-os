export function createMarketingActivityRepository(client,scope,signal){
 const args={p_org:scope.organizationId,p_project:scope.projectId,p_engagement:scope.engagementId}
 async function call(name,extra={}){
  signal?.throwIfAborted();let q=client.rpc(name,{...args,...extra});if(signal)q=q.abortSignal(signal)
  const {data,error}=await q;if(error)throw Object.assign(Error(error.message),{code:error.code});signal?.throwIfAborted()
  if(data.organization_id!==scope.organizationId||data.project_id!==scope.projectId)throw Error('Calendar response belongs to another project')
  return data
 }
 async function write(action,request,body){
  signal?.throwIfAborted()
  const {data,error}=await client.functions.invoke('work-items',{body:{action,organizationId:scope.organizationId,projectId:scope.projectId,engagementId:scope.engagementId,requestId:request,...body},signal})
  if(error||data?.error){let detail=data;try{if(!detail&&typeof error?.context?.json==='function')detail=await error.context.json()}catch{/* Retain uncertain network outcome. */}
   throw Object.assign(Error(detail?.error||error?.message||'Calendar save failed'),{code:detail?.code,status:error?.context?.status||(detail?.error?400:undefined)})}
  signal?.throwIfAborted();const r=data?.data
  if(r?.request_id!==request||r?.organization_id!==scope.organizationId||r?.project_id!==scope.projectId)throw Error('Calendar receipt scope changed')
  return r
 }
 return {load:()=>call('marketing_activity_state'),save:(request,rows)=>write('marketing_activity_batch',request,{rows}),campaign:(request,input)=>write('marketing_calendar_campaign',request,{input})}
}
