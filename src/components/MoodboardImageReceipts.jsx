import {useEffect,useMemo,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {designWorkshop} from '../data/designWorkshopRepository.js'
import {createGeneratedOriginalAccess} from '../data/designGeneratedOriginal.js'
import DesignGeneratedMediaResult from './DesignGeneratedMediaResult.jsx'
import {useAuth} from '../context/AuthContext.jsx'
import {useOrganization} from '../context/OrganizationContext.jsx'
import './designUnifiedWorkspace.css'

export function MoodboardCardImages({project,cardId}) {
  const {user}=useAuth(),{requestSignal}=useOrganization()
  return <MoodboardImageReceipts project={project} cardId={cardId} actorId={user?.id} signal={requestSignal}/>
}

export default function MoodboardImageReceipts(props) {
  return <ScopedImageReceipts key={[props.project.organization_id,props.project.id,props.cardId,props.actorId].join(':')} {...props}/>
}
function ScopedImageReceipts({project,cardId,actorId,cards=[],output=null,signal,onReadyChange}) {
  const [rows,setRows]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[target,setTarget]=useState('')
  const alive=useRef(true),flight=useRef(false)
  const studio=useMemo(()=>designWorkshop.forOrganization(project.organization_id,{signal}),[project.organization_id,signal])
  const access=useMemo(()=>createGeneratedOriginalAccess({studio,organizationId:project.organization_id,userId:actorId,signal}),[studio,project.organization_id,actorId,signal])
  const current=()=>alive.current&&!signal?.aborted
  async function command(action,row,destination=cardId){
    const result=await supabase.rpc('moodboard_image_command',{p_org:project.organization_id,p_project:project.id,p_card:destination,p_action:action,
      p_operation:row?.job?.operation_key||null,p_output:row?.output_id||null,p_checksum:row?.checksum||null})
    if(result.error)throw result.error
    return result.data
  }
  useEffect(()=>{alive.current=true;onReadyChange?.(false);command('read').then(data=>{if(current()){setRows(data);onReadyChange?.(true)}}).catch(e=>{if(current()){setError(e.message);onReadyChange?.(false)}});return()=>{alive.current=false;onReadyChange?.(false)}},[project.organization_id,project.id,cardId,actorId,signal,onReadyChange]) // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action,row,destination){
    if(flight.current||!current())return
    flight.current=true;setBusy(true);setError('')
    try{await command(action,row,destination);const data=await command('read');if(current()){setRows(data);if(action==='reuse')setError('Approved original linked to the selected card. Reopen that card to inspect it.')}}
    catch(e){if(current())setError(e.message)}finally{flight.current=false;if(current())setBusy(false)}
  }
  const pending=(output?.status==='ready'?output.outputs:[]).filter(image=>!rows.some(row=>row.output_id===image.id)).map(image=>({output_id:image.id,checksum:image.checksum,job:output}))
  const visible=[...rows,...pending]
  const owner=actorId===project.owner_id
  if(!visible.length&&!error)return null
  return <section aria-label="Saved AI images"><h3>AI image originals</h3>{error&&<p role="status">{error}</p>}
    {visible.map(row=><article key={row.output_id}>
      <DesignGeneratedMediaResult job={row.job} access={access} organizationId={project.organization_id} signal={signal}/>
      <p>Exact output {row.output_id} · {row.checksum.slice(0,12)}</p>
      {owner&&pending.includes(row)&&<button type="button" disabled={busy} onClick={()=>act('record',row)}>Save image on this card</button>}
      {rows.includes(row)&&<p>{row.approved_at?'Owner approved this exact AI image':'Awaiting owner approval'} · This does not publish the image or complete internal quality review.</p>}
      {owner&&rows.includes(row)&&!row.approved_at&&row.source_card_id===cardId&&<button type="button" disabled={busy} onClick={()=>act('approve',row)}>Approve this exact AI image</button>}
      {owner&&row.approved_at&&<><label>Reuse on another card<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose a card in this project</option>{cards.filter(c=>c.id!==cardId&&c.project_id===project.id&&!c.deleted_at).map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label><button type="button" disabled={busy||!target} onClick={()=>act('reuse',row,target)}>Reuse approved original</button></>}
    </article>)}
  </section>
}
