import {createContextChatRunnerRepository} from './contextChatRunnerTransport.js'
export function createProjectSharedAi(client){
 const runner=createContextChatRunnerRepository(client)
 return async function execute(scope,request,{signal}={}){
  signal?.throwIfAborted()
  const args={p_org:scope.organizationId,p_project:scope.projectId,p_channel:scope.channel,p_request:request.id}
  const call=async(name,extra={})=>{
   const result=await client.rpc(name,{...args,...extra}).abortSignal(signal)
   if(result.error)throw Error(result.error.message)
   signal?.throwIfAborted();return result.data
  }
  const execution=await call('prepare_project_shared_ai',{p_body:request.body,p_model:request.modelId,p_input:request.input})
  if(execution.organization_id!==scope.organizationId||execution.project_id!==scope.projectId||execution.channel!==scope.channel||execution.request_id!==request.id||execution.model_configuration_id!==request.modelId)throw Error('AI execution scope mismatch')
  await runner.run({message_id:execution.message_id,dispatch_request_id:execution.dispatch_request_id,model_configuration_id:request.modelId,include_canonical_context:false},{organizationId:scope.organizationId,signal})
  const answer=await call('finish_project_shared_ai')
  if(answer.organization_id!==scope.organizationId||answer.project_id!==scope.projectId||answer.channel!==scope.channel||answer.evidence?.request_id!==request.id||answer.evidence?.action!=='ai_reply')throw Error('Unverified shared AI reply')
  return answer
 }
}
export function parseSharedDraftProposal(answer,input){
 if(JSON.stringify(answer.evidence?.input)!==JSON.stringify(input)){
  // JSON object key order is not an identity boundary.
  if(Object.keys(input).length!==Object.keys(answer.evidence?.input||{}).length||Object.keys(input).some(k=>input[k]!==answer.evidence.input[k]))throw Error('Proposal belongs to a different draft snapshot')
 }
 const output=JSON.parse(answer.body.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''))
 if(output&&Object.keys(output).sort().join(',')==='find,replace,summary'){
  if(typeof output.find!=='string'||!output.find||typeof output.replace!=='string'||typeof input.blocks!=='string'||input.blocks.split(output.find).length!==2)throw Error('AI edit must identify exactly one original passage')
  output.blocks=input.blocks.replace(output.find,()=>output.replace);delete output.find;delete output.replace
 }
 if(!output||Object.keys(output).sort().join(',')!=='blocks,summary'||typeof output.blocks!=='string'||!output.blocks.trim()||output.blocks.length>80000||typeof output.summary!=='string'||!output.summary.trim()||output.summary.length>1000)throw Error('AI returned no valid draft proposal; original output is retained in shared chat')
 return output
}
