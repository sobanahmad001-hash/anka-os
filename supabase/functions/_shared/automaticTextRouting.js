import {preferredApprovedModel,isNewTextModelAllowed,OPENAI_PREMIUM_MODEL} from './openaiModelPolicy.js'
// Input connections have already passed organization, department and verified-status checks.
// Configuration choice is deterministic; unavailable credentials never cause provider fallback.
export function automaticTextConnection(connections,workload='routine'){
 const eligible=(connections||[]).filter(c=>typeof c.id==='string'&&typeof c.public_config?.model_id==='string'&&c.public_config.model_id&&isNewTextModelAllowed('openai',c.public_config.model_id)&&c.public_config.model_id!==OPENAI_PREMIUM_MODEL).sort((a,b)=>a.id.localeCompare(b.id))
 const selected=preferredApprovedModel(eligible.map(c=>({...c,model_id:c.public_config.model_id})),workload)
 return eligible.find(c=>c.id===selected?.id)
}
