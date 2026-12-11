import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

// The company research service makes the authorization decision. Contact
// ownership alone does not confer permission to send a provider request.
export default function SalesCompanyQuestion({actorId,contact,question,onAnswer}){
 const [company,setCompany]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
 const alive=useRef(true),lock=useRef(false)
 useEffect(()=>{
  let active=true;alive.current=true
  async function check(){
   const links=await supabase.from('sales_relations').select('related_id').eq('record_id',contact.id).eq('relation','company').limit(2)
   if(links.error||links.data?.length!==1)return
   const id=links.data[0].related_id
   const {data,error}=await supabase.functions.invoke('sales-research',{body:{mode:'capability',company:id}})
   if(active&&!error&&data?.available){
    setCompany(id)

   }
  }
  check().catch(()=>{})
  return ()=>{alive.current=false;active=false}
 },[contact.id])
 async function ask(){
  if(lock.current||!company||!question.trim())return
  lock.current=true;setBusy(true);setNotice('')
  const q=question.trim()
  const mode='question'
  try{
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(q))
   const key=['sales:assistant:'+mode,actorId,company,...new Uint8Array(hash)].join(':')
   const id=sessionStorage.getItem(key)||crypto.randomUUID()
   sessionStorage.setItem(key,id)
   const {data,error}=await supabase.functions.invoke('sales-research',{body:{mode,question:q,company,request_id:id}})
   if(error||data?.status!=='complete'||!data.result?.answer)throw Error(data?.error||'The research answer could not be verified. Retry this question to check the original request.')
   if(alive.current){onAnswer(q,data.result.answer);sessionStorage.removeItem(key)}
  }catch(error){if(alive.current)setNotice(error.message)}
  finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 return company?<div><button type="button" disabled={busy||!question.trim()} onClick={()=>ask()}>{busy?'Checking company research…':'Ask AI about this company'}</button>{notice&&<p role="status">{notice}</p>}</div>:null
}
