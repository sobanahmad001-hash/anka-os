import {useMemo} from 'react'
import {supabase} from '../lib/supabase.js'
import {createWorkChatDraftTransport} from '../data/workChatDraftTransport.js'
import {unavailableWorkChatAdapter} from '../data/workChatPreview.js'
import WorkChatPreview from './WorkChatPreview.jsx'

export default function WorkChatCardAction({detail,organizationId,actorId,signal}){
 const adapter=useMemo(()=>{
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN || (globalThis.location?.hostname==='anka-os.vercel.app'?'https://anka-chatgpt-broker-production-e042e349.up.railway.app':'')
  return origin?createWorkChatDraftTransport({origin,auth:supabase.auth,signal,localFixture:import.meta.env.DEV&&['127.0.0.1','localhost'].includes(globalThis.location?.hostname)}):unavailableWorkChatAdapter
 },[signal])
 const recovery=useMemo(()=>{
  const key=['anka:work-chat-edit:v1',actorId,organizationId,detail.record.project_id,detail.kind,detail.record.id].join(':')
  return {read:()=>JSON.parse(sessionStorage.getItem(key)||'null'),write:value=>sessionStorage.setItem(key,JSON.stringify(value))}
 },[actorId,organizationId,detail.record.project_id,detail.kind,detail.record.id])
 return <WorkChatPreview detail={detail} organizationId={organizationId} adapter={adapter} recovery={recovery} actorId={actorId} signal={signal}/>
}
