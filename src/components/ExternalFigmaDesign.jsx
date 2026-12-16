import {useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {useOrganization} from '../context/OrganizationContext.jsx'

export default function ExternalFigmaDesign({project,page,row}){
 const {activeMembership}=useOrganization()
 const [mode,setMode]=useState('saved'),[preview,setPreview]=useState(null),[reviewed,setReviewed]=useState(false)
 const [required,setRequired]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false)
 async function run(record){
  setBusy(true);setMessage('')
  try{
   const {data,error}=await supabase.functions.invoke('project-figma',{body:{
    org:project.organization_id,project:project.id,page:page.id,original:row.id,revision:row.evidence.binding_revision,
    action:record?'record-external-design':'review-external-design',mode,...(record?{request:preview.request,
     fingerprint:preview.fingerprint,confirmed:reviewed,client_required:required}:{})
   }})
   if(error){const detail=await error.context?.clone?.().json().catch(()=>null);throw Error(detail?.error||error.message)}
   if(record){setSaved(true);setMessage('External design submitted. Open the page in Work to review the submission.')}
   else{setPreview({...data,request:crypto.randomUUID()});setReviewed(false)}
  }catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 const ref=preview?.reference
 if(activeMembership?.role!=='system_owner'||activeMembership.organizationId!==project.organization_id)return null
 const frameLink=id=>'https://www.figma.com/design/'+encodeURIComponent(ref.file)+'?node-id='+encodeURIComponent(id.replace(':','-'))+'&version-id='+encodeURIComponent(ref.version)
 return <details><summary>Use existing Figma design in Work</summary>
  {saved?<a href={pageWorkspacePath(project.id,page.id,'content')}>Open page Work and review</a>:<>
   <label>Original frames <select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value);setPreview(null);setReviewed(false);setMessage('')}}>
    <option value="saved">Version used for this saved design</option><option value="current">Latest version of the same frames</option></select></label>
   <button disabled={busy} onClick={()=>run(false)}>Check original frames and approved copy</button>
   {ref&&<section><p>The desktop wording matches the approved page copy. Review both layouts at Figma version {ref.version}.</p>
    <a target="_blank" rel="noreferrer" href={frameLink(ref.desktop)}>Open desktop frame</a>{' · '}
    <a target="_blank" rel="noreferrer" href={frameLink(ref.mobile)}>Open mobile frame</a>
    {['desktop','mobile'].map(layout=><details key={layout}><summary>{layout==='desktop'?'Desktop':'Mobile'} wording</summary>
     {preview[layout].map((line,index)=><p key={index}>{line}</p>)}
    </details>)}
    <label className="block"><input type="checkbox" checked={required} onChange={e=>setRequired(e.target.checked)}/> Client approval is required</label>
    <label className="block"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I checked both layouts and their wording against the approved copy.</label>
    <button disabled={busy||!reviewed} onClick={()=>run(true)}>Submit existing design for Work review</button>
   </section>}
  </>}
  {message&&<p role="status">{message}</p>}
 </details>
}
