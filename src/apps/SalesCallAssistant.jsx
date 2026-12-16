import {prepareBrief,replyFor} from '../data/salesPrecall.js'
import {prepareSite,webCheck} from '../data/salesPrecallQueue.js'
import {prepareActivity} from '../data/salesActivitySave.js'
import {supabase} from '../lib/supabase'
import {useEffect,useRef,useState} from 'react'
import {boundedPosition} from '../data/salesCallAssistant.js'
import './salesAnkaChat.css'

const status={
 pending:'Research is already running. Ask again shortly to read the saved result.',
 budget:'The shared search allowance cannot cover another search. Ask your manager for a top-up. Website checks still work.',
 charge_unknown:'The provider has not confirmed the charge. This search will not be repeated.',
 pricing:'Search pricing needs verification. Saved research and website checks are still available.',
 needs_identity:'I need a company website or business name and location to identify this lead.',
 blocked:'This record is unavailable for web research.',
 failed:'The search was unsuccessful. No automatic retry.',
 unreadable:'I couldn’t read that page. Check the website address.'
}
function researchReply(data){
 const r=data.report||{},answer=r.answer
 if(answer)return {answer:answer.text+'\nWeb research · verify before quoting.',sources:answer.sources}
 if(r.owner&&(!r.question||/\b(owner|owns)\b/i.test(r.question)))return {answer:r.owner.name+' · confirm their role before using it.\n'+r.owner.quote,sources:[r.owner.url]}
 return {answer:r.flexWait?'The search provider is busy. Try again after '+new Date(r.flexWait.retryAt).toLocaleTimeString()+'.':status[data.outcome]||'No supported answer found. Try a more specific question.',sources:r.links?.slice(0,3)}
}
export default function SalesCallAssistant({actorId,contact,activities,tasks,ready,contacts,onSelect,onNoteSaved}){
 const [open,setOpen]=useState(false),[position,setPosition]=useState(null),[threads,setThreads]=useState({})
 const panel=useRef(null),launcher=useRef(null),drag=useRef(null),input=useRef(null),end=useRef(null)
 const key=contact?.id||'scratch',thread=threads[key]||{notes:'',prompt:'',messages:[]}
 const [context,setContext]=useState(null),[balance,setBalance]=useState(null)
 const pending=useRef(new Map()),inFlight=useRef(new Set())
 const row=context?.row?.id===contact?.id&&contact?context.row:contact
 const b=contact?(context?.row?.id===contact.id?context.brief:prepareBrief(contact)):null
 useEffect(()=>{
  function update(e){setContext(e.detail)}
  function launch(e){if(e.detail===contact?.id){setOpen(true);input.current?.focus()}}
  window.addEventListener('sales-contact-brief',update)
  window.addEventListener('sales-ask-anka',launch)
  return ()=>{window.removeEventListener('sales-contact-brief',update);window.removeEventListener('sales-ask-anka',launch)}
 },[contact?.id])
 function checkBalance(){
  webCheck({action:'balance',method:'search'}).then(data=>setBalance(data)).catch(()=>setBalance(null))
 }
 useEffect(()=>{if(open)checkBalance()},[open])
 async function saveNote(){
  if(!contact||!thread.notes.trim()||pending.current.get(key)?.busy)return
  const body=thread.notes.trim()
  const request=prepareActivity(pending.current.get(key),{target:contact.id,entry_kind:'Note',body,metadata:{},next_title:null,next_due:null})
  pending.current.set(key,{...request,busy:true})
  const feedback=fields=>setThreads(all=>({...all,[key]:{...all[key],...fields}}))
  feedback({saving:true,saveMessage:''})
  try{
   const {error}=await supabase.rpc('sales_log_entry',request.args)
   if(error)throw error
   pending.current.delete(key)
   setThreads(all=>({...all,[key]:{...all[key],notes:all[key]?.notes?.trim()===body?'':all[key].notes,saving:false,saveMessage:'Note saved to '+contact.name+'.'}}))
   onNoteSaved?.()
  }catch(error){
   pending.current.set(key,request)
   feedback({saving:false,saveMessage:error.message||'Could not confirm the save. Retry to check the same note.'})
  }
 }
 function change(update){setThreads(all=>({...all,[key]:{...(all[key]||thread),...update}}))}
 function close(){setOpen(false);launcher.current?.focus()}
 useEffect(()=>{if(open)input.current?.focus()},[open])
 useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[thread.messages.length,open,key])
 useEffect(()=>{
  const reset=()=>setPosition(null)
  window.addEventListener('resize',reset)
  return ()=>window.removeEventListener('resize',reset)
 },[])
 function move(event){
  if(!drag.current||!panel.current)return
  const r=panel.current.getBoundingClientRect()
  setPosition(boundedPosition(event.clientX-drag.current.x,event.clientY-drag.current.y,r.width,r.height,window.innerWidth,window.innerHeight))
 }
 async function ask(value){
  const q=value.trim()
  if(!q||!ready||inFlight.current.has(key))return
  inFlight.current.add(key)
  change({prompt:'',asking:q})
  let result
  try{
   const domain=q.match(/^(?:check |research )?((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/?)$/i)?.[1]
   if(domain){
    const site=await webCheck({action:'run',method:'site',site:domain})
    const p=site.report?.pitch
    result=p?{answer:p.opener+'\n'+p.service,sources:[p.url]}:researchReply(site)
   }else if(contact&&/refresh|recheck|rescan/i.test(q)&&/site|audit|page|link/i.test(q)){
    const site=await prepareSite(actorId,row,true)
    if(site)window.dispatchEvent(new CustomEvent('sales-research-result',{detail:{contact:key,site}}))
    result=site?.report?.pages?.length?replyFor('brief',prepareBrief(row,null,site),row,activities,tasks,thread.notes):{answer:'I couldn’t confirm a new website match.'}
   }else{
    result=replyFor(q,b,row,activities||row?.history,tasks||row?.tasks,thread.notes)
    if(result.search&&contact&&!row.blocker&&!row.declined){
     const prior=result.answer
     const deep=await webCheck({contact:key,action:'run',method:'search',question:q})
     const report=researchReply(deep)
     result=deep.report?.answer?report:{...report,answer:prior+'\n'+report.answer}
     if(deep.report)window.dispatchEvent(new CustomEvent('sales-research-result',{detail:{contact:key,deep}}))
     checkBalance()
    }
   }
  }catch(error){result={answer:error.message}}
  finally{inFlight.current.delete(key)}
  setThreads(all=>{
   const t=all[key]||thread
   return {...all,[key]:{...t,asking:'',messages:[...t.messages,{q,...result}].slice(-40)}}
  })
 }
 return <><button ref={launcher} className="sales-assistant-launch" type="button" aria-expanded={open} aria-controls="sales-call-assistant" onClick={()=>open?close():setOpen(true)}>Ask Anka</button>
 {open&&<aside ref={panel} id="sales-call-assistant" className="sales-assistant-panel anka-chat" aria-label="Sales Assistant" style={position?{...position,right:'auto',bottom:'auto'}:undefined} onKeyDown={e=>{if(e.key==='Escape')close()}}>
 <header><strong onPointerDown={e=>{if(e.button!==0)return;const r=panel.current.getBoundingClientRect();drag.current={x:e.clientX-r.left,y:e.clientY-r.top};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={move} onLostPointerCapture={()=>{drag.current=null}}>Ask Anka</strong><button onClick={()=>setPosition(null)}>Reset position</button><button onClick={close} aria-label="Minimize Sales Assistant">Minimize</button></header>
 <div className="ac-contact"><b>{b?.firm||'Sales research'}</b>
 {balance&&<small>Team search · ${(balance.available/1e6).toFixed(2)} left</small>}</div>
 <div className="sales-assistant-body">
 {onSelect&&<details open={!contact}><summary>{contact?'Switch contact':'Open contact'}</summary><label>Current contact<select value={contact?.id||''} onChange={e=>onSelect(contacts.find(c=>c.id===e.target.value)||null)}><option value="">Choose a contact</option>{(contact&&!contacts.some(c=>c.id===contact.id)?[contact,...contacts]:contacts).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></details>}
 {!thread.messages.length&&!thread.asking&&<p className="ac-intro">{contact?'Ask about this business, find a stronger opener or check public sources.':'Choose a contact or enter a company website.'}</p>}
 <div role="log" aria-live="polite">{thread.messages.map((m,i)=><div key={i}><p className="ac-me">{m.q}</p><p className="sales-assistant-answer">{m.answer}</p>
 {m.sources?.map((u,n)=><a key={n} href={u} rel="noreferrer" target="_blank">{new URL(u).hostname} ↗ </a>)}</div>)}
 {thread.asking&&<><p className="ac-me">{thread.asking}</p><small>Checking evidence…</small></>}<div ref={end}/></div></div>
 <footer>
 {contact&&<div className="ac-prompts">{['Show proof','Who owns it?','Check reviews','If they’re busy'].map(q=><button type="button" key={q} disabled={!ready||!!thread.asking} onClick={()=>ask(q)}>{q}</button>)}</div>}
 <form onSubmit={e=>{e.preventDefault();ask(thread.prompt)}}><input ref={input} aria-label="Message Sales Assistant" placeholder={contact?'Ask about this contact':'Enter a public domain'} maxLength={600} value={thread.prompt} onChange={e=>change({prompt:e.target.value})}/><button disabled={!ready||!!thread.asking||!thread.prompt.trim()}>Send ↑</button></form>
 <small>Web questions use shared credit. Keep private details in notes.</small>
 <details key={key}><summary>Call notes</summary><textarea value={thread.notes} maxLength={6000} placeholder="Private working notes" onChange={e=>change({notes:e.target.value,saveMessage:''})}/>
 {contact&&<button type="button" disabled={!thread.notes?.trim()||thread.saving} onClick={saveNote}>{thread.saving?'Saving…':'Save note to contact'}</button>}
 {thread.saveMessage&&<p role="status">{thread.saveMessage}</p>}</details>
 </footer></aside>}</>
}
