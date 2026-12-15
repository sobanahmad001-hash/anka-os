import {useEffect,useState} from 'react'
import {projectSources} from '../data/reportingReadiness.js'
import {supabase} from '../lib/supabase.js'
import {Link} from 'react-router-dom'
import {loadMarketingConnectionReadiness} from '../data/marketingConnectionReadinessRepository.js'

export default function ProjectMarketingResults({organizationId,engagement,signal}){
 const [sources,setSources]=useState(null),[error,setError]=useState('')
 useEffect(()=>{let current=true;setSources(null);setError('')
  if(!engagement.brand_id){setSources([]);return()=>{current=false}}
  async function load(){
    const rows=await loadMarketingConnectionReadiness({organizationId,brand:{id:engagement.brand_id,organization_id:organizationId},signal})
    const result=engagement.project_id?await supabase.rpc('sphere_results',{p_project:engagement.project_id,p_action:'health'}):null
    if(!current)return
    if(result?.error&&result.error.code!=='42501')throw Error('Project reporting health could not be checked.')
    setSources(projectSources(rows,{id:engagement.id,brand_id:engagement.brand_id},result?.data||[]))
  }
  load().catch(e=>{if(current)setError(e.message)})
  return()=>{current=false}
 },[organizationId,engagement.id,engagement.brand_id,engagement.project_id,signal])
 return <section aria-label="Marketing results"><h3>Results & evidence</h3><p>Planned and completed work are delivery status, not proof of audience reach, leads or revenue.</p>
 {error?<p role="alert">Results sources unavailable: {error}</p>:sources===null?<p role="status">Checking saved reporting sources…</p>:!sources.length?<p>No verified reporting source is available for this project. Connect and verify a source before reporting performance.</p>:<ul>{sources.map((r,i)=><li key={r.id||i}><strong>{r.providerLabel||r.provider}</strong> · {(r.state||'Unknown availability').replaceAll('_',' ')}<br/>Last verified read: {r.lastSuccessfulRead||'Not available'} · {r.accountLabel||'No verified account label'}{r.freshUntil&&' · Fresh until '+r.freshUntil}{r.advice&&<p>{r.advice}</p>}</li>)}</ul>}
 <p>Campaign-attributed performance is unavailable in this overview. Open saved reports to inspect their exact evidence, reporting period and freshness.</p>
 <div className="calendar-actions"><Link to={`/sphere/marketing/studio?engagement=${engagement.id}&tab=reports`}>Open saved reports</Link><Link to={`/sphere/marketing/studio?engagement=${engagement.id}&tab=connections`}>Review source connections</Link></div>
 </section>
}
