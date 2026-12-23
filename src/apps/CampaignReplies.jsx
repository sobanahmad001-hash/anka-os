import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export async function request(company,action,item=null,page_no=0){
 const {data,error}=await supabase.rpc('sales_campaign_inbox',{company,action,item,page_no})
 if(error)throw error
 return data
}

export default function CampaignReplies({org,manager,onContact,disabled}){
 const [rows,setRows]=useState(null),[action,view]=useState('list'),[page,turn]=useState(0)
 const [error,fail]=useState(''),[revision,refresh]=useState(0),[busy,lock]=useState(false)
 const [item,select]=useState(null),[detail,read]=useState(null)
 useEffect(()=>{
  let live=true
  async function load(){
   try{
    const result=await request(org,action,null,page)
    if(live){setRows(result);fail('')}
   }catch(e){if(live){setRows(null);fail(e.message||'Unable to load replies.')}}
  }
  load()
  const timer=setInterval(()=>{if(!document.hidden&&!item)load()},60000)
  return ()=>{live=false;clearInterval(timer)}
 },[org,action,page,revision,item])
 useEffect(()=>{
  if(!item)return
  let live=true
  request(org,'list',item).then(([row])=>{
   if(live){if(row)read(row);else fail('This reply is no longer available.')}
  }).catch(e=>{if(live)fail(e.message)})
  return ()=>{live=false}
 },[org,item,revision])
 function reset(n=0,mode=action){
  setRows(null);select(null);read(null);turn(n);view(mode);refresh(x=>x+1)
 }
 async function handle(op){
  if(op==='unsubscribe'&&!window.confirm('Suppress '+detail.peer+' across all organization campaigns?'))return
  lock(true);fail('')
  try{await request(org,op,item);reset()}catch(e){fail(e.message||'Refresh replies and try again.')}finally{lock(false)}
 }
 return <details className="account campaignReplies">
  <summary>Campaign replies · {action==='history'?'History':rows?rows.length>20?'20+':rows.length+' open':error?'Unavailable':'Checking…'}</summary>
  <div className="flex flex-wrap gap-2 py-2">
   <button disabled={busy} aria-pressed={action==='list'} onClick={()=>reset(0,'list')}>Open</button>
   <button disabled={busy} aria-pressed={action==='history'} onClick={()=>reset(0,'history')}>Handled</button>
   <button disabled={busy} onClick={()=>reset()}>Refresh replies</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {rows?.length===0&&<p>No {action==='list'?'open':'handled'} campaign replies here.</p>}
  {rows?.slice(0,20).map(r=><article key={r.id} className="border-t border-slate-600 py-3 space-y-2">
   <small>{r.project} · {new Date(r.received_at).toLocaleString()} · {r.automatic?'Automated message':r.campaign?'Possible match · '+r.campaign:'Campaign unconfirmed'}</small>
   <p><strong>{r.peer||'Check original sender'}</strong> · {r.subject||'No subject'}</p>
   {!r.contact&&<p>Manager review · No unique contact. Check the sender before creating or matching a record.</p>}
   <button disabled={busy} onClick={()=>{read(null);select(item===r.id?null:r.id)}}>{item===r.id?'Close message':'Read message'}</button>
   {item===r.id&&detail?.id===item&&<>
    <p className="max-h-72 overflow-auto whitespace-pre-wrap">{detail.body||'Review the original in the campaign mailbox.'}</p>
    <div className="flex flex-wrap gap-2">
     {detail.contact&&<button disabled={busy||disabled} onClick={()=>onContact(detail.contact)}>Open contact</button>}
     {!detail.resolved_at&&<>
      <button disabled={busy} onClick={()=>handle('resolve')}>Mark handled</button>
      {manager&&detail.peer&&<button disabled={busy} onClick={()=>handle('unsubscribe')}>Unsubscribe</button>}
     </>}
    </div>
    {!detail.resolved_at&&<small>Marking handled lifts this reply’s campaign hold. Send opt-out requests to a manager for suppression first.</small>}
    {detail.outcome==='unsubscribe'&&<small>Unsubscribed across campaigns</small>}
   </>}
  </article>)}
  {page>0&&<button disabled={busy} onClick={()=>reset(page-1)}>Previous replies</button>}
  {rows?.length>20&&<button disabled={busy} onClick={()=>reset(page+1)}>More replies</button>}
 </details>
}
