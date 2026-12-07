import {supabase} from '../lib/supabase.js'

export async function websiteMediaLibrary(project,page,row,action,values,signal) {
  const {data,error}=await supabase.auth.getSession()
  if(error||!data?.session?.access_token) throw Error('Sign in to browse the Website media library.')
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN||(location.hostname==='anka-os.vercel.app'?'https://anka-chatgpt-broker-production-e042e349.up.railway.app':'')
  if(!origin) throw Error('The WordPress connection is unavailable.')
  const design=row.evidence.design
  const response=await fetch(new URL('/website-chat/media-library',origin),{method:'POST',credentials:'omit',redirect:'error',signal,
    headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({scope:{organization_id:project.organization_id,project_id:project.id,card_kind:'engagement_work_item',card_id:design.scope.work_item_id},
      page_id:page.id,reply_id:row.id,checksum:design.payload_checksum,action,...values})})
  if(!response.ok) throw Error('The WordPress library could not verify this image or the current page access.')
  return action==='preview'?response.blob():response.json()
}
