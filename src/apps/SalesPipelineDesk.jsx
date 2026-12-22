import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {canWorkDeal,revenueByCurrency} from '../data/salesDesk.js'
import './salesPipelineDesk.css'

function Catalog({org,business,team,onChange}){
 const [busy,wait]=useState(false)
 const [error,fail]=useState('')
 async function save(event){
  event.preventDefault()
  if(busy)return
  const form=new FormData(event.currentTarget)
  const items=form.get('services').split('\n').map(x=>x.trim()).filter(Boolean)
  if(!items.length)return fail('Enter a service.')
  wait(true)
  fail('')
  try{
   const {error}=await supabase.rpc('sales_save_catalog',{org,scope_id:business.id,items,
    receiver_id:form.get('receiver'),expected:business.revision})
   if(error)throw error
   onChange('Service list and routing saved.')
  }catch{fail('Change not confirmed. Refresh and check the saved version.')}
  finally{wait(false)}
 }
 return <details><summary>Services &amp; delivery · {business.revision?'Version '+business.revision:'Unconfigured'}</summary>
 <form onSubmit={save}>
  <p>After configuration, a new qualification requires one of these services. Agents need discovery permission. Managers need access to this pipeline.</p>
  <label>Services, one per line<textarea name="services" rows={4} defaultValue={business.services.join('\n')} required/></label>
  <label>Receiving manager<select name="receiver" defaultValue={business.receiver||''} required>
   <option value="">Choose a team member</option>{team.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
  </select></label>
  <small>Applies to pending handoffs too. The recipient must be eligible for the selected project. Submission still requires administrator approval.</small>
  <button disabled={busy}>Save services and routing</button>
  {error&&<p role="alert">{error}</p>}
 </form></details>
}

function Proposal({org,deal,business,onChange}){
 const [text,write]=useState(deal.proposal?.content||'')
 const [busy,wait]=useState(false),[error,fail]=useState('')
 const request=useRef(null)
 async function save(e){
  e.preventDefault()
  if(!text.trim()||busy)return
  if(request.current?.text!==text)request.current={text,id:crypto.randomUUID()}
  wait(true);fail('')
  try{
   const {data,error}=await supabase.rpc('sales_save_proposal',{org,opportunity:deal.id,expected:deal.proposal?.version||0,request_id:request.current.id,body:text})
   if(error)throw error
   onChange('Draft version '+data+' saved. No message sent.')
  }catch(e){fail(e?.code==='40001'?'A newer version exists. Copy your changes and refresh.':'Save not confirmed. Check access or retry unchanged.')}
  finally{wait(false)}
 }
 return <details><summary>Proposal draft · {deal.proposal?'Version '+deal.proposal.version:'New'}</summary>
 <form onSubmit={save}>
  {!text&&<button type="button" onClick={()=>write([business.name,deal.service,deal.scope,deal.amount+' '+deal.currency].filter(Boolean).join('\n\n'))}>Start from qualified scope</button>}
  <label>Proposal text<textarea rows={7} value={text} maxLength={12000} onChange={e=>write(e.target.value)} required/></label>
  <p>Saving creates a private version. Record a sent proposal on the contact only after delivery.</p>
  <button disabled={busy||!text.trim()||text===deal.proposal?.content}>Save proposal draft</button>
  {error&&<p role="alert">{error}</p>}
 </form></details>
}

export default function PipelineDesk({org,actor,manager,admin=false,businesses,revision,onOpen,onChange,reports}){
 const [list,set]=useState(null),[team,roster]=useState([])
 const [choice,choose]=useState(''),[retry,reload]=useState(0)
 const [message,report]=useState(''),[error,fail]=useState('')
 useEffect(()=>{
  if(!admin)return
  let live=true
  set(null);roster([])
  Promise.all([supabase.rpc('sales_pipeline_desk',{org}),supabase.rpc('sales_catalog_team',{org})])
   .then(([board,t])=>{if(live){set(board.error||t.error?false:board.data);roster(t.data||[])}})
   .catch(()=>{if(live)set(false)})
  return ()=>{live=false}
 },[org,admin,revision,retry])
 const scopes=admin?list:businesses?.filter(b=>manager||b.rights.includes('pricing'))
 const business=scopes?.length?scopes.find(b=>b.id===choice)||scopes[0]:null
 const deals=(business?.deals||[]).filter(d=>manager||canWorkDeal(business,d,actor))
 const summary=business?.summary
 function saved(text){report(text);fail('');onChange()}
 async function open(deal,raw){
  fail('')
  try{
   if(raw){await onOpen({id:deal.id});return}
   const {data,error}=await supabase.rpc('sales_work_board',{org,target:deal.contact})
   if(error||data?.rows?.[0]?.id!==deal.contact)throw Error()
   onOpen(data.rows[0])
  }catch{fail('Record unavailable. Refresh to check ownership.')}
 }
 const content=<section className="sales-desk-card spd" aria-label="Business pipelines">
  <header><h2>{reports?'Business performance':'Qualified opportunities'}</h2>
   <button onClick={()=>{report('');fail('');if(admin)reload(n=>n+1);else onChange()}}>Refresh</button></header>
  {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
  {scopes===null?'Loading businesses…':!scopes?<p role="alert">Pipeline access unavailable.</p>:!business?
   <p>{admin?'Add a pipeline under Deals to configure services.':'No business pipeline is available for your permissions.'}</p>:<>
   <label>Business<select value={business.id} onChange={e=>{choose(e.target.value);report('');fail('')}}>
    {scopes.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
   </select></label>
   {admin&&<Catalog key={business.id+':'+business.revision} {...{org,business,team}} onChange={saved}/>}
   {summary&&<><div className="spd-metrics">{[['Held meetings',summary.held],['Awaiting acceptance',summary.pending],
    ['Qualified deals',deals.length],['Open promises',summary.promises],['Manual interactions',summary.manual],['Delivery review',deals.filter(d=>d.requested&&!d.delivery).length]]
    .map(([label,n])=><div key={label}><strong>{n}</strong><small>{label}</small></div>)}</div>
    <p>All time · Qualified value by currency</p>
    {revenueByCurrency(deals).map(group=><p key={group.currency}><b>{group.currency}</b> · Open {(group.open/100).toFixed(2)} · Won {(group.won/100).toFixed(2)}</p>)}</>}
   {!deals.length&&<p>No qualified deals in this business.</p>}
   {deals.map(d=><article key={d.id}><header><b>{d.name}</b><span>{d.amount} {d.currency}</span></header>
    <p>{[d.service,d.decision||d.state,d.delivery||(d.requested?'Delivery review requested':null),d.due?'Next action '+new Date(d.due).toLocaleString():null].filter(Boolean).join(' · ')}</p>
    <p>{d.scope}</p>
    {d.return_reason&&<><p role="status">Returned · {d.return_reason}</p>
    {(admin||d.owner===actor&&business.rights.includes('handoff'))&&<form key={d.delivery_revision} onSubmit={async e=>{
      e.preventDefault()
      const reason=new FormData(e.currentTarget).get('reason')
      try{
       const {error}=await supabase.rpc('sales_delivery',{op:'correct',target:d.id,input:{revision:d.delivery_revision,reason}})
       if(error)throw error
       saved('Clarification sent for delivery review.')
      }catch(e){fail(e.message||'Refresh the deal before retrying.')}
    }}><label>Clarify the approved scope<textarea required name="reason" maxLength={1500}/></label><button>Return for review</button></form>}</>}

    {d.state==='open'&&d.owner===actor&&(manager||business.rights.includes('proposal'))?
      <Proposal key={d.id+':'+(d.proposal?.version||0)} org={org} deal={d} business={business} onChange={saved}/>:
      d.proposal&&<details><summary>Proposal · Version {d.proposal.version}</summary><p style={{whiteSpace:'pre-wrap'}}>{d.proposal.content}</p></details>}
    <button onClick={()=>open(d,false)}>Open contact and decisions</button>
    {admin&&<button onClick={()=>open(d,true)}>Review deal and delivery</button>}
   </article>)}
  </>}
 </section>
 return admin?<details className="so-more"><summary>Business pipelines, services and delivery</summary>{content}</details>:content
}
