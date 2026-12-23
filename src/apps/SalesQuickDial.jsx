import {createContext,useContext,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {dialNumber,displayNumber} from '../data/salesQuickDial.js'
import Icon from './SalesConversationIcons.jsx'
import {CallReview,useReviews} from './SalesCallReview.jsx'
import './salesQuickDial.css'

export const Phone=createContext(null)

export function QuickButton(){
 const desk=useContext(Phone)
 return <button type="button" className="qd-launch" title="Quick Dial" aria-label="Quick Dial"
  aria-haspopup="dialog" disabled={desk.busy} onClick={()=>desk.panel({})}><Icon name="phone" size={20}/></button>
}

async function rpc(name,args){
 const {data,error}=await supabase.rpc('sales_quick_'+name,args)
 if(error||!data)throw Error('Unavailable')
 return data
}

export function QuickResult({query,disabled,revision}){
 const desk=useContext(Phone)
 const number=dialNumber(query)
 if(!number||!desk)return null
 return <Result key={[desk.org,number,revision].join(':')} {...{desk,number,disabled}}/>
}

function Result({desk,number,disabled}){
 const {org,ready,busy}=desk
 const [row,set]=useState(null),[version,reload]=useState(0),[working,lock]=useState(false)
 const [message,notify]=useState('')
 useEffect(()=>{
  let live=true
  const timer=setTimeout(async()=>{
   try{
    const result=await rpc('dial',{company:org,phone:number})
    if(live)set(result)
   }catch{if(live)set({failed:true})}
  },250)
  return ()=>{live=false;clearTimeout(timer)}
 },[org,number,version])
 const mounted=useRef(false)
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
 async function view(){
  lock(true)
  try{
   const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org)
    .eq('kind','contact').eq('archived',false).eq('id',row.contact).single()
   if(error||!data)throw Error()
   if(mounted.current){desk.panel(null);desk.onOpen(data)}
  }catch{notify('Contact unavailable. Search again.')}
  finally{lock(false)}
 }
 const inactive=disabled||busy||working
 return <section className="qd-card" aria-label="Quick Dial result">
  <strong><Icon name="phone"/> Quick Dial</strong>
  {!row?<small role="status">Checking number…</small>:row.failed?<><small role="alert">Couldn’t check this number.</small>
   <button type="button" onClick={()=>{set(null);reload(n=>n+1)}}>Retry</button></>:
   row.blocked||row.number!==number?<small role="status">Calling unavailable. Check permissions, shared numbers or contact preferences.</small>:<>
    {row.contact&&<><b>{row.name}</b>{row.company&&<small>{row.company}</small>}</>}
    <b>{displayNumber(number)}</b>
    {!row.contact&&<small>Unsaved number</small>}
    <button type="button" className="qd-primary" disabled={!ready||inactive} onClick={()=>desk.dial(row)}>
     <Icon name="phone"/> {row.contact?'Call '+row.name:'Call number'}</button>
    {row.contact?<button type="button" disabled={inactive} onClick={view}>View contact</button>:
     <button type="button" disabled={inactive} onClick={()=>desk.panel({number,add:true})}>＋ Add contact</button>}
    {!ready&&<small>{desk.label} · Check phone access before calling.</small>}
    {message&&<small role="alert">{message}</small>}
   </>}
 </section>
}

function AddContact({desk,number}){
 const [state,set]=useState('')
 async function save(e){
  e.preventDefault()
  if(state==='saving')return
  const fields=Object.fromEntries(new FormData(e.currentTarget))
  set('saving')
  try{
   await rpc('add',{company:desk.org,phone:number,...fields})
   desk.onChange?.()
   desk.panel({number,saved:true})
  }catch{set('failed')}
 }
 return <form onSubmit={save}>
  <b>Add contact · {displayNumber(number)}</b>
  <label>Name<input required name="person" maxLength={300} pattern=".*\S.*"/></label>
  <label>Company (optional)<input name="firm" maxLength={300}/></label>
  <small>Your completed Quick Dial calls to this number will appear on the contact.</small>
  {state==='failed'&&<small role="alert">Couldn’t add contact. Check for a duplicate or restricted number.</small>}
  <button className="qd-primary" disabled={state==='saving'}>Save contact</button>
  <button type="button" disabled={state==='saving'} onClick={()=>desk.panel({number})}>Cancel</button>
 </form>
}

