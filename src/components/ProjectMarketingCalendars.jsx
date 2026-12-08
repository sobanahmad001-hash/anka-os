import {useEffect,useMemo,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {createMarketingActivityRepository} from '../data/marketingActivityRepository.js'
import {activityCalendarView,outstandingCampaign} from '../data/marketingActivities.js'
import MarketingCalendar from './MarketingCalendar.jsx'
import MarketingActivityEditor from './MarketingActivityEditor.jsx'
import './marketingCalendars.css'
export default function ProjectMarketingCalendars(props){
 const {organizationId,engagement,actorId,signal}=props
 const scope=useMemo(()=>({organizationId,projectId:engagement.project_id,engagementId:engagement.id}),[organizationId,engagement.project_id,engagement.id])
 const repository=useMemo(()=>createMarketingActivityRepository(supabase,scope,signal),[scope,signal])
 const [state,setState]=useState(null),[revision,setRevision]=useState(0),[error,setError]=useState(''),[calendar,setCalendar]=useState('all'),[platform,setPlatform]=useState(''),[campaign,setCampaign]=useState(''),[editing,setEditing]=useState(()=>{try{return sessionStorage.getItem(`anka:calendar-batch:${organizationId}:${engagement.project_id}:${engagement.id}:${actorId}`)?{}:null}catch{return null}}),[campaignDraft,setCampaignDraft]=useState(null),[busy,setBusy]=useState(false)
 const campaignKey=`anka:calendar-campaign:${organizationId}:${engagement.project_id}:${actorId}`
 const [pending,setPending]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(campaignKey)||'null')}catch{return null}})
 useEffect(()=>{let alive=true;repository.load().then(x=>{if(alive)setState(x)}).catch(e=>{if(alive){setError(e.message);props.onAccessError?.(e)}});return()=>{alive=false}},[repository,revision])
 const selected=state?.campaigns.find(c=>c.id===campaign)
 const defaults={channel:calendar==='all'?'content':calendar,platform,campaign_id:campaign}
 const projected=useMemo(()=>({...props.repository,schedule:async input=>{const receipt=await props.repository.schedule(input);setRevision(x=>x+1);return receipt},load:async e=>{
  const snapshot=await props.repository.load(e)
  const entries=snapshot.entries.filter(x=>x.recordKind!=='campaign_plan_draft').map(entry=>{const a=state?.activities.find(x=>x.record_id===entry.recordId&&x.record_kind===entry.recordKind);const c=state?.campaigns.find(x=>x.id===a?.campaign_id);return {...entry,canSchedule:state?.can_write,plannedDate:entry.endDate,endDate:entry.endDate,activityChannel:a?.channel||'',platform:a?.platform||'',campaignId:a?.campaign_id||entry.campaignId||'',campaignLabel:c?.name||entry.campaignLabel,draftDeadline:a?.draft_deadline,channels:a?.channel?[a.channel,...(a.platform?[a.platform]:[])]:entry.channels}})
  return {...snapshot,entries:activityCalendarView(entries,{calendar,platform,campaign})}
 }}),[props.repository,state,calendar,platform,campaign])
 function refresh(){setEditing(null);setCampaignDraft(null);setRevision(x=>x+1)}
 async function saveCampaign(){if(busy)return;setBusy(true);setError('');let request=pending
  try{if(!request){request={id:crypto.randomUUID(),input:campaignDraft};sessionStorage.setItem(campaignKey,JSON.stringify(request));setPending(request)}const result=await repository.campaign(request.id,request.input);sessionStorage.removeItem(campaignKey);if(signal?.aborted)return;setPending(null);setCampaign(result.campaign.id);refresh()}
  catch(e){if(!signal?.aborted){setError(e.message);if(['40001','42501','22023','23514'].includes(e.code)||[400,403,409,422].includes(e.status)){sessionStorage.removeItem(campaignKey);setPending(null)}}}finally{if(!signal?.aborted)setBusy(false)}
 }
 const campaignEntries=(state?.activities||[]).map(a=>({campaignId:a.campaign_id,calendarState:['done','completed'].includes(a.status)?'completed':a.status}))
 if(!state)return <div role={error?'alert':'status'}>{error||'Loading project calendars…'}</div>
 return <div className="project-marketing-calendars">
  <header><h2>Calendars</h2><p>All activity, channel views and campaigns share the same Work cards. Paid campaigns stay in Ad campaign tracking.</p></header>
  <nav aria-label="Marketing calendars">{[['all','All activity'],['content','Content'],['social','Social media'],['email','Email']].map(([id,title])=><button key={id} aria-pressed={calendar===id} onClick={()=>{setCalendar(id);setPlatform('')}}>{title}</button>)}</nav>
  <div className="calendar-fields">{calendar==='social'&&<label>Social platform<select value={platform} onChange={e=>setPlatform(e.target.value)}><option value="">All platforms</option>{[...new Set(state.activities.filter(a=>a.channel==='social').map(a=>a.platform).filter(Boolean))].map(p=><option key={p}>{p}</option>)}</select></label>}<label>Campaign<select aria-label="Campaign" value={campaign} onChange={e=>setCampaign(e.target.value)}><option value="">All campaigns / standalone</option>{state.campaigns.map(c=><option key={c.id} value={c.id}>{c.name}{c.closed_at?' · Closed':''}</option>)}</select></label></div>
  {selected&&<section><strong>{selected.name}</strong><p>{selected.starts_on||'No start date'} → {selected.ends_on||'No end date'} · {selected.closed_at?'Closed · history retained':'Open'} · {outstandingCampaign(campaignEntries,selected.id)} outstanding activities</p>{state.can_write&&<button onClick={()=>setCampaignDraft({id:selected.id,name:selected.name,starts_on:selected.starts_on||'',ends_on:selected.ends_on||'',status:selected.closed_at?'active':'completed',expected_updated_at:selected.updated_at})}>{selected.closed_at?'Review reopening campaign':'Review closing campaign'}</button>}</section>}
  {state.can_write?<div className="calendar-actions"><button disabled={Boolean(selected?.closed_at)} onClick={()=>setEditing({defaults})}>Add activity / import / chat plan</button><button onClick={()=>setCampaignDraft({name:'',starts_on:'',ends_on:'',status:'planned'})}>New campaign</button>{selected&&<button onClick={()=>setCampaignDraft({id:selected.id,name:selected.name,starts_on:selected.starts_on||'',ends_on:selected.ends_on||'',status:selected.closed_at?'completed':selected.status==='active'?'active':'planned',expected_updated_at:selected.updated_at})}>Edit campaign dates</button>}</div>:<p>Read-only calendar access.</p>}
  {(campaignDraft||pending)&&<section className="marketing-activity-editor"><h3>Review campaign</h3><p>Closing retains every card and its history. Outstanding work stays visible.</p>{['name','starts_on','ends_on'].map(k=><label key={k}>{k.replaceAll('_',' ')}<input disabled={busy||Boolean(pending)} type={k==='name'?'text':'date'} value={(pending?.input||campaignDraft)[k]||''} onChange={e=>setCampaignDraft(d=>({...d,[k]:e.target.value}))}/></label>)}<p>Result: {(pending?.input||campaignDraft).status}</p><button disabled={busy||!(pending?.input||campaignDraft).name} onClick={saveCampaign}>{pending?'Retry exact campaign save':'Confirm campaign'}</button><button disabled={busy||Boolean(pending)} onClick={()=>setCampaignDraft(null)}>Cancel</button></section>}
  {editing&&<MarketingActivityEditor key={scope.projectId} scope={scope} actorId={actorId} signal={signal} state={state} repository={repository} defaults={editing.defaults||defaults} initial={editing.initial} onSaved={refresh} onClose={()=>setEditing(null)}/>}
  {error&&<p role="alert">{error}</p>}
  <MarketingCalendar {...props} repository={projected} onCreate={state.can_write&&!selected?.closed_at?day=>setEditing({defaults:{...defaults,publish_date:day}}):null} onEdit={state.can_write?entry=>{const a=state.activities.find(x=>x.record_id===entry.recordId&&x.record_kind===entry.recordKind);if(a)setEditing({initial:{...a,key:a.key||`${a.record_kind}:${a.record_id}`},defaults})}:null}/>
 </div>
}
