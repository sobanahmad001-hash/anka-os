import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'

const checks=[
  ['wording','I compared the complete Work copy with both layouts, including disclosures.'],
  ['desktop','I checked the desktop layout of the private draft.'],
  ['mobile','I checked the mobile layout of the private draft.'],
  ['fonts','I checked the typography in the private draft.'],
  ['media','I checked the images and their placement.'],
  ['links','I checked navigation and link destinations.'],
  ['forms','I checked forms and contact actions.'],
  ['seo_saved','I checked the saved SEO title and description in Anka.'],
]

export default function ReviewedWordPressDraft({projectId,pageId,state,run,busy}) {
  const [draft,setDraft]=useState(null)
  const [message,announce]=useState('')
  const [loading,wait]=useState(false)
  const [checked,mark]=useState({})
  const [note,write]=useState('')
  const active=useRef(null)
  const desktopText=useRef(null)
  async function copyWording(){
    try{
      await navigator.clipboard.writeText(draft.desktop.join('\n'))
      announce('Desktop wording copied.')
    }catch{
      const range=document.createRange()
      range.selectNodeContents(desktopText.current)
      const selection=window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      announce('Desktop wording selected. Use your browser’s Copy command.')
    }
  }
  useEffect(()=>()=>active.current?.abort(),[])
  async function read(){
    active.current?.abort()
    const controller=new AbortController()
    active.current=controller
    setDraft(null);mark({});write('');announce('');wait(true)
    try{
      const {data,error}=await supabase.rpc('sphere_reviewed_draft',{
        p_project:projectId,p_page:pageId,
      }).abortSignal(controller.signal)
      if(controller.signal.aborted)return
      if(error)throw error
      if(!data)announce('No current reviewed WordPress draft is available for this page.')
      else if(data.package!==state.package||data.target!==state.target)announce('The work or publishing destination changed. Refresh delivery checks and reopen the draft.')
      else setDraft(data)
    }catch{
      if(!controller.signal.aborted)announce('The reviewed draft could not be opened. Refresh delivery checks and try again.')
    }finally{if(!controller.signal.aborted)wait(false)}
  }
  const canRecord=state.state==='qa'&&draft?.eligible===true&&draft.copy?.id&&draft.seo?.id&&draft.source&&draft.qa&&draft.approval
  return <section aria-label="Reviewed WordPress draft" className="space-y-3">
    <button className="workspace-button" type="button" disabled={busy||loading} onClick={read}>{loading?'Opening draft…':draft?'Reload reviewed WordPress draft':'Compare with reviewed WordPress draft'}</button>
    {message&&<p role="status">{message}</p>}
    {draft&&<>
      <p>Private WordPress draft #{draft.post}</p>
      <h4>Saved Work copy</h4>
      {draft.copy?<p className="whitespace-pre-wrap">{draft.copy.body}</p>:<p>Save the page’s wording in its Work brief to compare it here.</p>}
      {draft.copy&&draft.copy_matches===false&&<p>The Work copy differs from the desktop wording. Review the difference before submitting a copy version.</p>}
      <button type="button" className="workspace-button" onClick={copyWording}>Copy desktop wording</button>
      <div className="grid gap-3 sm:grid-cols-2">
        {[['Desktop wording',draft.desktop],['Mobile wording',draft.mobile]].map(([label,lines])=><details key={label} open>
          <summary>{label}</summary>
          <div ref={label==='Desktop wording'?desktopText:null} className="max-h-96 overflow-y-auto whitespace-pre-wrap">{lines.map((line,i)=><p key={i}>{line}</p>)}</div>
        </details>)}
      </div>
      {draft.review_note&&<p className="whitespace-pre-wrap"><strong>Recorded design QA</strong><br/>{draft.review_note}</p>}
      {draft.seo&&<section><h4>SEO saved in Anka</h4><dl><dt>Title</dt><dd>{draft.seo.title}</dd>
        <dt>Description</dt><dd>{draft.seo.description}</dd></dl><p>Live metadata is checked separately after publication.</p></section>}
      {canRecord?<fieldset disabled={busy} className="space-y-2">
        <legend>Confirm your review</legend>
        {checks.map(([key,label])=><label key={key} className="flex items-start gap-2"><input type="checkbox" checked={!!checked[key]} onChange={e=>mark(current=>({...current,[key]:e.target.checked}))}/>{label}</label>)}
        <label className="block">Review findings<textarea className="block w-full" maxLength={2000} rows={3} value={note} onChange={e=>write(e.target.value)}/></label>
        <button className="workspace-button" type="button" disabled={!checks.every(([key])=>checked[key])||note.trim().length<10}
          onClick={()=>run('qa',{method:'signed_wordpress_draft',source:draft.source,qa:draft.qa,approval:draft.approval,copy:draft.copy.id,seo:draft.seo.id,checks:checked,note:note.trim()})}>Record Work QA for this draft</button>
      </fieldset>:<p>{state.state==='qa'?'Review the outstanding copy, design or SEO requirements to record Work QA.':'Work QA can be recorded when the page reaches its QA step.'}</p>}
    </>}
  </section>
}
