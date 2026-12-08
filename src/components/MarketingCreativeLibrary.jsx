import {useEffect,useRef,useState} from 'react'
import {CREATIVE_FORMATS,creativeOutputType,scopedCreativeRows} from '../data/marketingCreativeLibrary.js'
import DesignGeneratedMediaResult from './DesignGeneratedMediaResult.jsx'
import CreativeAssembly from './CreativeAssembly.jsx'
import ReelAssembly from './ReelAssembly.jsx'
import {supabase} from '../lib/supabase.js'

export default function MarketingCreativeLibrary({studio,access,organizationId,projectId,engagementId,serviceId,actorId,signal,onOpenOutput,canEdit=true}) {
 const [rows,setRows]=useState([]),[format,setFormat]=useState('all'),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[cursor,setCursor]=useState(null)
 const epoch=useRef(0),flight=useRef(null)
 const [campaigns,setCampaigns]=useState([]),[campaignId,setCampaignId]=useState(''),[saved,setSaved]=useState([])
 const scope=JSON.stringify([organizationId,engagementId,serviceId])
 useEffect(()=>{epoch.current++;flight.current=null;setRows([]);setCampaigns([]);setCampaignId('');setSaved([]);setCursor(null);setNotice('');setBusy(false);const abort=()=>{epoch.current++;setRows([]);setCursor(null)};signal?.addEventListener('abort',abort,{once:true});return()=>{epoch.current++;signal?.removeEventListener('abort',abort)}},[scope,signal])
 async function load(more=false){
  if(flight.current||signal?.aborted||!serviceId)return
  const token={epoch:epoch.current};flight.current=token;setBusy(true);setNotice('')
  try{
   const result=await studio.listMediaGenerations({context:{kind:'engagement',id:engagementId,service_id:serviceId},...(more&&cursor?{before_created_at:cursor.created_at,before_id:cursor.id}:{})})
   if(token.epoch!==epoch.current||signal?.aborted)return
   const checked=scopedCreativeRows(result.items,{organizationId,engagementId,serviceId})
   setRows(old=>scopedCreativeRows(more?[...old,...checked]:checked,{organizationId,engagementId,serviceId}));setCursor(result.next)
   if(projectId&&!more){
    const [campaignResult,compositionResult]=await Promise.all([supabase.from('marketing_campaigns').select('id,name,organization_id,engagement_id').eq('organization_id',organizationId).eq('engagement_id',engagementId).limit(100),supabase.rpc('list_marketing_creative_compositions',{p_org:organizationId,p_project:projectId})])
    if(token.epoch!==epoch.current||signal?.aborted)return
    if(campaignResult.error||compositionResult.error)throw Error('Composition access unavailable')
    setCampaigns(campaignResult.data);setSaved(compositionResult.data.filter(item=>item.engagement_id===engagementId&&item.service_id===serviceId))
   }
  }catch{if(token.epoch===epoch.current){setRows([]);setCursor(null);setNotice('Could not verify this project’s creative library. Reload to try again.')}}
  finally{if(flight.current===token){flight.current=null;setBusy(false)}}
 }
 const saveComposition=async value=>{
   const turn=epoch.current
   const {data,error}=await supabase.rpc('save_marketing_creative_composition',{p_org:organizationId,p_project:projectId,p_engagement:engagementId,p_service:serviceId,p_campaign:campaignId,p_request:value.requestId,p_title:value.title,p_format:value.format,p_frames:value.frames,p_delay:value.delay})
   if(turn!==epoch.current||signal?.aborted)throw Error('Project changed')
   if(error)throw Error(error.message)
   if(data.id!==value.requestId||data.campaign_id!==campaignId||data.project_id!==projectId)throw Error('Saved composition identity changed')
   setSaved(old=>[data,...old.filter(item=>item.id!==data.id)])
  }
 if(signal?.aborted)return null
 return <section aria-label="Marketing creative library">
  <h2>Creative library</h2><p>Branding &amp; Design creates the assets. Marketing retains strategy, goals and dates.</p>
  <label>Format <select value={format} onChange={event=>setFormat(event.target.value)}><option value="all">All formats</option>{CREATIVE_FORMATS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
  {CREATIVE_FORMATS.filter(item=>format==='all'||format===item.id).map(item=><p key={item.id}><strong>{item.label}:</strong> {item.availability}</p>)}
  <button type="button" disabled={busy||!serviceId} onClick={()=>load()}>Reload saved creatives</button>
  {!serviceId&&<p>Select a project Design service to load its originals.</p>}
  {notice&&<p role="status">{notice}</p>}{busy&&<p role="status">Loading saved originals…</p>}
  {rows.filter(row=>format==='all'||creativeOutputType(row)===format).map(job=><DesignGeneratedMediaResult key={job.id} job={job} access={access} organizationId={organizationId} signal={signal} onOpenOutput={onOpenOutput}/>)}
  {!busy&&!rows.length&&<p>No originals loaded. Loading or reopening does not submit a generation request.</p>}
  {cursor&&<button type="button" disabled={busy} onClick={()=>load(true)}>Load older creatives</button>}
  <label>Linked Marketing campaign <select value={campaignId} disabled={busy} onChange={event=>setCampaignId(event.target.value)}><option value="">Choose one existing campaign</option>{campaigns.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
  <p>Saving a creative does not change campaign strategy, goals, dates or launch status.</p>
  <CreativeAssembly key={`${scope}:${campaignId}`} recoveryKey={actorId?['anka:creative-composition:v1',actorId,organizationId,projectId,engagementId,serviceId,campaignId].join(':'):null} jobs={rows} access={access} signal={signal} saved={saved.filter(item=>item.campaign_id===campaignId&&item.format!=='reel')} onSave={canEdit&&campaignId?saveComposition:null}/>
  <ReelAssembly key={`reel:${scope}:${campaignId}`} recoveryKey={actorId?[actorId,organizationId,projectId,engagementId,serviceId,campaignId].join(':'):null} jobs={rows} access={access} signal={signal} saved={saved.filter(item=>item.campaign_id===campaignId)} onSave={campaignId?saveComposition:null}/>
 </section>
}
