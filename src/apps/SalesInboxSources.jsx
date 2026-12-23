import {useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase'
import {request} from './CampaignReplies.jsx'
import {Case} from './Inbound.jsx'
import {Voicemail} from './SalesIncoming.jsx'
import {Transcript} from './SalesCommunications.jsx'

async function pages(get,size,extra=true){
 const items=[]
 for(let i=0;i<=10000;i++){
  const batch=await get(i)
  if(!Array.isArray(batch))throw Error('Invalid response')
  items.push(...batch.slice(0,size))
  if(batch.length<size+Number(extra))return items
 }
 throw Error('History exceeds page limit')
}
export async function rpc(name,args){
 const {data,error}=await supabase.rpc(name,args)
 if(error||!data)throw Error('Access or connection unavailable. Refresh to try again.')
 return data
}
async function readIds(org,actor){
 return pages(async i=>{
  const {data,error}=await supabase.from('sales_inbox_reads').select('event_id')
   .eq('organization_id',org).eq('user_id',actor).order('event_id').range(i*500,i*500+499)
  if(error)throw error
  return data.map(x=>x.event_id)
 },500,false)
}
export function useInbox(org,actor,revision,version){
 const [data,set]=useState(null),[error,fail]=useState('')
 const [local,remember]=useState([]),[warning,warn]=useState('')
 const writing=useRef(new Set())
 useEffect(()=>{
  let live=true,pending=false
  async function load(){
   if(pending)return
   pending=true
   const requests={
    Contacts:pages(page_no=>rpc('sales_conversation_desk',{company:org,target:null,page_no}),300,false),
    Inquiries:rpc('sales_inbound',{org_id:org,cmd:{}}),
    Voicemail:rpc('sales_inbound_desk',{company:org,action:'history'}),
    Campaigns:pages(i=>request(org,'list',null,i),20),
    Handled:pages(i=>request(org,'history',null,i),20),
    LinkedIn:pages(page_no=>rpc('sales_communications',{company:org,channel:'LinkedIn',page_no}),25),
    WhatsApp:pages(page_no=>rpc('sales_communications',{company:org,channel:'WhatsApp',page_no}),25),
    Unread:readIds(org,actor)
   }
   const entries=await Promise.allSettled(Object.values(requests))
   pending=false
   if(!live)return
   const missing=Object.keys(requests).filter((_,i)=>entries[i].status==='rejected')
   const [cards,inbound,voice,open,history,linkedin,whatsapp,ids]=entries.map(x=>x.value)
   fail(missing.length?'Could not refresh '+missing.join(', ')+'.':'')
   set({cards:cards||[],inquiries:inbound?.rows||[],team:inbound?.team||[],manage:!!inbound?.manager,
    calls:voice?.items||[],replies:[...history||[],...open||[]],logs:[...linkedin||[],...whatsapp||[]],ids})
  }
  load()
  const timer=setInterval(()=>{if(!document.hidden)load()},60000)
  return ()=>{live=false;clearInterval(timer)}
 },[org,actor,revision,version])
 async function mark(ids){
  const pending=[...new Set(ids)].filter(id=>!writing.current.has(id))
  if(!pending.length)return
  pending.forEach(id=>writing.current.add(id))
  try{
   const {error}=await supabase.from('sales_inbox_reads').upsert(pending.map(event_id=>({organization_id:org,user_id:actor,event_id})),{ignoreDuplicates:true})
   if(error)throw error
   remember(prev=>[...new Set([...prev,...pending])]);warn('')
  }catch{warn('Could not save read status. Reopen the conversation to retry.')}
  finally{pending.forEach(id=>writing.current.delete(id))}
 }
 return {data,mark,error,warning,read:new Set([...(data?.ids||[]),...local])}
}

export function CallExtras({e,org,run,busy}){
 const v=e.voice
 return <>
  {e.transcript&&<details><summary>Read transcript</summary><Speech org={org} id={e.id}/></details>}
  {v&&<div className="voiceActions">
   {v.voicemail&&<Voicemail org={org} id={v.id}/>}
   {v.task&&<small>Callback task created</small>}
   {v.review&&!v.reviewed&&<button disabled={busy} onClick={()=>run(async()=>{
    await rpc('sales_inbound_desk',{company:org,action:'review',target:v.id})
   })}>Mark reviewed</button>}
   {v.reviewed&&<small>Reviewed</small>}
  </div>}
 </>
}
function Speech({org,id}){
 const [active,set]=useState(false),ref=useRef(null)
 useEffect(()=>{
  const el=ref.current.closest('details')
  const toggle=()=>set(el.open)
  toggle()
  el.addEventListener('toggle',toggle)
  return ()=>el.removeEventListener('toggle',toggle)
 },[])
 return <div ref={ref}>{active&&<Transcript org={org} id={id}/>}</div>
}
export function InquiryEntry({row,team,manager,org,run,busy,onOpen,expanded}){
 const label=id=>id?team.find(t=>t.uid===id)?.label||'Team member':'Unassigned'
 return <fieldset className="ib26" disabled={busy}>
  <Case key={row.version} {...{row,label,manager,team,onOpen,expanded}}
   send={cmd=>run(()=>rpc('sales_inbound',{org_id:org,cmd}))}/>
 </fieldset>
}
export function ReplyEntry({row,org,manager,busy,run,mark}){
 const [detail,read]=useState(null),[loading,wait]=useState(false),[failed,fail]=useState(false)
 async function load(){
  wait(true);fail(false)
  try{
   const [r]=await request(org,'list',row.id)
   if(!r||r.id!==row.id||r.contact!==row.contact)throw Error()
   read(r);mark([r.id])
  }catch{fail(true)}finally{wait(false)}
 }
 const handled=row.resolved_at||detail?.resolved_at
 return <article className="replyEntry">
  <header><b>Campaign reply</b><small>{new Date(row.received_at).toLocaleString()}</small></header>
  <small>{[row.project,row.campaign?'Possible match · '+row.campaign:'Campaign unconfirmed',row.automatic&&'Automated'].filter(Boolean).join(' · ')}</small>
  <p>{row.peer||'Check sender'} · {row.subject||'No subject'}</p>
  {!row.contact&&<small>No unique contact. Review the sender before matching.</small>}
  {!detail?<button disabled={busy||loading} onClick={load}>{loading?'Loading…':failed?'Retry message':'Read message'}</button>:<>
   <p>{detail.body||'Review the original in the campaign mailbox.'}</p>
   {!handled&&<>
    <small>Handling lifts the campaign hold. Suppress opt-outs first.</small>
    <button disabled={busy} onClick={()=>run(()=>request(org,'resolve',row.id))}>Mark handled</button>
    {manager&&detail.peer&&<button disabled={busy} onClick={()=>{
     if(window.confirm('Unsubscribe this sender across all organization campaigns?'))run(()=>request(org,'unsubscribe',row.id))
    }}>Unsubscribe</button>}
   </>}
  </>}
  {handled&&<small>{row.outcome==='unsubscribe'?'Unsubscribed':'Handled'}</small>}
 </article>
}
