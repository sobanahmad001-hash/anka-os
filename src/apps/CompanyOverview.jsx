import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {readCompany,handoffRows} from '../data/companyOverview'
import {showTime} from '../data/ownerWorkshop'
import './companyOverview.css'

function time(stamp){return stamp?showTime(stamp,'Asia/Karachi')+' PKT':'No update'}
function Source({name,info}){
 return <div className="co-source"><b>{name}</b>
 <span data-current={info.online}>{info.online?'Connected':'Check connection'}</span>
 <small>Last update · {time(info.last)}</small></div>
}
export default function CompanyOverview({org,s,go,section='Company',issues=[]}){
 const [result,set]=useState(null),[retry,refresh]=useState(0)
 useEffect(()=>{
  const abort=new AbortController()
  let latest
  async function read(){
   const request=new AbortController()
   latest?.abort()
   latest=request
   const limit=setTimeout(()=>request.abort(),12000)
   try{
    const data=await readCompany(supabase,org,request.signal)
    if(latest===request&&!abort.signal.aborted)set({org,data})
   }catch{
    if(latest===request&&!abort.signal.aborted)set({org,error:true})
   }finally{clearTimeout(limit)}
  }
  read()
  const timer=setInterval(read,60000)
  return ()=>{abort.abort();latest?.abort();clearInterval(timer)}
 },[org,retry])
 const data=result?.org===org&&result.data
 const all=section==='Company',hr=all||section==='People',eng=all||section==='Diversify'
 const won=handoffRows(s.deals)
 return <section className="ow-home co-view" aria-label="Company overview">
 <div className="co-top"><div><small>ANKA OS　/　READ ONLY</small><h2>{all?'Company overview':section}</h2></div>
 <button className="ow-link" onClick={()=>go({type:'Today'})}>Back to today</button></div>
 {all&&<>
 <div className="co-metrics">
 <button onClick={()=>go({type:'Sales'})}><small>Sales</small><b>{s.summary?s.deals.length:'—'}</b><span>{s.summary?'Opportunities':'Unavailable'} →</span></button>
 <button onClick={()=>go({type:'Sphere'})}><small>Sphere</small><b>{s.plans.length||(!issues.length?'0':'—')}</b><span>Projects loaded →</span></button>
 <button onClick={()=>go({type:'People'})}><small>People</small><b>{data?data.hr.linked:'—'}</b><span>Linked accounts →</span></button>
 <button onClick={()=>go({type:'Diversify'})}><small>Diversify</small><b>{data?data.tasks.length:'—'}</b><span>Linked tasks →</span></button>
 </div>
 <h3>Delivery handoffs</h3>
 {!s.summary?<p>Sales unavailable. Check the Sales workspace.</p>:!won.length?<p>No won deals in this view.</p>:won.map(r=>
  <button className="ow-row" key={r.id} onClick={()=>go({type:'deal',id:r.id})}><b>{r.title}</b><span>{r.state} →</span></button>)}
 <small>Sales and Sphere checked at {time(s.brief.checked)}</small>
 </>}
 {!data?(result?.org===org&&result.error?<div role="alert" className="ow-note">People and Diversify unavailable. <button className="ow-link" onClick={()=>refresh(n=>n+1)}>Try again</button></div>:<p role="status">Checking People and Diversify…</p>):<>
 {hr&&<article><Source name="People" info={data.hr}/>
 {!data.hr.linked?<p>No verified HRM accounts. Availability is unknown.</p>:<>
 <p>{data.hr.current} active and current of {data.hr.linked} linked accounts.</p>
 {data.hr.online&&data.hr.current>0&&<p>Available {data.coverage.available} · Partial day {data.coverage.partial} · Away {data.coverage.away}</p>}</>}
 <Link className="ow-link" to="/users?view=people">People and access →</Link></article>}
 {eng&&<article><Source name="Diversify" info={data.engineering}/>
 {!data.tasks.length?<p>No engineering tasks linked to delivery yet.</p>:data.tasks.map((r,i)=>
 <div className="co-task" key={i}><b>{r.title}</b><span>Delivery · {r.stage}</span><span>Engineering · {r.status}</span><small>{time(r.at)}</small></div>)}
 <p>{data.engineering.current} active and current of {data.engineering.linked} linked accounts. Task status alone does not confirm a release.</p>
 <a className="ow-link" href="https://anka-diversify-os-production.up.railway.app/" target="_blank" rel="noreferrer">Engineering workspace ↗</a></article>}
 <small>Connections checked at {time(data.at)} · Updates older than 20 minutes require verification.</small>
 </>}
 </section>
}
