import {useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {proposeChildPages} from '../data/pageDesignStudio.js'
import {useAuth} from '../context/AuthContext.jsx'
export default function WebsiteChildPages({project,pages,onSaved}){
 const {user}=useAuth(),recoveryKey=['anka:child-pages:v1',user?.id,project.organization_id,project.id].join(':')
 const [parent,setParent]=useState(''),[text,setText]=useState(''),[proposal,setProposal]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(recoveryKey)||'null')}catch{return null}}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState(null)
 async function review(){setBusy(true);setError('');try{
  const plan=proposeChildPages(text,pages,parent)
  const result=await supabase.rpc('prepare_website_child_pages',{p_org:project.organization_id,p_project:project.id,p_parent:plan.parent.id,p_request:crypto.randomUUID(),p_children:plan.children.map(({title,slug})=>({title,slug}))})
  if(result.error)throw result.error
  const saved={...result.data,generatedTitles:plan.generatedTitles};sessionStorage.setItem(recoveryKey,JSON.stringify(saved));setProposal(saved);setReceipt(null)
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 async function confirm(){setBusy(true);setError('');try{
  const result=await supabase.rpc('confirm_website_child_pages',{p_org:project.organization_id,p_project:project.id,p_request:proposal.request_id})
  if(result.error)throw result.error
  setReceipt(result.data);sessionStorage.removeItem(recoveryKey);await onSaved()
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 return <details><summary>Create child pages from a parent design</summary><p>Use the parent’s layout and saved brand sources. New copy starts as clearly marked editable scaffolding; it is not researched or approved content.</p>
  <fieldset disabled={busy||Boolean(proposal&&!receipt)}><label>Parent page<select value={parent} onChange={e=>setParent(e.target.value)}><option value="">Choose parent</option>{pages.map(p=><option key={p.id} value={p.id}>{p.title||p.path}</option>)}</select></label><label>Page request<textarea aria-label="Child page request" value={text} onChange={e=>setText(e.target.value)} maxLength={1500} placeholder="Create three children under Buyer: Financing, Viewing homes, Making an offer"/></label><button disabled={!text.trim()} onClick={review}>Review proposed children</button></fieldset>
  {proposal&&!receipt&&<section aria-label="Review child pages"><p>Parent: {proposal.parent_title} · template {proposal.template_version.slice(0,8)}</p>{proposal.generatedTitles&&<p>These titles are suggested scaffolding. Review them before confirming.</p>}<ul>{proposal.children.map(c=><li key={c.id}>{c.title} · {c.path} · {c.conflict?'Existing page conflict':'New editable draft'}</li>)}</ul><p>Confirmation creates all page identities, canonical cards and inherited design drafts together. No WordPress write.</p><button disabled={busy||proposal.children.some(c=>c.conflict)} onClick={confirm}>Confirm editable page drafts</button><button disabled={busy} onClick={()=>{sessionStorage.removeItem(recoveryKey);setProposal(null)}}>Revise proposal</button></section>}
  {receipt&&<p role="status">Created {receipt.children.length} editable page drafts. Receipt {receipt.request_id}. Repeating confirmation returns this same receipt.</p>}
  {error&&<p role="alert">{error}</p>}
 </details>
}
