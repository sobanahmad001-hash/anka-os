import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

// The company research service makes the authorization decision. Contact
// ownership alone does not confer permission to send a provider request.
export default function SalesCompanyQuestion({actorId,contact,question,onAnswer,industry,onResearch}){
 const [website,setWebsite]=useState('')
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
    const result=await supabase.from('sales_records').select('details').eq('id',id).single()
    const site=result.data?.details?.website
    if(active&&typeof site==='string'&&/^https:\/\//i.test(site))setWebsite(site)
   }
  }
  check().catch(()=>{})
  return ()=>{alive.current=false;active=false}
 },[contact.id])
 async function ask(research=false){
  if(lock.current||!company||(!research&&!question.trim()))return
  lock.current=true;setBusy(true);setNotice('')
  const q=research?'Prepare a '+industry+' pre-call audit. Find a strength, two direct observations, a discovery question and a listening cue. '+(industry==='HVAC'?'Consider service coverage, after-hours intake, booking and dispatch.':'Consider local proof, buyer and seller journeys and lead capture.'):question.trim()
  const mode=research?'research':'question'
  try{
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(research?JSON.stringify([website,q]):q))
   const key=['sales:assistant:'+mode,actorId,company,...new Uint8Array(hash)].join(':')
   const id=sessionStorage.getItem(key)||crypto.randomUUID()
   sessionStorage.setItem(key,id)
   const {data,error}=await supabase.functions.invoke('sales-research',{body:{mode,question:q,company,request_id:id,...(research?{playbook:industry,confirmed_site:website}:{})}})
   if(error||data?.status!=='complete'||(research?!data.result?.evidence?.length:!data.result?.answer))throw Error(data?.error||(research&&data?.status==='complete'?'No supported website excerpts. Check the site and add notes.':'')||'The research answer could not be verified. Retry this question to check the original request.')
   if(alive.current){if(research)onResearch(data.result);else onAnswer(q,data.result.answer);sessionStorage.removeItem(key)}
  }catch(error){if(alive.current)setNotice(error.message)}
  finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 return company?<div>{industry&&website&&<button disabled={busy} style={{overflowWrap:"anywhere"}} onClick={()=>ask(true)}>Confirm and research {website}</button>}<button type="button" disabled={busy||!question.trim()} onClick={()=>ask()}>{busy?'Checking company research…':'Ask AI about this company'}</button>{notice&&<p role="status">{notice}</p>}</div>:null
}
