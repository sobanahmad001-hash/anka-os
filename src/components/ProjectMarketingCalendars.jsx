import {useEffect,useMemo,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {createMarketingActivityRepository} from '../data/marketingActivityRepository.js'
import {activityCalendarView,isSavedCalendarEntry,outstandingCampaign} from '../data/marketingActivities.js'
import MarketingCalendar from './MarketingCalendar.jsx'
import MarketingDestinationPanel from './MarketingDestinationPanel.jsx'
import MarketingActivityEditor from './MarketingActivityEditor.jsx'
import ProjectMarketingResults from './ProjectMarketingResults.jsx'
import {Link} from 'react-router-dom'
import {campaignMilestones,marketingWorkSummary,MARKETING_VIEWS,MARKETING_CALENDARS,calendarChannel} from '../data/projectMarketingWorkspace.js'
import './marketingCalendars.css'
export default function ProjectMarketingCalendars(props){
 const {organizationId,engagement,actorId,signal}=props
 const scope=useMemo(()=>({organizationId,projectId:engagement.project_id,engagementId:engagement.id}),[organizationId,engagement.project_id,engagement.id])
 const repository=useMemo(()=>createMarketingActivityRepository(supabase,scope,signal),[scope,signal])
 const [state,setState]=useState(null),[revision,setRevision]=useState(0),[error,setError]=useState(''),[localChannel,setLocalChannel]=useState(calendarChannel(props.initialChannel)),[platform,setPlatform]=useState(''),[localCampaign,setLocalCampaign]=useState(''),[editing,setEditing]=useState(()=>{try{return sessionStorage.getItem(`anka:calendar-batch:${organizationId}:${engagement.project_id}:${engagement.id}:${actorId}`)?{}:null}catch{return null}}),[campaignDraft,setCampaignDraft]=useState(null),[busy,setBusy]=useState(false)
 const calendar = props.onChannel ? calendarChannel(props.initialChannel) : localChannel
 function selectChannel(id) {
  if (props.onChannel) props.onChannel(id)
  else setLocalChannel(id)
  setPlatform('')
 }
 const [saved,setSaved]=useState('')
 const requestedCampaign=props.workspaceMode?props.campaignId||'':localCampaign
 const campaign=state&&!state.campaigns.some(c=>c.id===requestedCampaign)?'':requestedCampaign
 function setCampaign(id){setLocalCampaign(id);props.onCampaign?.(id)}
 const campaignKey=`anka:calendar-campaign:${organizationId}:${engagement.project_id}:${actorId}`
 const [pending,setPending]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(campaignKey)||'null')}catch{return null}})
 useEffect(()=>{let alive=true;repository.load().then(x=>{if(alive)setState(x)}).catch(e=>{if(alive){setError(e.message);props.onAccessError?.(e)}});return()=>{alive=false}},[repository,revision])
 const selected=state?.campaigns.find(c=>c.id===campaign)
 const view=props.workspaceMode?(props.view||'overview'):'calendar'
 const [links,setLinks]=useState([]),[linkError,setLinkError]=useState(''),[destinations,setDestinations]=useState([]),[deliveryError,setDeliveryError]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('marketing_destination_summary',{p_org:organizationId,p_project:engagement.project_id,p_engagement:engagement.id}).then(({data,error})=>{if(active){setDestinations(error?[]:data||[]);setDeliveryError(error?'Delivery status could not be loaded.':'')}}).catch(()=>{if(active)setDeliveryError('Delivery status could not be loaded.')});return()=>{active=false}},[organizationId,engagement.project_id,engagement.id,revision])
 useEffect(()=>{let current=true;props.repository.load(engagement).then(snapshot=>{if(current){setLinks(snapshot.entries);setLinkError('')}}).catch(e=>{if(current)setLinkError(e.message)});return()=>{current=false}},[props.repository,engagement,revision])
 const defaults={channel:calendar==='all'?'content':calendar,platform:calendar==='social'?platform:'',campaign_id:campaign}
 const projected=useMemo(()=>({...props.repository,schedule:async input=>{const receipt=await props.repository.schedule(input);setRevision(x=>x+1);return receipt},load:async e=>{
  const snapshot=await props.repository.load(e)
  const entries=snapshot.entries.filter(x=>x.recordKind!=='campaign_plan_draft').map(entry=>{const a=state?.activities.find(x=>x.record_id===entry.recordId&&x.record_kind===entry.recordKind);const c=state?.campaigns.find(x=>x.id===a?.campaign_id);const delivery=destinations.find(d=>d.record_id===entry.recordId&&d.record_kind===entry.recordKind);return {...entry,delivery,externallyPublished:entry.externallyPublished||Number(delivery?.delivered)>0,canSchedule:state?.can_write&&!Number(delivery?.scheduled)&&!Number(delivery?.delivered),plannedDate:entry.endDate,endDate:entry.endDate,activityChannel:a?.channel||'',platform:a?.platform||'',campaignId:a?.campaign_id||entry.campaignId||'',campaignLabel:c?.name||entry.campaignLabel,draftDeadline:a?.draft_deadline,channels:a?.channel?[a.channel,...(a.platform?[a.platform]:[])]:entry.channels}})
  if((calendar==='all'||calendar==='email')&&!campaign){
   const {data,error}=await supabase.rpc('sales_email_campaign',{org:organizationId,op:'calendar',input:{project:scope.projectId}})
   if(error)throw error
   for(const item of data||[]){
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:snapshot.timezone||item.zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(item.due_at))
    entries.push({id:'sales-mail:'+item.id,recordId:item.id,recordKind:'sales_email_campaign',title:item.title,
      engagementId:e.id,plannedDate:date,startDate:date,endDate:date,activityChannel:'email',channels:['email'],
      ownerLabel:'Sales',calendarState:item.state==='accepted'?'completed':item.state==='cancelled'?'cancelled':'planned',
      canSchedule:false,href:'/sphere/sales?email_campaign='+encodeURIComponent(item.id)})
   }
  }
  return {...snapshot,entries:activityCalendarView(entries,{calendar,platform:calendar==='social'?platform:'',campaign})}
 }}),[props.repository,state,calendar,platform,campaign,destinations,organizationId,scope.projectId])
 function refresh(){setEditing(null);setCampaignDraft(null);setRevision(x=>x+1)}
 async function saveCampaign(){if(busy)return;setBusy(true);setError('');let request=pending
  try{if(!request){request={id:crypto.randomUUID(),input:campaignDraft};sessionStorage.setItem(campaignKey,JSON.stringify(request));setPending(request)}const result=await repository.campaign(request.id,request.input);sessionStorage.removeItem(campaignKey);if(signal?.aborted)return;setPending(null);setCampaign(result.campaign.id);refresh()}
  catch(e){if(!signal?.aborted){setError(e.message);if(['40001','42501','22023','23514'].includes(e.code)||[400,403,409,422].includes(e.status)){sessionStorage.removeItem(campaignKey);setPending(null)}}}finally{if(!signal?.aborted)setBusy(false)}
 }
 const campaignEntries=(state?.activities||[]).map(a=>({campaignId:a.campaign_id,calendarState:['done','completed'].includes(a.status)?'completed':a.status}))
 if(!state)return <section className="workspace-card p-5"><h2>Marketing</h2><p role={error?'alert':'status'}>{error||'Loading project Marketing…'}</p>{error&&<button onClick={()=>{setError('');setRevision(x=>x+1)}}>Retry loading Marketing</button>}{error&&props.onSetup&&<button onClick={props.onSetup}>Review project services</button>}</section>
 const visible=state.activities.filter(a=>!campaign||a.campaign_id===campaign)
 const deliveryActivity=state.activities.find(a=>a.record_kind===props.deliveryKind&&a.record_id===props.deliveryCard)
 const summary=marketingWorkSummary(visible)
 const cardHref=a=>`/sphere/workspace/items/${a.record_kind}/${a.record_id}`
 const activityList=<ul className="project-marketing-activity-list">{visible.map(a=><li key={a.record_kind+':'+a.record_id}><div><Link to={cardHref(a)}>{a.title}</Link><p>{a.channel||'Unclassified'}{a.platform?' · '+a.platform:''} · {a.publish_date||'Unscheduled'} · {a.status}</p></div><div className="calendar-actions">{(links.find(e=>e.recordId===a.record_id&&e.recordKind===a.record_kind)?.creativeLinks||[]).map(link=><Link key={link.id||link.version_id||link.href} to={link.href}>Open linked creative</Link>)}{state.can_write&&<button onClick={()=>setEditing({initial:{...a,key:a.key||`${a.record_kind}:${a.record_id}`},defaults})}>Edit activity</button>}</div></li>)}</ul>
 return <div className="project-marketing-calendars">
  <header><h2>{view==='calendar' ? MARKETING_CALENDARS.find(([id]) => id === calendar)[1] : 'Marketing'}</h2><p>{props.projectName?props.projectName+' · ':''}Plan and track each activity from its Work card.</p></header>
  {props.planningOnly&&<p>Planning only. Calendar entries stay inside this project and do not activate Marketing services.</p>}
  {saved&&!editing&&<p role="status">{saved}</p>}
  {props.workspaceMode&&!props.planningOnly&&<nav aria-label="Project Marketing views">{MARKETING_VIEWS.map(id=><button key={id} aria-pressed={view===id} onClick={()=>props.onView(id)}>{id[0].toUpperCase()+id.slice(1)}</button>)}</nav>}
  {view==='calendar'&&<>
  {props.deliveryCard&&<section className="workspace-card p-4"><h3>{deliveryActivity?.title||'Calendar entry unavailable'}</h3>{deliveryActivity && (isSavedCalendarEntry(deliveryActivity) ? <MarketingDestinationPanel key={deliveryActivity.record_kind+deliveryActivity.record_id} initialOpen organizationId={organizationId} projectId={scope.projectId} recordKind={deliveryActivity.record_kind} recordId={deliveryActivity.record_id} platform={deliveryActivity.platform} onChanged={()=>setRevision(n=>n+1)}/> : <>
    <p>This is a planning Work card. {deliveryActivity.publish_date?'Its Work due date is '+deliveryActivity.publish_date+'. ':''}Choose a channel and save a calendar entry to plan delivery.</p>
    <Link to={cardHref(deliveryActivity)}>Open original Work card</Link>
    {state.can_write&&<button type="button" onClick={()=>setEditing({initial:{...deliveryActivity,key:deliveryActivity.key||deliveryActivity.record_kind+':'+deliveryActivity.record_id},defaults})}>Set up calendar entry</button>}
  </>)}<button type="button" onClick={props.onCloseDelivery}>Back to calendar</button></section>}
  <nav aria-label="Marketing calendars">{MARKETING_CALENDARS.map(([id,title])=><button key={id} aria-pressed={calendar===id} onClick={()=>selectChannel(id)}>{title}</button>)}</nav>
  <div className="calendar-fields">{calendar==='social'&&<label>Social platform<select value={platform} onChange={e=>setPlatform(e.target.value)}><option value="">All platforms</option>{[...new Set(state.activities.filter(a=>a.channel==='social').map(a=>a.platform).filter(Boolean))].map(p=><option key={p}>{p}</option>)}</select></label>}<label>Campaign<select aria-label="Campaign" value={campaign} onChange={e=>setCampaign(e.target.value)}><option value="">All campaigns / standalone</option>{state.campaigns.map(c=><option key={c.id} value={c.id}>{c.name}{c.closed_at?' · Closed':''}</option>)}</select></label></div>
  </>}
  {props.workspaceMode&&view!=='calendar'&&view!=='results'&&<label>Campaign<select aria-label="Campaign" value={campaign} onChange={e=>setCampaign(e.target.value)}><option value="">All campaigns / standalone</option>{state.campaigns.map(c=><option key={c.id} value={c.id}>{c.name}{c.closed_at?' · Closed':''}</option>)}</select></label>}
  {selected&&<section><strong>{selected.name}</strong><p>{selected.starts_on||'No start date'} → {selected.ends_on||'No end date'} · {selected.closed_at?'Closed · history retained':'Open'} · {outstandingCampaign(campaignEntries,selected.id)} outstanding activities</p>{state.can_write&&<button onClick={()=>setCampaignDraft({id:selected.id,name:selected.name,starts_on:selected.starts_on||'',ends_on:selected.ends_on||'',status:selected.closed_at?'active':'completed',expected_updated_at:selected.updated_at})}>{selected.closed_at?'Review reopening campaign':'Review closing campaign'}</button>}</section>}
  {state.can_write?<div className="calendar-actions">{!editing&&<><button disabled={Boolean(selected?.closed_at)} onClick={()=>setEditing({defaults})}>+ Add entry</button><button disabled={Boolean(selected?.closed_at)} onClick={()=>setEditing({defaults,mode:'upload'})}>Import Excel or CSV</button></>}<button onClick={()=>setCampaignDraft({name:'',starts_on:'',ends_on:'',status:'planned'})}>New campaign</button>{selected&&<button onClick={()=>setCampaignDraft({id:selected.id,name:selected.name,starts_on:selected.starts_on||'',ends_on:selected.ends_on||'',status:selected.closed_at?'completed':selected.status==='active'?'active':'planned',expected_updated_at:selected.updated_at})}>Edit campaign dates</button>}</div>:<p>Read-only calendar access.</p>}
  {props.workspaceMode&&!editing&&state.can_write&&<button disabled={Boolean(selected?.closed_at)} onClick={()=>setEditing({defaults,mode:'chat'})}>Plan with Marketing chat</button>}
  {props.workspaceMode&&view==='overview'&&<section aria-label="Marketing overview"><div className="project-marketing-metrics">{Object.entries(summary).map(([label,count])=><div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div>{!state.activities.length?<div className="project-marketing-first-run"><h3>Plan your first campaign</h3><p>Create a campaign, then add a blog, reel and email—or import an existing plan. Review the proposed cards and dates before saving.</p>{!state.can_write&&<p>Ask an authorized Marketing owner to add the first plan. Existing work will appear here when available.</p>}</div>:<><h3>Project activity</h3>{activityList}</>}{props.onSetup&&<button onClick={props.onSetup}>Review services & delivery scope</button>}</section>}
  {props.workspaceMode&&view==='campaigns'&&<section aria-label="Marketing campaigns">{!state.campaigns.length&&<p>No campaigns yet. Create a named campaign to group content, social and email work.</p>}{!selected?<div className="project-marketing-campaign-grid">{state.campaigns.map(c=><button key={c.id} onClick={()=>setCampaign(c.id)}><strong>{c.name}</strong><span>{c.starts_on||'Start not set'} → {c.ends_on||'End not set'}</span><span>{c.closed_at?'Closed · history retained':'Open'} · {outstandingCampaign(campaignEntries,c.id)} outstanding</span></button>)}</div>:<><h3>Campaign milestones</h3><p>These dates come from the campaign and its original Work cards. Planned publication is not a delivery receipt.</p><ol>{campaignMilestones(selected,state.activities).map(m=><li key={m.id}><time>{m.date}</time> · {m.card?<Link to={cardHref(m.card)}>{m.label}</Link>:m.label}</li>)}</ol><h3>Campaign activities</h3>{activityList}{!visible.length&&<p>No activities are linked to this campaign yet.</p>}</>}</section>}
  {props.workspaceMode&&view==='results'&&<ProjectMarketingResults organizationId={organizationId} engagement={engagement} signal={signal}/>}
  {deliveryError&&<p role="status">{deliveryError}</p>}
  {linkError&&<p role="alert">Creative links could not be verified: {linkError}</p>}
  {(campaignDraft||pending)&&<section className="marketing-activity-editor"><h3>Review campaign</h3><p>Closing retains every card and its history. Outstanding work stays visible.</p>{['name','starts_on','ends_on'].map(k=><label key={k}>{k.replaceAll('_',' ')}<input disabled={busy||Boolean(pending)} type={k==='name'?'text':'date'} value={(pending?.input||campaignDraft)[k]||''} onChange={e=>setCampaignDraft(d=>({...d,[k]:e.target.value}))}/></label>)}<p>Result: {(pending?.input||campaignDraft).status}</p><button disabled={busy||!(pending?.input||campaignDraft).name} onClick={saveCampaign}>{pending?'Retry exact campaign save':'Confirm campaign'}</button><button disabled={busy||Boolean(pending)} onClick={()=>setCampaignDraft(null)}>Cancel</button></section>}
  {editing&&<MarketingActivityEditor key={scope.projectId} scope={scope} actorId={actorId} signal={signal} state={state} repository={repository} defaults={editing.defaults||defaults} initial={editing.initial} initialMode={editing.mode} onSaved={count=>{setSaved(count?`${count} ${count===1?'entry':'entries'} saved to Work.`:'Already up to date. No entries added.');refresh()}} onClose={()=>{setEditing(null);setSaved('')}}/>}
  {error&&<p role="alert">{error}</p>}
  {view==='calendar'&&<MarketingCalendar {...props} repository={projected} onCreate={state.can_write&&!selected?.closed_at?day=>setEditing({defaults:{...defaults,publish_date:day}}):null} onEdit={state.can_write?entry=>{const a=state.activities.find(x=>x.record_id===entry.recordId&&x.record_kind===entry.recordKind);if(a)setEditing({initial:{...a,key:a.key||`${a.record_kind}:${a.record_id}`},defaults})}:null}/>}
 </div>
}
