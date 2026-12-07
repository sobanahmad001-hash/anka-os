import {useMemo,useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function WebsiteDesignExecution({project,page,row,approval,actorId}) {
 const key=['anka:website-design-draft:v1',actorId,project.id,page.id,row.id,approval.id].join(':')
 const initial=useMemo(()=>{try{return JSON.parse(sessionStorage.getItem(key)||'null')}catch{return null}},[key])
 const [prepared,setPrepared]=useState(initial?.prepared),[command,setCommand]=useState(initial?.command),[receipt,setReceipt]=useState(initial?.receipt)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function call(action,extra={}) {
  const {data,error}=await supabase.auth.getSession()
  if(error||!data?.session?.access_token)throw Error('Sign in before executing the approved draft')
  const origin=import.meta.env.VITE_WORK_CHAT_API_ORIGIN||(location.hostname==='anka-os.vercel.app'?'https://anka-chatgpt-broker-production-e042e349.up.railway.app':'')
  if(!origin)throw Error('Website draft execution is not configured')
  const response=await fetch(new URL('/website-chat/design-draft',origin),{method:'POST',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,scope:{organization_id:project.organization_id,project_id:project.id,card_kind:'engagement_work_item',card_id:row.evidence.design.scope.work_item_id},page_id:page.id,reply_id:row.id,approval_id:approval.id,...extra})})
  if(!response.ok)throw Error('Draft action unavailable. Check approval and target access; retain the original request for retry.')
  return response.json()
 }
 function persist(p,c,r){sessionStorage.setItem(key,JSON.stringify({prepared:p,command:c,receipt:r}))}
 async function run(fn){if(busy)return;setBusy(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 async function save(){
    const p=prepared||await call('prepare')
    setPrepared(p)
    const c=command||{request_id:crypto.randomUUID(),expected_version:p.draft.version}
    persist(p,c,receipt);setCommand(c)
    const r=await call('save',c)
    if(r.published!==false||r.wordpress?.status!=='draft'||r.wordpress.post_id!==p.draft.post_id||(!p.pending_media?.length&&r.wordpress.blocks!==p.blocks)||r.render_contract?.payload_checksum!==approval.payload_checksum)throw Error('Draft receipt mismatch. Retain the original request.')
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(r.wordpress.blocks))
    const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
    if(hash!==r.render_contract?.blocks_sha256)throw Error('The saved WordPress blocks differ from the reviewed source. Retain the original request.')
    setReceipt(r);persist(p,c,r);setMessage('Approved design saved as an editable draft. Public homepage unchanged.')
 }
 return <div className="space-y-2">
  {!receipt&&<button className="workspace-button" disabled={busy} onClick={()=>run(save)}>{busy?'Saving…':command?'Retry identical approved save':'Save approved design as draft'}</button>}
  {receipt&&<>
   <p>Draft {receipt.wordpress.post_id} · Revision {receipt.wordpress.revision_id}</p>
   <button className="workspace-button" disabled={busy} onClick={()=>run(async()=>{
    const current=await call('read');if(current.version!==receipt.wordpress.version||current.blocks!==receipt.wordpress.blocks||current.post_id!==receipt.wordpress.post_id)throw Error('Draft changed after the saved receipt. Review the current version.')
    setMessage('Reopened the exact saved WordPress draft version.')
   })}>Reopen saved design draft</button>
  </>}
  {prepared&&<details><summary>Draft details</summary>
   {receipt&&<><p>Work receipt {receipt.work.version_id}</p><button className="workspace-button" disabled={busy} onClick={()=>run(save)}>Retry identical approved save</button></>}
   <details><summary>Exact editable blocks</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{prepared.blocks}</pre></details>
  </details>}
  {message&&<p role="status">{message}</p>}
 </div>
}
