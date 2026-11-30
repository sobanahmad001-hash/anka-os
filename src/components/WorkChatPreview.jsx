import {useMemo,useState} from 'react'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import {parseSharedDraftProposal} from '../data/projectSharedAi.js'
import {createWorkChatPreview,unavailableWorkChatAdapter} from '../data/workChatPreview.js'

export default function WorkChatPreview({detail,organizationId,adapter=unavailableWorkChatAdapter,recovery,actorId,signal}) {
 const scope=useMemo(()=>({organization_id:organizationId,project_id:detail.record.project_id,card_kind:detail.kind,card_id:detail.record.id}),[organizationId,detail.record.project_id,detail.kind,detail.record.id])
 const flow=useMemo(()=>createWorkChatPreview({scope,adapter,recovery}),[scope,adapter,recovery])
 const saved=useMemo(()=>flow.snapshot(),[flow])
 const [open,setOpen]=useState(Boolean(saved.approved)),[draft,setDraft]=useState(saved.context),[blocks,setBlocks]=useState(saved.proposal?.blocks||saved.context?.blocks||''),[summary,setSummary]=useState(saved.proposal?.change_summary||'')
 const [proposal,setProposal]=useState(saved.proposal),[approved,setApproved]=useState(Boolean(saved.approved)),[receipt,setReceipt]=useState(saved.receipt),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 async function run(action){if(busy)return;setBusy(true);setMessage('');try{await action()}catch(e){setMessage(e.message)}finally{setBusy(false)}}
 return <section className="workspace-card p-5 space-y-3" aria-label="Work Chat preview">
  <button className="workspace-button" onClick={()=>setOpen(!open)} aria-expanded={open}>Work Chat preview</button>
  {open&&<>
   <h2 className="text-lg font-semibold">{detail.record.title} · Work Chat</h2>
   <p>Selected card: {scope.card_kind} / {scope.card_id}</p>
   <p className="whitespace-pre-wrap">{detail.record.description||'No card description recorded.'}</p>
   <p>Preview only. Card context uses your current project access. Draft edits require a disposable target and approval. Production publishing is unavailable.</p>
   <details><summary>Recorded output versions</summary>{detail.outputs?.length?detail.outputs.map(output=><div key={output.id}><strong>{output.title}</strong>{output.versions?.map(v=><p key={v.id}>{v.id} · v{v.version_number}</p>)}</div>):<p>No directly linked versions are readable on this card. No approval is inferred.</p>}</details>
   <button className="workspace-button" disabled={busy||approved} onClick={()=>run(async()=>{const next=await flow.read();setDraft(next);setBlocks(next.blocks);setProposal(null)})}>Read bound disposable draft</button>
   {draft&&<><p>Draft {draft.post_id} · version {draft.version}</p>
    <label className="block">Proposed native blocks<textarea className="block w-full min-h-48" value={blocks} disabled={busy||approved} onChange={e=>{setBlocks(e.target.value);setProposal(null)}}/></label>
    <label className="block">Change summary<input className="block w-full" value={summary} disabled={busy||approved} onChange={e=>{setSummary(e.target.value);setProposal(null)}}/></label>
    {!approved&&actorId&&<ProjectSharedAiAction key={draft.version} scope={{organizationId,projectId:scope.project_id,channel:'website'}} actorId={actorId} signal={signal}
      input={{card_kind:scope.card_kind,card_id:scope.card_id,title:draft.title,blocks:draft.blocks,expected_version:draft.version}}
      onAnswer={(answer,input)=>{const proposed=parseSharedDraftProposal(answer,input);setBlocks(proposed.blocks);setSummary(proposed.summary);setProposal(flow.prepare({title:draft.title,blocks:proposed.blocks,summary:proposed.summary}));setApproved(false)}}/>}
    <button className="workspace-button" disabled={busy||approved} onClick={()=>run(async()=>setProposal(flow.prepare({title:draft.title,blocks,summary})))}>Prepare edit for review</button>
   </>}
   {proposal&&<div className="border p-3 space-y-2"><h3>Review exact edit</h3><p>{proposal.change_summary}</p><p>Request {proposal.request_id}</p><details><summary>Before and after</summary><pre className="whitespace-pre-wrap break-all">{draft.blocks}</pre><hr/><pre className="whitespace-pre-wrap break-all">{proposal.blocks}</pre></details>
    {!approved&&<button className="workspace-button" disabled={busy} onClick={()=>run(async()=>{flow.approve(proposal.request_id);setApproved(true)})}>Approve this draft edit</button>}
    {approved&&<button className="workspace-button" disabled={busy} onClick={()=>run(async()=>{const saved=await flow.save();setReceipt(saved);setMessage('Verified draft saved. No publication requested.')})}>{receipt?'Retry identical save':'Save approved edit'}</button>}
   </div>}
   {receipt&&<><p>Saved WordPress revision {receipt.wordpress.revision_id} · Work version {receipt.work.version_id}</p><button className="workspace-button" disabled={busy} onClick={()=>run(async()=>{await flow.reopen();setMessage('Reopened the exact saved version.')})}>Reopen saved version</button></>}
   {message&&<p role="status">{message}</p>}
  </>}
 </section>
}
