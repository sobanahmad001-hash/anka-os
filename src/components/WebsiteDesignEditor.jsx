import {useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {updateWebsiteDesignSection} from '../../supabase/functions/_shared/websiteDesignVersions.js'
import WebsiteNativeDesignPreview from './WebsiteNativeDesignPreview.jsx'

export default function WebsiteDesignEditor({project,page,row,onSaved,onDirtyChange=()=>{},initialSection,images={}}) {
 const original=row.evidence.design.proposal
 const [key,setKey]=useState(initialSection||original.layout.sections[0].source_key)
 const [paragraphText,setParagraphText]=useState(original.content.sections.find(s=>s.key===(initialSection||original.layout.sections[0].source_key)).paragraphs.join('\n'))
 const [patch,setPatch]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [request,setRequest]=useState(()=>crypto.randomUUID())
 const draft=updateWebsiteDesignSection(original,key,patch)
 const section=draft.content.sections.find(s=>s.key===key),plan=draft.layout.sections.find(s=>s.source_key===key)
 const change=(field,value)=>{setPatch(p=>({...p,[field]:value}));setRequest(crypto.randomUUID());onDirtyChange(true)}
 const dirty=Object.keys(patch).length>0
 async function save(){setBusy(true);setError('');try{
  const {error}=await supabase.rpc('save_website_design_section',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_base:row.id,p_request:request,p_section:key,p_patch:patch})
  if(error)throw error
  setPatch({});onDirtyChange(false);await onSaved()
 }catch(e){setError(e.message)}finally{setBusy(false)}}
 return <section aria-label="Visual section editor" className="space-y-3">
  <h5>Edit this page design</h5>
  <p>Save creates a new review version. This section’s manual edits are protected in subsequent Anka revisions.</p>
  <label>Section<select className="block w-full" value={key} disabled={busy||dirty} onChange={e=>{setKey(e.target.value);setParagraphText(original.content.sections.find(s=>s.key===e.target.value).paragraphs.join('\n'))}}>{original.layout.sections.map(s=><option key={s.source_key} value={s.source_key}>{original.content.sections.find(c=>c.key===s.source_key).heading}</option>)}</select></label>
  <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
   <label>Eyebrow<input className="block w-full" value={section.eyebrow} maxLength={80} onChange={e=>change('eyebrow',e.target.value)}/></label>
   <label>Heading<input className="block w-full" value={section.heading} maxLength={240} onChange={e=>change('heading',e.target.value)}/></label>
   <label className="md:col-span-2">Paragraphs (one per line)<textarea aria-label="Paragraphs (one per line)" className="block w-full min-h-28" value={paragraphText} onChange={e=>{setParagraphText(e.target.value);change('paragraphs',e.target.value.split('\n').filter(Boolean))}}/></label>
   <label>Section style<select className="block w-full" value={plan.component} onChange={e=>change('component',e.target.value)}>{['hero','prose','feature_grid','process','faq','call_to_action'].map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Surface<select className="block w-full" value={plan.surface} onChange={e=>change('surface',e.target.value)}>{['background','surface','ink'].map(v=><option key={v}>{v}</option>)}</select></label>
   <fieldset><legend>Interaction and hero treatment</legend>{(()=>{const effects=plan.effects||{hero:'split',sticky:false,hover:'none',reveal:false};const effect=(k,v)=>change('effects',{...effects,[k]:v});return <>
    <label>Hero layout<select aria-label="Hero layout" value={effects.hero} onChange={e=>effect('hero',e.target.value)}>{['split','centered','immersive'].map(v=><option key={v}>{v}</option>)}</select></label>
    <label className="block"><input type="checkbox" checked={effects.sticky} onChange={e=>effect('sticky',e.target.checked)}/> Sticky desktop section</label>
    <label className="block"><input type="checkbox" checked={effects.hover==='lift'} onChange={e=>effect('hover',e.target.checked?'lift':'none')}/> Lift cards on hover or keyboard focus</label>
    <label className="block"><input type="checkbox" checked={effects.reveal} onChange={e=>effect('reveal',e.target.checked)}/> Reveal motion</label>
   </>})()}</fieldset>
   {['desktop','mobile'].map(mode=><fieldset key={mode} className="border p-3"><legend>{mode==='desktop'?'Desktop layout':'Mobile layout'}</legend>
    {['heading_size','body_size','padding_top','padding_bottom','columns'].map(field=><label key={field} className="block">{field.replaceAll('_',' ')}<input aria-label={`${mode} ${field}`} type="number" className="block w-full" min={field==='columns'?1:field==='heading_size'?24:16} max={field==='columns'?(mode==='mobile'?1:4):field==='heading_size'?(mode==='mobile'?56:100):field==='body_size'?24:160} value={plan[mode][field]} onChange={e=>change(mode,{...plan[mode],[field]:Number(e.target.value)})}/></label>)}
    <label>Alignment<select value={plan[mode].alignment} onChange={e=>change(mode,{...plan[mode],alignment:e.target.value})}><option>left</option><option>center</option></select></label>
   </fieldset>)}
  </fieldset>
  {dirty&&<p role="status">Unsaved preview. Save before approving or executing this version.</p>}
  <WebsiteNativeDesignPreview proposal={draft} images={images}/>
  <button className="workspace-button" disabled={busy||!dirty||!section.heading.trim()} onClick={save}>Save section as new version</button>
  <button className="workspace-button" disabled={busy||!dirty} onClick={()=>{setPatch({});setParagraphText(original.content.sections.find(s=>s.key===key).paragraphs.join('\n'));setError('');onDirtyChange(false)}}>Discard unsaved changes</button>
  {error&&<p role="alert">{error}</p>}
 </section>
}

