import {useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabase.js'
import {pageDesignBrief,previewAlternative,sectionAlternative} from '../data/pageDesignStudio.js'
import WebsiteNativeDesignPreview from './WebsiteNativeDesignPreview.jsx'
import WebsiteDesignEditor from './WebsiteDesignEditor.jsx'
import WebsiteImagePlacements from './WebsiteImagePlacements.jsx'
import WebsiteDesignDraft from './WebsiteDesignDraft.jsx'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import './pageDesignStudio.css'

export default function WebsiteDesignStudio({project,page,row,onSaved,initialSection,onSectionChange=()=>{}}){
 const {user}=useAuth(),proposal=row.evidence.design.proposal
 const [section,setSection]=useState(()=>proposal.content.sections.some(s=>s.key===initialSection)?initialSection:proposal.layout.sections[0].source_key)
 const [panel,setPanel]=useState('preview'),[compare,setCompare]=useState(false),[alternative,setAlternative]=useState(''),[editor,setEditor]=useState(false),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[request,setRequest]=useState(()=>crypto.randomUUID()),[placements,setPlacements]=useState(null),[images,setImages]=useState({})
 const selected=proposal.content.sections.find(s=>s.key===section),brief=pageDesignBrief(proposal,page)
 const preview=alternative?previewAlternative(proposal,section,alternative):proposal
 const photos=proposal.media.some(m=>m.kind==='photo_placement')
 function select(key){if(dirty||busy)return;setSection(key);onSectionChange(key);setAlternative('');setEditor(false);setRequest(crypto.randomUUID())}
 async function apply(){setBusy(true);setError('');try{
  const result=await supabase.rpc('save_website_design_section',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_base:row.id,p_request:request,p_section:section,p_patch:sectionAlternative(proposal,section,alternative)})
  if(result.error)throw result.error
  await onSaved()
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 return <section className="page-design-studio" aria-label="Page design studio">
  <p>Review version {row.id.slice(0,8)} · {page.path||page.url}</p>
  <p>{row.evidence.design.sources?.content?`Wording source: exact Content version ${row.evidence.design.sources.content.version_id}. Content approval is a source reference; this design still requires its own review.`:'Wording source: saved design proposal; no exact Content approval bound.'}</p>
  <details><summary>Page brief and source gaps</summary><dl className="design-brief">{brief.values.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'Not recorded'}</dd></div>)}</dl><p>{proposal.brief.rationale}</p><p>Brand and research references are retained in this saved design’s source record.</p><ul>{brief.gaps.map((gap,i)=><li key={i}>{gap}</li>)}</ul></details>
  <div className="design-mobile-switch" aria-label="Studio panel">{['preview','chat'].map(v=><button key={v} aria-pressed={panel===v} onClick={()=>setPanel(v)}>{v==='preview'?'Preview':'Chat'}</button>)}</div>
  <div className="design-studio-grid" data-panel={panel}>
   <nav className="design-section-tree" aria-label="Page sections">{proposal.layout.sections.map(s=><button key={s.source_key} disabled={dirty||busy} aria-pressed={section===s.source_key} onClick={()=>select(s.source_key)}>{proposal.content.sections.find(c=>c.key===s.source_key).heading}</button>)}</nav>
   <div className="design-studio-preview">
    <h5>{selected.heading}</h5><label><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> Compare desktop and mobile</label>
    <div className={compare?'design-comparison':''}>{(compare?['desktop','mobile']:[null]).map(mode=><WebsiteNativeDesignPreview key={mode||'responsive'} proposal={preview} images={images} fixedMode={mode} selectedSection={section} onSelectSection={select}/>)}</div>
    <fieldset disabled={dirty||busy}><legend>Section layout alternatives · wording and URLs preserved</legend>{['editorial','centered','contrast'].map(style=><button key={style} aria-pressed={alternative===style} onClick={()=>{setAlternative(style);setRequest(crypto.randomUUID())}}>{style}</button>)}{alternative&&<><p>Unsaved {alternative} alternative for {selected.heading} only.</p><button onClick={apply}>Apply chosen section</button><button onClick={()=>setAlternative('')}>Keep saved design</button></>}</fieldset>
    <button disabled={busy||Boolean(alternative)} aria-expanded={editor} onClick={()=>{if(!dirty)setEditor(!editor)}}>Edit selected section</button>
    {editor&&<WebsiteDesignEditor key={row.id+section} initialSection={section} project={project} page={page} row={row} onSaved={onSaved} onDirtyChange={setDirty} images={images}/>}
    {<details hidden={dirty||Boolean(alternative)}><summary>Images for {selected.heading}</summary>{photos?<WebsiteImagePlacements project={project} page={page} row={row} selectedSection={section} onPlacementsChange={setPlacements} renderPreview={false} onImagesChange={setImages}/>:<p>This section has no photo placement. Its saved vector treatment is retained.</p>}</details>}
    {!dirty&&!alternative&&<details><summary>Review exact WordPress draft</summary><p>Review the saved version and destination before authorizing a draft. Receiver capabilities and current page permissions are checked by the existing workflow.</p>{photos&&placements===null&&<p>Open Images to verify all saved placements before draft approval.</p>}<WebsiteDesignDraft project={project} page={page} row={row} reviewedPlacements={photos?placements:[]}/></details>}
    {error&&<p role="alert">{error} Reopen the latest design before changing a stale version.</p>}
   </div>
   <aside className="design-studio-chat"><h5>Chat · {selected.heading}</h5><p>Visual refinements preserve saved wording and URLs. Manual edits remain protected.</p>{dirty||alternative?<p>Save or discard the section preview before asking Anka.</p>:user?.id&&<ProjectSharedAiAction key={row.id+section} scope={{organizationId:project.organization_id,projectId:project.id,channel:'website'}} actorId={user.id} input={{...row.evidence.input,base_version_id:row.id,expected_revision:page.revision,section_key:section,edit_mode:'visual'}} requestKey={'page-design-section:'+row.id+':'+section} requestLabel={'Refine only '+selected.heading} onAnswer={onSaved}/>}</aside>
  </div>
 </section>
}
