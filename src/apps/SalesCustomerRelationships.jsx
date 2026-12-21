import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesCustomerRelationships.css'

const titles={interaction:'Log conversation',assign:'Assign relationship',transfer:'Change owner or territory',note:'Add note',promise:'Record promise',resolve:'Reconcile promise',hold:'Pause new promises',release:'Resume promises'}
const date=value=>new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})

function useRead(name,params,version){
 const key=JSON.stringify([name,params,version])
 const [response,set]=useState(null)
 useEffect(()=>{
  let active=true
  const [rpc,args]=JSON.parse(key)
  async function read(){
   try{
    const {data,error}=await supabase.rpc(rpc,args)
    if(active)set({key,data:error||!data?false:data})
   }catch{if(active)set({key,data:false})}
  }
  read()
  return ()=>{active=false}
 },[key])
 return response?.key===key?response.data:null
}

function Status({data,refresh}){
 return data===null?<p role="status">Loading relationships…</p>:
  <p role="alert">Could not load business access. <button type="button" onClick={refresh}>Try again</button></p>
}

function Editor({org,row,contact,review,op,saved,close}){
 const [who,choose]=useState('')
 const [pipeline,scope]=useState('')
 const [note,write]=useState('')
 const [due,schedule]=useState('')
 const [checked,check]=useState(false)
 const [error,fail]=useState('')
 const [busy,setBusy]=useState(false)
 const pending=useRef(null)
 const member=review?.agents.find(a=>a.id===who)
 const business=review?.pipelines.find(p=>p.id===pipeline)
 const matches=review?.matches||[]
 const needsReview=op==='assign'||op==='transfer'
 const valid=note.trim()&&(!needsReview||member)&&
  (op!=='assign'||(business&&(!matches.length||(matches.length<=10&&checked))))&&(op!=='promise'||Date.parse(due)>Date.now())
 async function submit(e){
  e.preventDefault()
  if(!valid||busy)return
  const message=op==='interaction'?Object.fromEntries(new FormData(e.currentTarget)):{}
  const body={op,...message,note:note.trim(),...(op==='assign'?{contact:contact.id,pipeline,reviewed:matches.map(m=>m.id).sort()}:{id:row.id,revision:row.revision}),
   ...(needsReview?{agent:member.id,territory:member.territory}:{}),...(op==='promise'?{due:new Date(due).toISOString()}:{})}
  if(needsReview&&!window.confirm(titles[op]+' · '+(review.name||row.name)+' · '+(business?.name||row.business)+' → '+member.label+' · '+member.territory+'?'))return
  const key=JSON.stringify(body)
  if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()}
  setBusy(true)
  fail('')
  try{
   const {data,error}=await supabase.rpc('sales_relationship_action',{org,request_id:pending.current.id,body})
   if(error||!data)throw error
   saved(data)
  }catch(e){
   fail(e?.code==='23505'?'Already linked. Open the existing relationship to review ownership.':
    e?.code==='40001'?'The record or territory changed. Close and refresh before saving.':
    e?.code==='42501'?'Access or contact restrictions prevent this change. Close and refresh.':
    'Save not confirmed. Retry unchanged or refresh to check the history.')
  }finally{setBusy(false)}
 }
 return <form onSubmit={submit}><fieldset disabled={busy}>
  <legend>{titles[op]} · {review?.name||row?.name}</legend>
  {op==='assign'&&<>
   <p>Only the name and company are shared. Existing assignments, contact notes and outreach permissions stay unchanged.</p>
   {matches.length>0&&<div role="group" aria-label="Possible matches"><strong>Shared phone or email</strong>
    <ul>{matches.map(m=><li key={m.id}>{[m.name,m.company].filter(Boolean).join(' · ')}</li>)}</ul>
    {matches.length>10?<p>Too many matches. Review duplicates in Contacts first.</p>:<label className="scr-choice"><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/> I reviewed these matches and selected the correct contact. Keep records separate.</label>}</div>}
   <label>Business<select value={pipeline} onChange={e=>scope(e.target.value)}><option value="">Choose business</option>
    {review.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
  </>}
  {needsReview&&<>
   <label>Relationship owner<select value={who} onChange={e=>choose(e.target.value)}><option value="">{review.agents.length?'Choose agent':'No eligible agents'}</option>
    {review.agents.map(a=><option key={a.id} value={a.id}>{a.label} · {a.territory}</option>)}</select></label>
   {member&&<p>Territory on file · {member.territory}</p>}
   {row?.due&&<p>The open promise stays due {date(row.due)}.</p>}
  </>}
  {op==='interaction'&&<>
   <p>Record a conversation that already happened. This stays in this business history. No message is sent.</p>
   <label>Channel<select required name="channel"><option>LinkedIn</option><option>WhatsApp</option><option>Email</option><option>Call</option><option>Meeting</option></select></label>
   <label>Direction<select name="direction"><option value="incoming">Incoming</option><option value="outgoing">Outgoing</option></select></label>
  </>}
  {op==='promise'&&<label>Due in your local time<input type="datetime-local" required value={due} onChange={e=>schedule(e.target.value)}/></label>}
  {op==='resolve'&&<p>Check later activity first. Saving the outcome closes this promise.</p>}
  {op==='hold'&&<p>Pauses new promises for this business only. Record any opt-out on the contact as well.</p>}
  <label>{op==='resolve'?'Verified outcome':op==='promise'?'What was promised?':op==='interaction'?'Conversation summary':op==='note'?'Business note':'Reason'}<textarea required maxLength={2000} rows={3} value={note} onChange={e=>write(e.target.value)}/></label>
  <div><button type="submit" disabled={!valid||busy}>{busy?'Saving…':titles[op]}</button> <button type="button" onClick={close}>Cancel</button></div>
  {error&&<p role="alert">{error}</p>}
 </fieldset></form>
}

