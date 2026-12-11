import {useRef,useState} from 'react'

const codes='AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
const names='Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming'.split('|')
const label=c=>[c.industry,c.city,names[codes.indexOf(c.state)]].filter(Boolean).join(' · ')
export default function SalesApify({org,invoke,onImport}) {
  return <Search key={org} org={org} invoke={invoke} onImport={onImport}/>
}
function Search({org,invoke,onImport}) {
  const storage='sales-apify-request-'+org
  const token=useRef(null)
  const lock=useRef(false)
  const [busy,setBusy]=useState(false)
  const [message,say]=useState('')
  const [criteria,set]=useState({industry:'HVAC',state:'',city:'',limit:100})
  const [review,confirm]=useState(false)
  const [request,remember]=useState(()=>{try{return localStorage.getItem(storage)||''}catch{return ''}})
  const [result,show]=useState(null)
  const [saved,mark]=useState(false)
  const items=result?.items||[]
  const finished=['SUCCEEDED','FAILED','TIMED-OUT','ABORTED'].includes(result?.status)
  function keep(id){
    remember(id)
    try{if(id)localStorage.setItem(storage,id);else localStorage.removeItem(storage)}catch{/* server retains the request */}
  }
  async function action(fn,error){
    if(lock.current)return
    lock.current=true;setBusy(true);say('')
    try{await fn()}catch{say(error)}finally{lock.current=false;setBusy(false)}
  }
  function change(key,value){set({...criteria,[key]:value});confirm(false)}
  function start(){
    const id=crypto.randomUUID()
    keep(id);confirm(false)
    return action(async()=>{
      const r=await invoke('apify_start',{criteria,request_id:id})
      show({...r,criteria});say('Search submitted. Check results here when ready.')
    },'Start unconfirmed. Check the existing request and Apify Runs before starting another search.')
  }
  function check(){
    return action(async()=>{
      const r=await invoke('apify_read',{request_id:request})
      show(old=>({...old,...r}))
      say(r.status==='SUCCEEDED'?'Review the results before saving.':'Search status: '+r.status)
    },'Could not retrieve this request. Check the connection and Apify Runs. No new search was started.')
  }
  const grid={display:'grid',gap:'12px',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 175px),1fr))'}
  const field={display:'grid',gap:5,minWidth:0}
  return <section aria-label="Find businesses" style={{display:'grid',gap:14,padding:16,border:'1px solid #8886',borderRadius:14,minWidth:0}}>
    <header><h3>Find businesses</h3><p>Search US listings with Apify. Review the results before assigning anyone.</p></header>
    <details><summary>Connect Apify</summary>
      <p>Use a dedicated <a href="https://console.apify.com/settings/integrations" target="_blank" rel="noreferrer">Apify token</a> with List runs for Google Maps Scraper. Starting searches and reading results also require Run and dataset access.</p>
      <label style={field}>API token<input type="password" ref={token} autoComplete="off" disabled={busy}/></label>
      <button type="button" disabled={busy} onClick={()=>action(async()=>{
        const value=token.current.value.trim()
        if(!value)return say('Enter your Apify token.')
        token.current.value=''
        try{await invoke('apify_connect',{token:value})}
        catch(e){return say(e.message||'Apify connection not confirmed.')}
        say('Apify connected. No search was started.')
      },'Apify connection not confirmed.')}>Verify and save token</button>
    </details>
    {!request&&<button disabled={busy} type="button" onClick={()=>action(async()=>{
      const {request_id}=await invoke('apify_pilot',{})
      keep(request_id);say('Existing Austin pilot linked. Check results to review the original listings.')
    },'Connect the pilot Apify account first.')}>Open existing Austin pilot · no new search</button>}
    {!request?<div style={{display:'grid',gap:12}}>
      <div style={grid}>
        <label style={field}>Industry<select value={criteria.industry} onChange={e=>change('industry',e.target.value)}><option>HVAC</option><option>U.S. Real Estate</option></select></label>
        <label style={field}>State or district<select value={criteria.state} onChange={e=>change('state',e.target.value)}><option value="">Choose a state</option>{codes.map((code,i)=><option key={code} value={code}>{names[i]}</option>)}</select></label>
        <label style={field}>City (optional)<input value={criteria.city} maxLength={80} placeholder="Entire state" onChange={e=>change('city',e.target.value)}/></label>
        <label style={field}>Listing limit<input type="number" min="1" max="1000" value={criteria.limit||''} onChange={e=>change('limit',Number(e.target.value))}/></label>
      </div>
      {review?<div><strong>{label(criteria)}</strong><p>Up to {criteria.limit} listings including public website contacts. Maximum Apify usage USD {(criteria.limit*0.006).toFixed(3)}. No Hunter lookups.</p>
        <button type="button" disabled={busy} onClick={start}>Confirm and start search</button> <button type="button" onClick={()=>confirm(false)}>Cancel</button></div>:
        <button type="button" disabled={busy||!criteria.state||!Number.isInteger(criteria.limit)||criteria.limit<1||criteria.limit>1000} onClick={()=>confirm(true)}>Review search</button>}
    </div>:<div style={{display:'grid',gap:10}}>
      <strong>{result?.criteria?label(result.criteria):'Saved search'}</strong>
      <small style={{overflowWrap:'anywhere'}}>Request {request}</small>
      {!saved&&<button type="button" disabled={busy} onClick={check}>Check results</button>}
      {result?.cost!=null&&<p>Apify usage USD {Number(result.cost).toFixed(3)}</p>}
      {items.length>0&&<><p>{items.length} listings · {items.filter(x=>x.review_group==='Hold').length} on hold · {result.skipped||0} incomplete</p>
        <div style={{maxHeight:280,overflow:'auto'}}>{items.map((x,i)=><div key={i} style={{padding:'8px 0',borderBottom:'1px solid #8885',overflowWrap:'anywhere'}}><strong>{x.company}</strong> · {x.city||'City unknown'} · {x.main_phone||'No phone'}<p>{x.hold_reason||'For review'}{x.public_email?' · Public email, unverified':''}</p></div>)}</div>
        {!saved&&<button type="button" disabled={busy} onClick={()=>action(async()=>{
          const ok=await onImport(items,result.criteria?label(result.criteria):'Apify · '+request.slice(0,8),request)
          if(ok===false)throw Error()
          mark(true);say('Saved to the manager pool. No contacts assigned.')
        },'Could not confirm the save. Check the manager pool before retrying.')}>Save to manager pool</button>}</>}
      <a href="https://console.apify.com/actors/runs" target="_blank" rel="noreferrer">View Apify runs</a>
      <button type="button" disabled={busy} onClick={()=>{
        if(!saved&&(!finished||items.length)&&!window.confirm('Leave this request? This does not cancel a running search. Check Apify Runs before submitting again.'))return
        keep('');show(null);mark(false);say('')
      }}>New search</button>
    </div>}
    <div role="status">{busy?'Working…':message}</div>
  </section>
}