import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

export default function ContactAuditRun({contact,industry,onResult}){
  const [site,setSite]=useState(contact.details?.company_website||'')
  const [firm,setFirm]=useState(contact.details?.company_name||'')
  const [location,setLocation]=useState([contact.details?.city,contact.details?.state].filter(Boolean).join(', '))
  const [excerpt,setExcerpt]=useState('')
  const [notice,setNotice]=useState('Loading saved audit…')
  const [busy,setBusy]=useState(true)
  const alive=useRef(false), pending=useRef(false), publish=useRef(onResult)
  publish.current=onResult
  useEffect(()=>{
    let current=true
    alive.current=true
    async function reopen(){
      const {data,error}=await supabase.functions.invoke('sales-research',{body:{mode:'latest_contact_audit',contact:contact.id,playbook:industry}})
      if(!current)return
      if(error||data?.error)throw Error('Saved audit unavailable.')
      const result=data?.audit?.result
      if(result?.industry===industry){
        setSite(result.site||'')
        setFirm(result.firm||contact.details?.company_name||'')
        setLocation(result.location||'')
        publish.current(result)
        setNotice('Saved audit · '+new Date(data.audit.created_at).toLocaleString())
      }else setNotice(result?'Saved under '+result.industry+'.':'')
    }
    reopen().catch(()=>{if(current)setNotice('Could not load the saved audit.')}).finally(()=>{if(current)setBusy(false)})
    return ()=>{alive.current=false;current=false}
  },[contact.id,industry])
  async function run(){
    if(pending.current||busy)return
    pending.current=true
    setBusy(true)
    setNotice('Preparing audit…')
    try{
      let website=''
      if(site.trim()){
        const url=new URL(/^https?:\/\//i.test(site.trim())?site.trim():'https://'+site.trim())
        if(url.username||url.password||url.port||!url.hostname.includes('.'))throw Error('Enter the company website.')
        website='https://'+url.hostname+url.pathname
      }else if(!firm.trim()||!location.trim()||excerpt.trim().length<30){
        throw Error('Enter the website or add the company, location and at least 30 characters from its public listing.')
      }
      const body={mode:'research',contact:contact.id,playbook:industry,confirmed_site:website,firm:firm.trim(),location:location.trim(),excerpt:website?'':excerpt.trim(),question:'Prepare a pre-call audit. Identify dated evidence, a question and a listening cue. '+(industry==='HVAC'?'Consider service coverage, after-hours intake, estimates and dispatch.':'Consider local reputation, buyer and seller journeys and lead capture.')}
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)))
      const key='sales-contact-audit:'+Array.from(new Uint8Array(hash)).join('-')
      const id=sessionStorage.getItem(key)||crypto.randomUUID()
      sessionStorage.setItem(key,id)
      const {data,error}=await supabase.functions.invoke('sales-research',{body:{...body,request_id:id}})
      if(error||data?.status!=='complete'||!data.result)throw Error(data?.error||'Audit could not be confirmed. Retry to check the same request.')
      sessionStorage.removeItem(key)
      if(alive.current){
        publish.current(data.result)
        window.dispatchEvent(new CustomEvent('sales-audit-saved',{detail:contact.id}))
        setNotice(data.result.evidence?.length?'Audit saved to this contact.':'Saved with limited evidence. Verify the source before calling.')
      }
    }catch(e){if(alive.current)setNotice(e.message)}
    finally{pending.current=false;if(alive.current)setBusy(false)}
  }
  const query=encodeURIComponent(firm+' '+location+' official website')
  return <fieldset disabled={busy}>
    <label>Business website<input value={site} maxLength={500} placeholder="example.com" onChange={e=>setSite(e.target.value)}/></label>
    {!site.trim()&&<details><summary>Use a public listing</summary>
      <label>Company<input value={firm} maxLength={300} onChange={e=>setFirm(e.target.value)}/></label>
      <label>City and state<input value={location} maxLength={120} onChange={e=>setLocation(e.target.value)}/></label>
      {firm&&location&&<a href={'https://www.google.com/search?q='+query} target="_blank" rel="noreferrer">Find official website ↗</a>}
      <label>Public listing text<textarea value={excerpt} placeholder="Paste business details and published services" maxLength={5000} onChange={e=>setExcerpt(e.target.value)}/></label>
    </details>}
    <button type="button" className="sales-run-audit" onClick={run}>Run AI audit</button>
    {notice&&<p role="status">{notice}</p>}
  </fieldset>
}

