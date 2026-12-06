import {useEffect,useRef,useState} from 'react'
import {DirectionPreview,Palette} from './BrandDirections.jsx'
import {supabase} from '../lib/supabase.js'
import {pilotProject,foundationCard,approvedVision,visionId} from '../data/brandingMoodStudy.js'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import {groupFor,parseAssetDraft} from '../data/brandAssetGroups.js'
import {logoSvg,svgUrl,validConcept} from '../data/logoSuite.js'
import {brandSections,readBrandInputs} from '../data/brandWorkspace.js'

export default function BrandWorksheet({project,cardKey,kind,positioning,actorId,signal,sourceIds=[]}) {
 const group=groupFor(kind)
 const title=group?group.label+' worksheet':kind==='foundation'?'Brand foundation worksheet':'Mood board worksheet'
 const sections=group?.fields||brandSections[kind]
 const [proposal,setProposal]=useState(null)
 const [fields,setFields]=useState({}),[version,setVersion]=useState(null),[ready,setReady]=useState(false)
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false)
 const pending=useRef(null),lock=useRef(false)
 const [cardKind,cardId]=cardKey.split(':')
 const scope={p_org:project.organization_id,p_project:project.id}
 const cardScope={...scope,p_card_kind:cardKind,p_card_id:cardId}
 useEffect(()=>{
  let active=true
  async function load(){
   const list=await supabase.rpc('list_work_card_assets',{...cardScope,p_search:'',p_offset:0})
   if(list.error)throw list.error
   const versions=list.data.attached.filter(a=>a.kind==='content'&&a.label.startsWith(title+' · draft v'))
   versions.sort((a,b)=>Number(b.label.split(' · draft v').pop())-Number(a.label.split(' · draft v').pop()))
   if(versions.length){
    const result=await supabase.rpc('work_content_version',{...scope,p_id:versions[0].id})
    if(result.error)throw result.error
    const body=JSON.parse(result.data.body)
    if(!body||!sections.every(([key])=>typeof body[key]==='string'))throw Error('This worksheet has a different format. Open the saved version in Card assets.')
    if(active){setFields(body);setVersion(result.data.id)}
   }
   if(!versions.length&&kind==='foundation'){
    const initial={ 'Offer and positioning':positioning||'' }
    if(project.id===pilotProject&&cardId===foundationCard){
     const vision=await supabase.rpc('work_content_version',{...scope,p_id:visionId})
     if(!vision.error&&vision.data?.body===approvedVision)initial.Vision=approvedVision
    }
    if(active)setFields(initial)
   }
   if(active)setReady(true)
  }
  load().catch(e=>{if(active)setError(e.message)})
  return()=>{active=false}
 },[project.id,project.organization_id,cardKey,kind])
 async function save(){
  if(lock.current)return
  lock.current=true;setBusy(true);setError('')
  pending.current??={id:crypto.randomUUID(),body:JSON.stringify(Object.fromEntries(sections.map(([key])=>[key,fields[key]||''])))}
  try{
   const {data,error}=await supabase.rpc('save_hybrid_work_draft',{...cardScope,p_title:title,p_previous:version,p_request:pending.current.id,p_body:pending.current.body})
   if(error)throw error
   if(data?.version_id!==pending.current.id||data?.card_id!==cardId)throw Error('The save could not be confirmed.')
   const result=await supabase.rpc('work_content_version',{...scope,p_id:data.version_id})
   if(result.error||result.data?.body!==pending.current.body)throw Error('The saved worksheet could not be reopened.')
   setVersion(data.version_id);pending.current=null;setSaved(true)
  }catch(e){setError(e.message);if(e.code==='40001')pending.current=null}finally{lock.current=false;setBusy(false)}
 }
 const aiScope={organizationId:project.organization_id,projectId:project.id,channel:'branding'}
 async function prepare(question){
  const sources=await readBrandInputs(supabase,aiScope,sourceIds,signal)
  const excerpts=sources.map(({title,version,id,excerpt})=>({title,version,id,excerpt:excerpt.slice(0,400)}))
  const prompt='Draft '+group.label+' for '+project.name+'. Use sources as evidence. Distinguish proposals from existing decisions. Never invent approvals, filenames, image rights or licenses. Return only one compact JSON object with each of these exact keys as a string. Use blank when unknown. '+JSON.stringify(sections)+'\nOwner: '+question+'\nSource versions: '
  while(excerpts.length&&(prompt+JSON.stringify(excerpts)).length>7800)excerpts.pop()
  return prompt+JSON.stringify(excerpts)
 }
 const icon={title:'Example icon',reason:'Graphic system sample',color:'#252525',type:'sans',path:fields['Example icon path']}
 return <section aria-label={title} className="brand-worksheet"><h3>{title}</h3>
 {kind==='mood'&&<><DirectionPreview title={fields['Visual direction']?.split(' — ')[0]} colors={(fields.Palette||'').match(/#[\da-f]{6}\b/gi)||[]} type={fields.Typography||''}/><Palette text={fields.Palette}/></>}
 {kind==='color_type'&&<Palette text={fields.Palette}/>}
 {kind==='brand_graphics'&&validConcept(icon)&&<figure><img width="64" height="64" alt="Example icon" src={svgUrl(logoSvg('Example icon',icon,'Mark'))}/><figcaption><a download="brand-icon.svg" href={svgUrl(logoSvg('Example icon',icon,'Mark'))}>Download example SVG</a></figcaption></figure>}
 {group&&ready&&!pending.current&&<details><summary>Draft with Branding chat</summary>
 <ProjectSharedAiAction key={cardKey+kind} actorId={actorId} scope={aiScope} signal={signal} requestKey={kind+':'+cardId} initialPrompt={'Draft '+group.label.toLowerCase()+' from our saved brand direction.'} prepareBody={prepare} requestLabel="Review the proposal before applying it to the fields below." onAnswer={answer=>{try{setProposal(parseAssetDraft(group,answer.body));setError('')}catch(e){setError(e.message)}}}/>
 {proposal&&<section aria-label="Proposed worksheet"><dl>{sections.map(([key])=><div key={key}><dt>{key}</dt><dd>{proposal[key]||'Undecided'}</dd></div>)}</dl><button type="button" onClick={()=>{setFields(proposal);setProposal(null);setSaved(false)}}>Use proposed fields</button></section>}</details>}
 {sections.map(([key,hint])=><label key={key}>{key}<textarea aria-label={key} placeholder={hint} value={fields[key]||''} maxLength={3200} disabled={!ready||busy||Boolean(pending.current)} onChange={e=>{setFields({...fields,[key]:e.target.value});setSaved(false)}}/></label>)}
 <button type="button" disabled={!ready||busy||saved||!Object.values(fields).some(v=>v.trim())} onClick={save}>{pending.current?'Retry save':'Save worksheet'}</button>
 {saved&&<p role="status">Saved and reopened.</p>}{error&&<p role="alert">{error}</p>}</section>
}