function Review({org,contact,...props}){
 const [version,bump]=useState(0)
 const data=useRead('sales_relationship_review',{org,contact_id:contact?.id||null},version)
 return data?<Editor {...props} org={org} contact={contact} review={data}/>:
  <><Status data={data} refresh={()=>bump(n=>n+1)}/><button onClick={props.close}>Cancel</button></>
}

function Summary({row}){
 return <div><strong>{row.name} · {row.business}</strong>
  <p>{[row.company,row.owner_label,row.territory].filter(Boolean).join(' · ')}</p>
  {row.due&&<p className="scr-promise"><b>Promise · {date(row.due)}</b> {row.promise}</p>}
  {(row.hold||row.declined||row.phone_stop||row.email_stop)&&<small>{[
   row.hold&&'Promises paused',row.declined&&'Declined',row.phone_stop&&'Phone restricted',row.email_stop&&'Email restricted'
  ].filter(Boolean).join(' · ')}</small>}
 </div>
}

function Detail({org,row,saved,manager}){
 const [op,edit]=useState('')
 const actions=['note','interaction',row.due?'resolve':(!row.hold&&!row.declined&&!(row.phone_stop&&row.email_stop)&&'promise'),
  row.hold?(manager&&'release'):'hold',manager&&'transfer'].filter(Boolean)
 const Form=op==='transfer'?Review:Editor
 return <>
  <Summary row={row}/>
  {op?<Form {...{org,row,op,saved}} close={()=>edit('')}/>:<div className="scr-actions">{actions.map(a=><button key={a} onClick={()=>edit(a)}>{titles[a]}</button>)}</div>}
  <h4>Business history</h4>
  <ol>{row.history.map((event,i)=><li key={i}><small>{date(event.at)} · {event.channel?event.channel+' · '+event.direction:titles[event.op]} {event.territory} {event.due&&' · Due '+date(event.due)}</small><p>{event.note}</p></li>)}</ol>
 </>
}

function List({org,manager,revision,contact,clearContact,updated}){
 const [id,pick]=useState(null)
 const [version,bump]=useState(0)
 const [query,search]=useState('')
 const [filter,setFilter]=useState('')
 const [page,move]=useState(0)
 const [notice,report]=useState('')
 const data=useRead('sales_relationships',{org,target:id,query_text:id?'':filter,page_num:id?0:page},[revision,version])
 const refresh=()=>{bump(n=>n+1);report('')}
 function saved(target){
  updated()
  clearContact?.()
  pick(target)
  bump(n=>n+1)
  report('Saved. No outreach sent.')
 }
 if(contact)return <Review org={org} contact={contact} op="assign" saved={saved} close={clearContact}/>
 return <>
  <div className="scr-actions">{id&&<button onClick={()=>{pick(null);report('')}}>All relationships</button>}
   <button onClick={refresh}>Refresh relationships</button></div>
  {notice&&<p role="status">{notice}</p>}
  {!id&&<form className="scr-actions" onSubmit={e=>{e.preventDefault();move(0);setFilter(query.trim());refresh()}}>
   <input aria-label="Search relationships" placeholder="Customer, business or territory" maxLength={150} value={query} onChange={e=>search(e.target.value)}/><button>Search</button>
  </form>}
  {!data?<Status data={data} refresh={refresh}/>:id?data.rows.length?<Detail key={id+':'+data.rows[0].revision} {...{org,manager,saved}} row={data.rows[0]}/>:<p>Relationship unavailable. Check your assignment.</p>:<>
   {!data.rows.length&&<p>{filter?'No matching relationships.':manager?'Review a business assignment in Contacts.':'No business relationships assigned.'}</p>}
   {data.rows.map(row=><div key={row.id} className="scr-row"><Summary row={row}/><button onClick={()=>pick(row.id)}>View history</button></div>)}
   {(page>0||data.total>25)&&<div className="scr-actions"><button disabled={!page} onClick={()=>move(page-1)}>Previous</button>
    <span>Page {page+1}</span><button disabled={(page+1)*25>=data.total} onClick={()=>move(page+1)}>Next</button></div>}
  </>}
 </>
}

export default function CustomerRelationships({contact,clearContact,day=false,...props}){
 const [open,toggle]=useState(false)
 const panel=useRef(null)
 const [version,bump]=useState(0)
 const [count,setCount]=useState(null)
 const {org,revision}=props
 useEffect(()=>{
  if(!day)return
  let active=true
  async function read(){
   try{
    const {data,error}=await supabase.rpc('sales_relationship_promises',{org})
    if(active)setCount(error?false:data)
   }catch{if(active)setCount(false)}
  }
  read()
  const timer=setInterval(read,60000)
  return ()=>{active=false;clearInterval(timer)}
 },[org,revision,day,version])
 useEffect(()=>{
  if(contact){toggle(true);panel.current?.scrollIntoView?.({block:'nearest'})}
 },[contact])
 return <details className="scr" ref={panel} open={open} onToggle={e=>{toggle(e.currentTarget.open);if(!e.currentTarget.open)clearContact?.()}}>
  <summary>Business relationships{count===false?' · Check promises':count>0?' · '+count+' open promise'+(count===1?'':'s'):''}</summary>
  {open&&<List updated={()=>bump(n=>n+1)} {...props} contact={contact} clearContact={clearContact}/>}
 </details>
}
