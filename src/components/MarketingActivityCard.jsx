import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {brandGuidelinePath} from '../data/brandGuidelineContext.js'
import MarketingLandingPage from './MarketingLandingPage.jsx'
import MarketingDestinationPanel from './MarketingDestinationPanel.jsx'
import {projectCalendarHref} from '../data/marketingDestinationDelivery.js'
import {supabase} from '../lib/supabase.js'
export default function MarketingActivityCard({organizationId,projectId,recordKind,recordId,signal,onBriefSaved}){
 const [data,setData]=useState(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;setData(null);setError('');let q=supabase.rpc('marketing_activity_card_state',{p_org:organizationId,p_project:projectId,p_kind:recordKind,p_card:recordId});if(signal)q=q.abortSignal(signal);q.then(({data,error})=>{if(!active)return;if(error)setError(error.message);else if(data&&(data.organization_id!==organizationId||data.project_id!==projectId||data.record_id!==recordId||data.record_kind!==recordKind))setError('Calendar card scope changed');else setData(data)});return()=>{active=false}},[organizationId,projectId,recordKind,recordId,signal])
 if(error)return <p role="alert">Calendar details unavailable: {error}</p>
 if(!data)return null
 return <section className="workspace-card p-4">
  <h3>Marketing calendar</h3>
  <p>{data.channel}{data.platform?` · ${data.platform}`:''}{data.campaign_name?` · ${data.campaign_name}`:''}</p>
  <p>Draft deadline: {data.draft_deadline||'Not set'}. The Work card due date is the planned publish/send date.</p>
  <Link className="workspace-button" to={brandGuidelinePath(projectId,'marketing',{recordKind,recordId})}>Open marketing brand guidelines</Link>
  <MarketingLandingPage key={[organizationId,projectId,recordKind,recordId].join(':')} {...{organizationId,projectId,recordKind,recordId}}/>
  <MarketingDestinationPanel channel={data.channel} key={'delivery:'+recordId} {...{organizationId,projectId,recordKind,recordId}} platform={data.platform} onBriefSaved={onBriefSaved}/>
  <Link to={projectCalendarHref(projectId,recordKind,recordId)}>Open this activity in the calendar</Link>
 </section>
}
