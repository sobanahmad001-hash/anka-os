import {useMemo} from 'react'
import {useSearchParams} from 'react-router-dom'
import ProjectMarketingCalendars from './ProjectMarketingCalendars.jsx'
import {createMarketingCalendarRepository} from '../data/marketingCalendarRepository.js'
import {projectMarketingAccess,MARKETING_VIEWS} from '../data/projectMarketingWorkspace.js'

export default function ProjectMarketingWorkspace({workspace,actorId,signal,scopeRevision,onSetup,onAccessError}){
 const [params,setParams]=useSearchParams()
 const access=projectMarketingAccess(workspace)
 const repository=useMemo(()=>createMarketingCalendarRepository(workspace.project.organization_id,{signal}),[workspace.project.organization_id,signal])
 const view=MARKETING_VIEWS.includes(params.get('marketingView'))?params.get('marketingView'):'overview'
 function navigate(next){const search=new URLSearchParams(params);search.set('marketingView',next);setParams(search)}
 function selectCalendar(channel) {
  const search = new URLSearchParams(params)
  search.set('marketingView', 'calendar')
  search.set('calendarChannel', channel)
  setParams(search)
 }
 function campaign(id){const search=new URLSearchParams(params);if(id)search.set('marketingCampaign',id);else search.delete('marketingCampaign');setParams(search)}
 function closeDelivery(){const search=new URLSearchParams(params);search.delete('deliveryCard');search.delete('deliveryKind');setParams(search)}
 if(!access.ready&&!(view==='calendar'&&workspace.engagement?.id&&!workspace.project.archived_at))return <section className="workspace-card p-5" aria-label="Project Marketing"><h2>Marketing</h2><p>{access.message}</p>{workspace.engagement?.id&&!workspace.project.archived_at&&<button className="workspace-button" onClick={()=>navigate('calendar')}>Open planning calendar</button>}<p>Campaigns, calendars and results will use this project's existing Work cards.</p><button className="workspace-button mt-4" onClick={onSetup}>Review project services</button></section>
 return <ProjectMarketingCalendars onChannel={selectCalendar} initialChannel={params.get('calendarChannel')} deliveryKind={params.get('deliveryKind')} deliveryCard={params.get('deliveryCard')} onCloseDelivery={closeDelivery} planningOnly={!access.ready} key={`${workspace.project.id}:${actorId}:${scopeRevision}`} organizationId={workspace.project.organization_id} engagement={workspace.engagement} actorId={actorId} signal={signal} scopeRevision={scopeRevision} repository={repository} onAccessError={onAccessError} workspaceMode view={view} onView={navigate} campaignId={params.get('marketingCampaign')||''} onCampaign={campaign} projectName={workspace.project.name} onSetup={onSetup}/>
}
