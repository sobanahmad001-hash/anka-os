import {useMemo} from 'react'
import {supabase} from '../lib/supabase.js'
import {createWorkChatDraftTransport} from '../data/workChatDraftTransport.js'
import {unavailableWorkChatAdapter} from '../data/workChatPreview.js'
import WorkChatPreview from './WorkChatPreview.jsx'

export default function WorkChatCardAction({detail,organizationId,signal}){
 const adapter=useMemo(()=>{
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN
  return origin?createWorkChatDraftTransport({origin,auth:supabase.auth,signal}):unavailableWorkChatAdapter
 },[signal])
 return <WorkChatPreview detail={detail} organizationId={organizationId} adapter={adapter}/>
}
