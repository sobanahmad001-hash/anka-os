import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

const money=v=>'$'+(v/1000000).toFixed(6)
const messages={
 blocked:'An earlier owner search is unresolved. No new search was sent.',
 budget:'The remaining Sales budget is too low for this search.',
 pricing:'Search pricing needs verification. Website checks are still available.',
 needs_identity:'Add a public company website or a business name with its main phone or street address.',
 pending:'This check is pending. Refresh the saved report before trying again.',
 charge_unknown:'The provider charge could not be confirmed. A second search is blocked.',
 failed:'Search could not be completed. Only independently checked page evidence is shown.',
 unreadable:'No readable public page. Confirm the address or check the listing manually.'
}
function Evidence({item}){
 return <p><strong>{item.name}</strong> · {item.basis}<br/>“{item.quote}” <a href={item.url} target="_blank" rel="noreferrer">Source · {item.date}</a></p>
}
function Result({value}){
 if(!value||value.outcome==='new')return null
 const r=value.report,p=r?.pitch
 return <div style={{overflowWrap:'anywhere'}}>
 {messages[value.outcome]&&<p role="status">{messages[value.outcome]}</p>}
 {value.started&&<small>{new Date(value.started).toLocaleString()} · {value.actual!=null?money(value.actual)+' measured':value.reserved?money(value.reserved)+' reserved':'Awaiting completion'}</small>}
 {r?.owner&&<><h4>Owner evidence · review</h4><Evidence item={r.owner}/></>}
 {r?.roles?.map((item,i)=><div key={i}>{({founder_only:'Founder only',licensee_only:'License holder only',owner_evidence:'Conflicting ownership claim'})[item.outcome]}<Evidence item={item}/></div>)}
 <p>{r?.reason}</p>
 {p?<><h4>{p.service} · pitch draft</h4>
 <p><b>Strength</b> · {p.strength}. <a target="_blank" rel="noreferrer" href={p.url}>“{p.quote}” · {p.date}</a></p>
 <p><b>Opportunity to test</b> · {p.opportunity}. {p.why}</p>
 <p><b>15-second opener</b> · {p.opener}</p><p><b>Ask</b> · {p.question}</p><p><b>Next meeting</b> · {p.ask}</p>
 </>:r?.reason&&<p>No supported pitch cue yet. Confirm the website before using a claim.</p>}
 {r?.pages?.map(x=><p key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.url}</a> · {x.date} · {x.basis}</p>)}
 {r?.links?.map(u=><p key={u}>Unverified search lead · <a href={u} target="_blank" rel="noreferrer">{u}</a></p>)}
 </div>
}
export default function SalesWebAudit({contact,prospect,initialSite='',initialName='',initialCity=''}){
 const [site,setSite]=useState(initialSite),[method,setMethod]=useState(initialName?'search':'site')
 const [company,setCompany]=useState(initialName),[city,setCity]=useState(initialCity),[phone,setPhone]=useState('')
 const [saved,setSaved]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const lock=useRef(false),serial=useRef(0)
 const identity=prospect?{prospect:prospect.id}:contact?{contact:contact.id}:site.trim()?{site:site.trim()}:{lookup:{company,city,phone}}
 const address=(contact?.details?.company_website||contact?.details?.website||prospect?.person.website||'')
 const scratch=!contact&&!prospect
 const paid=method==='search'
 const missing=scratch&&!site.trim()&&(!paid||!company.trim()||!city.trim())
 const disabled=busy||missing||(!scratch&&!paid&&!address)
 async function invoke(action){
  if(lock.current||busy||(action==='run'&&disabled))return
  if(action==='run'&&!window.confirm((saved?.id?'Check this business again? ':'')+(paid?'Search once with Sol using public business details and check matching sites? Up to $0.25 from the shared $2 daily Sales budget.':'Read this public website and related pages? No paid search.')+' No outreach.'))return
  const ticket=++serial.current
  lock.current=true;setBusy(true);setError('')
  try{
   const {data,error:problem}=await supabase.functions.invoke('sales-web-audit',{body:{...identity,method,action,confirm:action==='run',replace:action==='run'?saved?.id:undefined}})
   if(problem||!data?.outcome)throw Error('Check your access, website and saved progress. No automatic retry.')
   if(ticket!==serial.current)return
   if(!data.id&&data.outcome!=='new')setError(messages[data.outcome]||'Check unavailable.')
   else setSaved(data)
  }catch(e){if(ticket===serial.current){setSaved(null);setError(e.message)}}
  finally{if(ticket===serial.current){setBusy(false);lock.current=false}}
 }
 useEffect(()=>{
  serial.current++;lock.current=false;setSaved(null);setError('');setBusy(false)
  if(!scratch)invoke('latest')
  return ()=>{serial.current++}
 },[method,contact?.id,prospect?.id,site,company,city,phone])
 return <section aria-label="Website and search audit" style={{overflowWrap:'anywhere',marginBlock:12}}>
 <h3>Website &amp; search audit</h3>
 {scratch?<label>Public company website<input style={{maxWidth:'100%'}} disabled={busy} value={site} onChange={e=>setSite(e.target.value)} placeholder="company.com" maxLength={300}/></label>:<p>{prospect?.person.company||contact?.details?.company_name||contact?.name} · {address||'No listed site. Try web search with a business phone or address.'}</p>}
 <label>Research method<select value={method} disabled={busy} onChange={e=>setMethod(e.target.value)}>
 <option value="site">Website only · free</option><option value="search">Sol web search · up to $0.25</option></select></label>
 {scratch&&paid&&!site.trim()&&<fieldset style={{minWidth:0}}><legend>Search without a website</legend>
 <label>Business name<input style={{maxWidth:'100%'}} disabled={busy} value={company} maxLength={100} onChange={e=>setCompany(e.target.value)}/></label>
 <label>City and state<input style={{maxWidth:'100%'}} disabled={busy} value={city} maxLength={70} onChange={e=>setCity(e.target.value)}/></label>
 <label>Public business phone (optional)<input style={{maxWidth:'100%'}} disabled={busy} value={phone} maxLength={22} onChange={e=>setPhone(e.target.value)}/></label>
 <small>Check the matching domain in the links, then enter it above for a website pitch. A name alone cannot confirm ownership.</small></fieldset>}
 <p>{paid?'Uses the company, site, location and listed business phone. Searches one business at a time.':'Checks public pages for ownership and a relevant Anka pitch.'} {scratch?'Saved privately for this business. No contact created.':'Results stay separate from your CRM fields.'}</p>
 <button type="button" disabled={busy||missing} onClick={()=>invoke('latest')}>Load saved report</button>
 <button type="button" disabled={disabled||['pending','charge_unknown'].includes(saved?.outcome)} onClick={()=>invoke('run')}>{busy?'Checking…':saved?.id?'Recheck this business':paid?'Search web & draft pitch':'Check website & draft pitch'}</button>
 {error&&<p role="alert">{error}</p>}
 {saved?.outcome==='new'&&<p>No saved report for this method.</p>}
 <Result value={saved}/>
 </section>
}
