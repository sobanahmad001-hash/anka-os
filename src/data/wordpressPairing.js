import {stagingOrigin,uuid} from '../../supabase/functions/_shared/websiteStagingContracts.js'
const hex=bytes=>[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('')
export async function createWordPressPair(origin,projectId,mode,projectName='') {
 origin=stagingOrigin(origin)
 if(!uuid(projectId)||!['production','staging'].includes(mode))throw Error('Choose an exact project and site mode.')
 const code=hex(crypto.getRandomValues(new Uint8Array(32))),verifier=hex(crypto.getRandomValues(new Uint8Array(32)))
 const challenge=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
 const query=new URLSearchParams({page:'anka-pair',project_id:projectId,project_name:String(projectName).slice(0,200),mode,code,challenge})
 return {origin,projectId,mode,code,verifier,expires:Date.now()+600000,consentUrl:origin+'/wp-admin/tools.php?'+query}
}
export async function finishWordPressPair(client,scope,pending,signal) {
 if(signal?.aborted||pending.expires<=Date.now()||pending.projectId!==scope.projectId||!uuid(scope.organizationId)||!uuid(scope.engagementId))throw Error('Connection expired or project changed. Start again.')
 const {data,error}=await client.functions.invoke(pending.mode==='production'?(scope.managerPair?'sphere-website':'website-publication'):'website-staging',{signal,body:{action:'pair',organization_id:scope.organizationId,project_id:scope.projectId,engagement_id:scope.engagementId,base_url:pending.origin,code:pending.code,verifier:pending.verifier}})
 const result=data?.data
 if(signal?.aborted||error||data?.error||result?.project_id!==scope.projectId||result?.base_url!==pending.origin||!uuid(result?.connection_id)||!uuid(result?.site_id))throw Error('Connection was not confirmed. Check the receiver and approved origin, then start a new connection. If the response was lost, check saved connections first.')
 return result
}
