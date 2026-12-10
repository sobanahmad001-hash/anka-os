import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import WorkCardAssets from './WorkCardAssets.jsx'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
export default function WebsitePageContent({project,page,design,designLoading,designError}){
 const [version,setVersion]=useState(null),[state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[reload,setReload]=useState(0)
 const [request,setRequest]=useState(()=>crypto.randomUUID())
 useEffect(()=>{let active=true;setState(null);setError('');supabase.rpc('website_page_content_state',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:version?.id||null}).then(({data,error})=>{if(!active)return;if(error)throw error;setState(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id,page.id,version?.id,reload])
 const reviewVersion=new URLSearchParams(globalThis.location?.search||'').get('reviewVersion')
 useEffect(()=>{
   let active=true
   if(reviewVersion) supabase.rpc('work_content_version',{p_org:project.organization_id,p_project:project.id,p_id:reviewVersion}).then(({data,error})=>{
     if(!active)return
     if(error||data?.id!==reviewVersion)setError(error?.message||'Imported version unavailable.')
     else setVersion(data)
   }).catch(e=>{if(active)setError(e.message)})
   return()=>{active=false}
 },[project.organization_id,project.id,page.id,reviewVersion])
 function select(value){setVersion(value);setConfirm(false);setRequest(crypto.randomUUID())}
 async function approve(){setBusy(true);setError('');try{const {error}=await supabase.rpc('approve_website_page_content',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:version.id,p_request:request});if(error)throw error;setConfirm(false);setReload(n=>n+1)}catch(e){setError(e.message)}finally{setBusy(false)}}
 const source=design?.evidence?.design?.sources?.content
 return <section aria-label="Page content" className="min-w-0 space-y-4">
   <h4>Page content</h4>
   {error && <p role="alert">{error}</p>}
   {version && <article className="workspace-card space-y-3 p-4 sm:p-6" aria-label="Selected wording">
     <h5>Selected draft · v{version.version}</h5>
     <p role="status">{state?.selected_approval ? 'Approved for Page design' : state ? 'Unapproved draft' : 'Checking approval…'}</p>
     <p className="text-xl font-semibold">{version.title}</p>
     <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{version.body}</p>
     {state?.can_approve && !state.selected_approval && (confirm
       ? <div className="space-y-2">
           <p>Approve version {version.version} for this page’s design? Later edits require their own approval.</p>
           <button className="workspace-button workspace-button-primary" disabled={busy} onClick={approve}>Approve exact content version</button>
           <button className="workspace-button" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button>
         </div>
       : <button className="workspace-button workspace-button-primary" onClick={()=>setConfirm(true)}>Review content approval</button>)}
   </article>}
 {state?.approved?.length>0&&<section><h5>Approved wording</h5>{state.approved.map(a=><p key={a.version_id}>{a.title} · v{a.version} · approved {a.approved_at}<br/><a href={pageWorkspacePath(project.id,page.id,'design')+'&contentVersion='+a.version_id}>Use this exact version in Page design</a></p>)}</section>}
 <WorkCardAssets project={project} cardKey={'page:'+page.id} initialOpen onVersion={select}/>
 {design?.evidence?.design?.proposal&&<details><summary>Read wording in saved design proposal</summary>{design.evidence.design.proposal.content.sections.map(s=><section key={s.key}><h5>{s.heading}</h5>{s.paragraphs.map((p,i)=><p key={i}>{p}</p>)}{s.items.map((item,i)=><p key={i}><strong>{item.title}</strong> {item.body}</p>)}</section>)}</details>}
 <p role="status">Design source: {designError?'Unavailable':designLoading?'Checking saved design…':source?'Content version '+source.version_id+' · approval '+source.approval_id:design?'Saved design proposal; no exact Content approval is bound.':'No saved design.'}</p>
 <p>Page-aware research is available under Keywords. Content drafting here is manual; a general chat reply is not automatically a saved or approved page draft.</p>
 </section>
}
