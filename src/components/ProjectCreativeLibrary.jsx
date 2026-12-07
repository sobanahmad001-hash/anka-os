import {useEffect,useMemo,useState} from 'react'
import {designWorkshop} from '../data/designWorkshopRepository.js'
import {createGeneratedOriginalAccess} from '../data/designGeneratedOriginal.js'
import MarketingCreativeLibrary from './MarketingCreativeLibrary.jsx'

export default function ProjectCreativeLibrary({workspace,actorId,signal}) {
 const {project,engagement}=workspace
 const studio=useMemo(()=>designWorkshop.forOrganization(project.organization_id,{signal}),[project.organization_id,signal])
 const access=useMemo(()=>createGeneratedOriginalAccess({studio,organizationId:project.organization_id,userId:actorId,signal}),[studio,project.organization_id,actorId,signal])
 const [services,setServices]=useState([]),[serviceId,setServiceId]=useState(''),[error,setError]=useState('')
 useEffect(()=>{
  let active=true;setServices([]);setServiceId('');setError('')
  if(engagement?.project_id===project.id)studio.load(engagement.id).then(data=>{
   if(!active||signal?.aborted)return
   if(data.engagement?.id!==engagement.id||data.engagement?.organization_id!==project.organization_id)throw Error('Project scope changed')
   const eligible=(data.designServices||[]).filter(s=>s.status==='active'&&(Array.isArray(s.service_catalog)?s.service_catalog[0]:s.service_catalog)?.department_id==='design')
   setServices(eligible);if(eligible.length===1)setServiceId(eligible[0].id)
  }).catch(()=>{if(active)setError('Design library access is unavailable for this project.')})
  return()=>{active=false}
 },[studio,engagement?.id,engagement?.project_id,project.id,project.organization_id,signal])
 if(!engagement||engagement.project_id!==project.id)return <p>No linked project engagement.</p>
 return <section aria-label="Project Marketing creatives">
  <p>Discuss creative direction in this shared Branding chat. Use saved originals below to assemble and export. Video generation remains in the existing Design workspace; this chat does not submit a video request.</p>
  {error&&<p role="status">{error}</p>}
  {services.length>1&&<label>Design service<select value={serviceId} onChange={e=>setServiceId(e.target.value)}><option value="">Choose a service</option>{services.map(s=><option key={s.id} value={s.id}>{s.name||s.id}</option>)}</select></label>}
  <MarketingCreativeLibrary key={project.id+serviceId} studio={studio} access={access} organizationId={project.organization_id} projectId={project.id} engagementId={engagement.id} serviceId={serviceId} actorId={actorId} signal={signal}/>
 </section>
}