function Outcome({row,org,refresh}){
 const [state,set]=useState('')
 async function save(e){
  e.preventDefault()
  if(state==='saving')return
  const fields=Object.fromEntries(new FormData(e.currentTarget))
  set('saving')
  try{
   await rpc('outcome',{company:org,attempt:row.id,...fields})
   set('saved');refresh()
  }catch{set('failed')}
 }
 if(row.outcome||row.linked)return <p>{row.outcome} {row.linked&&' · Saved to contact'}<br/>{row.notes}</p>
 return <form onSubmit={save}>
  <select aria-label="Call outcome" name="result" required defaultValue="">
   <option value="" disabled>Choose outcome</option>
   {['Connected','No answer','Left voicemail','Busy','Wrong number','Gatekeeper','Not interested','Do not call'].map(s=><option key={s}>{s}</option>)}
  </select>
  <small>“Not interested” and “Do not call” stop further calls to this number.</small>
  <textarea name="note" placeholder="Call notes" aria-label="Call notes" maxLength={3000} rows={2}/>
  {state==='failed'&&<small role="alert">Couldn’t save. Confirm the call ended and try again.</small>}
  <button className="qd-primary" disabled={state==='saving'||state==='saved'}>{state==='saved'?'Saved':'Save outcome'}</button>
 </form>
}

function History({desk,choose}){
 const {org,quick,manager}=desk
 const [rows,set]=useState(null),[version,reload]=useState(0),[error,fail]=useState(false)
 const refresh=()=>reload(n=>n+1)
 useEffect(()=>{
  let live=true
  rpc('history',{company:org}).then(data=>{if(live){set(data);fail(false)}}).catch(()=>{if(live)fail(true)})
  return ()=>{live=false}
 },[org,version])
 const reviews=useReviews(org,(rows||[]).map(r=>({kind:'Call',id:r.id})),version)
 return <section className="qd-recent">
  <header><b>Recent Quick Dial calls</b><button type="button" aria-label="Refresh calls" onClick={refresh}><Icon name="sync"/></button></header>
  {error?<small role="alert">Couldn’t load history. Refresh to retry.</small>:!rows?<small>Loading…</small>:
   quick.attempt&&!rows.some(r=>r.id===quick.attempt)?<small>Call unconfirmed. Refresh history before retrying.</small>:
   !rows.length&&<small>No calls to unsaved numbers yet.</small>}
  {rows?.map(r=>{
   const review=reviews.rows?.find(item=>item.id===r.id)
   return <details key={r.id} open={r.id===quick.attempt||undefined}>
    <summary>{displayNumber(r.phone)} · {r.outcome||r.status}
     <small>{new Date(r.dialed).toLocaleString()} · {r.seconds}s</small></summary>
    <Outcome {...{org,refresh,row:r}}/>
    {review&&<CallReview {...{org,manager,row:review}}/>}
    {reviews.failed&&<button type="button" onClick={reviews.retry}>Retry call review</button>}
    <button type="button" onClick={()=>choose(r.phone)}>{r.linked?'View number':'Look up number'}</button>
   </details>
  })}
 </section>
}

export function QuickPanel(){
 const desk=useContext(Phone)
 const {quick,panel}=desk
 const dialog=useRef(null),input=useRef(null)
 const [typed,type]=useState(quick.number||'')
 useEffect(()=>{
  const el=dialog.current
  el.showModal()
  if(!quick.attempt)input.current?.focus()
  return ()=>el.close()
 },[quick.attempt])
 function choose(value){
  type(value)
  if(quick.attempt||quick.saved)panel({})
  input.current?.focus()
  dialog.current.scrollTop=0
 }
 return <dialog className="qd-modal" aria-label="Quick Dial" ref={dialog} onCancel={()=>panel(null)}>
  <header><strong><Icon name="phone" size={21}/> Quick Dial</strong>
   <button type="button" aria-label="Close Quick Dial" onClick={()=>panel(null)}><Icon name="x" size={20}/></button></header>
  {quick.add?<AddContact desk={desk} number={quick.number}/>:<>
   <input type="tel" aria-label="Phone number" autoComplete="off" placeholder="Enter a US phone number"
    ref={input} value={typed} onChange={e=>choose(e.target.value)} maxLength={60}/>
   {quick.saved&&<small role="status">Contact saved.</small>}
   {!dialNumber(typed)&&<small>Enter a 10-digit US number, with or without +1.</small>}
   {!quick.attempt&&<QuickResult query={typed} revision={quick.saved}/>}
   <History desk={desk} choose={choose}/>
  </>}
 </dialog>
}
