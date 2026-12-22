import {supabase} from '../lib/supabase'

export async function mailbox(action,fields={}) {
  const {data,error}=await supabase.functions.invoke('sales-mailbox-connect',{body:{action,...fields}})
  if(error){
    const details=await error.context?.json?.().catch(()=>null)
    throw new Error(details?.error||(action==='send'?'Delivery unconfirmed. Check message history before retrying.':'Mailbox service unavailable.'))
  }
  return data
}

async function fingerprint(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}

export async function sendMessage(org,actor,fields){
  const key='sales-mail:'+actor+':'+fields.contact
  const hash=await fingerprint(fields)
  let pending=JSON.parse(sessionStorage.getItem(key)||'null')
  if(!pending||pending.hash!==hash)pending={hash,id:crypto.randomUUID()}
  sessionStorage.setItem(key,JSON.stringify(pending))
  const result=await mailbox('send',{org,...fields,request:pending.id})
  if(['accepted','rejected'].includes(result.state))sessionStorage.removeItem(key)
  return result
}
