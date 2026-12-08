import {brandSections,brandingRequestPrefix} from './brandWorkspace.js'

export const guidelineTask = 'Draft the seven brand foundation fields: '+brandSections.foundation.map(([key])=>key).join(', ')+'. Return only JSON {"fields":{"Vision":{"value":"draft wording","quote":"exact supporting source passage"}}}. Omit unsupported fields. Quote only the owner question or attached document excerpt. Preserve future plans as plans. A proposal does not approve claims or rename the project. Flag a different public name using optional naming_question.'

export function guidelineProposal(request,answer){
  try{
    if(!request?.startsWith(brandingRequestPrefix))return null
    const input=JSON.parse(request.slice(brandingRequestPrefix.length))
    if(input.task!==guidelineTask)return null
    const data=JSON.parse(answer.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))
    const sources=[input.question,input.document?.excerpt].filter(Boolean)
    const fields=Object.fromEntries(brandSections.foundation.flatMap(([key])=>{
      const field=data.fields?.[key]
      if(!field)return []
      if(typeof field.value!=='string'||!field.value.trim()||field.value.length>3200||typeof field.quote!=='string'||!field.quote.trim()||!sources.some(s=>s.includes(field.quote)))throw Error('Source mismatch')
      return [[key,{value:field.value,quote:field.quote}]]
    }))
    if(!Object.keys(fields).length)return null
    return {fields,source:input.document?.name||'Owner message',question:typeof data.naming_question==='string'?data.naming_question:''}
  }catch{return null}
}
