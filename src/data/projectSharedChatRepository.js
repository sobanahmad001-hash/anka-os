import {supabase} from '../lib/supabase.js'
import {projectChatChannelKey} from './projectChatChannels.js'

export function createProjectSharedChatRepository(client) {
 const match=(row,scope)=>row?.organization_id===scope.organizationId&&row.project_id===scope.projectId&&row.channel===scope.channel
 async function invoke(name,scope,args,signal){
  projectChatChannelKey(scope.organizationId,scope.projectId,scope.channel)
  signal?.throwIfAborted()
  let query=client.rpc(name,{p_org:scope.organizationId,p_project:scope.projectId,p_channel:scope.channel,...args})
  if(signal)query=query.abortSignal(signal)
  const {data,error}=await query
  if(error)throw Object.assign(Error(error.message),{status:error.code==='42501'?403:undefined})
  signal?.throwIfAborted()
  if(!match(data,scope))throw Error('Chat response did not match the selected project channel')
  return data
 }
 return {
  async recoverReply(scope,original,{signal}={}){
   if(!['website','branding'].includes(scope.channel)||original?.role!=='user'||!original.id)throw Error('Choose an original channel message.')
   const reply=await invoke('finish_project_shared_ai',scope,{p_request:original.id},signal)
   if(reply.role!=='assistant'||reply.evidence?.action!=='ai_reply'||reply.evidence.request_id!==original.id)throw Error('The saved reply did not match the original message.')
   return reply
  },
  async status(scope,request,{signal}={}){
   const data=await invoke('answer_project_shared_chat_status',scope,{p_request:request.id},signal)
   if(data.id!==request.id||data.role!=='assistant'||data.evidence?.action!=='project_status'||!Array.isArray(data.evidence.records))throw Error('Unverified project status answer')
   return data
  },
  async read(scope,{signal,cursor}={}){
   const data=await invoke('read_project_shared_chat',scope,{p_before:cursor?.created_at||null,p_before_id:cursor?.id||null},signal)
   if(!Array.isArray(data.messages)||data.messages.some(row=>!match(row,scope)||typeof row.body!=='string'))throw Error('Invalid shared chat messages')
   return data
  },
  async send(scope,request,{signal}={}){
   const data=await invoke('send_project_shared_chat',scope,{p_request:request.id,p_body:request.body},signal)
   if(data.id!==request.id||data.body!==request.body.trim())throw Error('Unverified message receipt; retain the original request')
   return data
  },
 }
}
export const projectSharedChat=createProjectSharedChatRepository(supabase)
