import {useEffect,useMemo,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabase.js'
import {designWorkshop} from '../data/designWorkshopRepository.js'
import {createGeneratedOriginalAccess} from '../data/designGeneratedOriginal.js'
import {MOODBOARD_PILOT_PROJECT} from '../data/moodboardImageScope.js'
import {imagePlacementIdentity,loadPlacementImage} from '../data/websiteImagePlacement.js'
import WebsiteMediaLibrary from './WebsiteMediaLibrary.jsx'
import {websiteMediaLibrary} from '../data/websiteMediaLibrary.js'
import WebsiteNativeDesignPreview from './WebsiteNativeDesignPreview.jsx'

function Choice({slot,selected,options,owner,onSave,preview}){
 const [output,setOutput]=useState(selected?.output_id||''),[alt,setAlt]=useState(selected?.alt_text||'')
 const option=options.find(row=>row.output_id===output)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function save(event){
  event.preventDefault()
  if(!option||!alt.trim()||busy)return
  setBusy(true);setMessage('')
  try{await onSave(slot.key,option,alt.trim(),selected);setMessage('Image saved to this placement.')}
  catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 return <form onSubmit={save} className="space-y-2"><h5>{slot.key}</h5><p>{slot.description}</p>
 {selected&&<p>Selected original · {selected.checksum.slice(0,12)} · {selected.alt_text}</p>}
 {owner&&options.length>0&&<><label className="block">Approved original<select aria-label="Approved original" className="block w-full" value={output} disabled={busy} onChange={e=>{setOutput(e.target.value);setMessage('')}}><option value="">Choose image</option>{options.map(row=><option key={row.output_id} value={row.output_id}>Image approved {row.approved_at.slice(0,10)} · {row.checksum.slice(0,12)}</option>)}</select></label>
 {option&&<button type="button" className="workspace-button" onClick={()=>preview(option)}>Preview original</button>}
 <label className="block">Image alt text<input className="block w-full" value={alt} maxLength={300} disabled={busy} onChange={e=>setAlt(e.target.value)}/></label>
 <button className="workspace-button" disabled={!option||!alt.trim()||busy}>Use image in this placement</button></>}
 {message&&<p role="status">{message}</p>}</form>
}

export default function WebsiteImagePlacements({project,page,row,onPlacementsChange,selectedSection,onImagesChange,renderPreview=true,controls=true}){
 const {user}=useAuth(),design=row.evidence.design,proposal=design.proposal
 const slots=proposal.media.filter(media=>media.kind==='photo_placement'&&proposal.layout.sections.some(section=>section.media_key===media.key))
 const [data,setData]=useState(null),[error,setError]=useState(''),[refresh,reload]=useState(0)
 const [candidate,setCandidate]=useState(null),[urls,setUrls]=useState({}),[imageError,setImageError]=useState('')
 const {organization_id:org,id:projectId}=project
 const args=useMemo(()=>({p_org:org,p_project:projectId,p_page:page.id,p_reply:row.id,p_checksum:design.payload_checksum}),[org,projectId,page.id,row.id,design.payload_checksum])
 const need=slots.length>0
 const visibleSlots=selectedSection?slots.filter(slot=>proposal.layout.sections.some(s=>s.source_key===selectedSection&&s.media_key===slot.key)):slots
 const [libraryOpen,setLibraryOpen]=useState(false)
 useEffect(()=>{
  if(!need)return
  let active=true
  setError('');setData(null)
  supabase.rpc('website_design_image_placements',args).then(({data,error})=>{if(active){if(error)throw error;setData(data)}}).catch(e=>{if(active)setError(e.message)})
  return ()=>{active=false}
 },[args,need,refresh])
 useEffect(()=>{
  const controller=new AbortController(),signal=controller.signal,created=[]
  setUrls({});setImageError('')
  const entries=[...(data?.placements||[]),...(candidate?[candidate]:[])]
  const unique=[...new Map(entries.map(item=>[item.output_id,item])).values()]
  if(unique.length&&user?.id){
   const studio=designWorkshop.forOrganization(org,{signal})
   const access=createGeneratedOriginalAccess({studio,organizationId:org,userId:user.id,signal})
   const readCard=async card=>{
    const {data,error}=await supabase.rpc('moodboard_image_command',{p_org:org,p_project:projectId,p_card:card,p_action:'read'}).abortSignal(signal)
    if(error)throw error
    return data
   }
   for(const item of unique){const original=item.source_kind==='wordpress'
    ?websiteMediaLibrary(project,page,row,'preview',{attachment_id:item.attachment_id,image_checksum:item.checksum},signal)
    :loadPlacementImage(item,{readCard,access,signal})
   original.then(blob=>{
    if(signal.aborted)return
    const url=URL.createObjectURL(blob);created.push(url);setUrls(prior=>({...prior,[item.output_id]:url}))
   }).catch(e=>{if(!signal.aborted)setImageError(e.message)})}
  }
  return ()=>{controller.abort();created.forEach(url=>URL.revokeObjectURL(url))}
 },[org,projectId,user?.id,data,candidate,refresh,project,page,row])
 useEffect(()=>{
  const ready=data?.placements&&data.placements.every(item=>urls[item.output_id])
  onPlacementsChange?.(ready?data.placements:null)
 },[data,urls,onPlacementsChange])
 const bound=useMemo(()=>Object.fromEntries((data?.placements||[]).map(p=>[p.media_key,{url:urls[p.output_id],alt:p.alt_text,approved:true}])),[data,urls])
 useEffect(()=>{onImagesChange?.(bound)},[bound,onImagesChange])
 async function save(key,option,alt,previous){
  const result=await supabase.rpc('save_website_design_image_placement',{...args,p_media_key:key,p_output:option.output_id,p_output_checksum:option.checksum,p_alt:alt,p_previous:imagePlacementIdentity(previous)})
  if(result.error)throw result.error
  setData(result.data);setCandidate(null)
 }
 return <>{renderPreview&&<WebsiteNativeDesignPreview proposal={proposal} images={bound}/>}
 {!controls&&(error||imageError)&&<p role="status">Approved image preview unavailable: {error||imageError}</p>}
 {need&&controls&&<section aria-label="Page image placements" className="space-y-3"><h4>Page images</h4>
 {error&&<p role="alert">{error}</p>}{imageError&&<p role="alert">{imageError}</p>}
 {data&&!data.options.length&&<p>No approved image originals are available for this account and project.</p>}
 {selectedSection&&!visibleSlots.length&&<p>This selected section has no photo placement. Its saved visual treatment is retained.</p>}
 {data&&visibleSlots.map(slot=><Choice key={slot.key+':'+(data.placements.find(p=>p.media_key===slot.key)?.checksum||'')} slot={slot} selected={data.placements.find(p=>p.media_key===slot.key)} options={data.options} owner={project.owner_id===user?.id} onSave={save} preview={setCandidate}/>)}
 {visibleSlots.length>0&&project.owner_id===user?.id&&<><button type="button" className="workspace-button" aria-expanded={libraryOpen} onClick={()=>setLibraryOpen(!libraryOpen)}>Choose a WordPress photo</button>
 {libraryOpen&&data&&<WebsiteMediaLibrary project={project} page={page} row={row} slots={visibleSlots} placements={data.placements} onSaved={setData}/>}</>}
 {candidate&&urls[candidate.output_id]&&<img src={urls[candidate.output_id]} alt="Selected image candidate" style={{maxWidth:'min(100%,24rem)'}}/>}
 {project.id===MOODBOARD_PILOT_PROJECT&&project.owner_id===user?.id&&<Link to={'/sphere/workspace/projects/'+projectId+'?tab=branding-work&pipelineService=branding&brandView=mood-board'}>Open Mood board to generate or approve an image</Link>}
 <button type="button" className="workspace-button" onClick={()=>reload(n=>n+1)}>Refresh approved images</button>
 </section>}</>
}
