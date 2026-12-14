import {prepareActivity} from '../data/salesActivitySave.js'
import {supabase} from '../lib/supabase'
import SalesWebAudit from './SalesWebAudit.jsx'
import SalesAudit from './SalesAudit.jsx'
import {industryFor} from '../data/salesAudit.js'
import {useEffect,useRef,useState} from 'react'
import {boundedPosition,contactReply} from '../data/salesCallAssistant.js'
import SalesCompanyQuestion from './SalesCompanyQuestion.jsx'

export default function SalesCallAssistant({actorId,contact,activities,tasks,ready,contacts,onSelect,onNoteSaved}){
 const [open,setOpen]=useState(false),[position,setPosition]=useState(null),[threads,setThreads]=useState({})
 const panel=useRef(null),launcher=useRef(null),drag=useRef(null),input=useRef(null),end=useRef(null)
 const key=contact?.id||'scratch',thread=threads[key]||{notes:'',prompt:'',messages:[]}
 const industry=thread.industry ?? industryFor(contact?.details?.industry || thread.notes)
 const auditRef=useRef(null), pending=useRef(new Map())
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
 function showAudit(question=''){
  const choice=industryFor(question)||industry
  change({audit:true,industry:choice,research:choice===industry?thread.research:null,prompt:question?'':thread.prompt})
  requestAnimationFrame(()=>auditRef.current?.scrollIntoView({block:'start'}))
 }
 function change(update){setThreads(all=>({...all,[key]:{...thread,...update}}))}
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
 function showWeb(question=''){
  const site=question.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?/i)?.[0]||''
  const match=!site&&question.trim().match(/^(?:search(?: for)?|look up|research|find)\s+(.+?)\s+in\s+([^?!]+)[?!]?$/i)
  change({web:true,site,firm:match?.[1]||'',city:match?.[2]||'',webKey:(thread.webKey||0)+1,prompt:question?'':thread.prompt})
  requestAnimationFrame(()=>auditRef.current?.scrollIntoView({block:'start'}))
 }
 function ask(question){if(!question.trim()||!ready)return
  if(/\b(?:web|website|site|search|pitch|online|look up|find|research|owner|domain)\b|\.[a-z]{2,}\b/i.test(question))return showWeb(question)
  if(/audit|talking points|pre.call|research brief/i.test(question))return showAudit(question)
  change({prompt:'',messages:[...thread.messages,{q:question.trim(),answer:contactReply(question,contact,activities,tasks,thread.notes)}]})
 }
 return <><button ref={launcher} className="sales-assistant-launch" type="button" aria-expanded={open} aria-controls="sales-call-assistant" onClick={()=>open?close():setOpen(true)}>Sales Assistant</button>
 {open&&<aside ref={panel} id="sales-call-assistant" className="sales-assistant-panel" aria-label="Sales Assistant" style={position?{...position,right:'auto',bottom:'auto'}:undefined} onKeyDown={e=>{if(e.key==='Escape')close()}}>
 <header><strong onPointerDown={e=>{if(e.button!==0)return;const r=panel.current.getBoundingClientRect();drag.current={x:e.clientX-r.left,y:e.clientY-r.top};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={move} onLostPointerCapture={()=>{drag.current=null}}>Sales Assistant</strong><button onClick={()=>setPosition(null)}>Reset position</button><button onClick={close} aria-label="Minimize Sales Assistant">Minimize</button></header>
 <div className="sales-assistant-body"><label>Current contact<select value={contact?.id||''} onChange={e=>onSelect(contacts.find(c=>c.id===e.target.value)||null)}><option value="">Unassigned call notes</option>{(contact&&!contacts.some(c=>c.id===contact.id)?[contact,...contacts]:contacts).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label>Assistant notes <textarea value={thread.notes} maxLength={6000} placeholder="Paste contact details or notes for this call" onChange={e=>change({notes:e.target.value,saveMessage:''})}/></label>
 {contact?<button type="button" disabled={!thread.notes?.trim()||thread.saving} onClick={saveNote}>{thread.saving?'Saving…':'Save note to contact'}</button>:<small>Select a contact to save these notes to its history.</small>}
 {thread.saveMessage&&<p role="status">{thread.saveMessage}</p>}
 <small>Chat uses notes and CRM records. Website checks require confirmation. Entering a domain or business search opens a private scratch check.</small>
 <div ref={auditRef}>{thread.web&&<SalesWebAudit key={key+':'+thread.webKey} contact={thread.site||thread.firm?null:contact} initialSite={thread.site} initialName={thread.firm} initialCity={thread.city}/>} {thread.audit&&<SalesAudit industry={industry} contact={contact} notes={thread.notes} activities={activities} tasks={tasks} research={thread.research} onResult={research=>setThreads(all=>({...all,[key]:{...all[key],research}}))} onIndustry={value=>change({industry:value,research:null})}/>}</div>
 <div role="log" aria-live="polite">{thread.messages.map((m,i)=><div key={i}><p><b>You</b> · {m.q}</p><p className="sales-assistant-answer">{m.answer}</p></div>)}<div ref={end}/></div></div>
 <footer><div><button onClick={()=>showWeb(thread.prompt)}>Website &amp; pitch</button>{['Pre-call audit','Call brief','Recent activity','Open follow-ups'].map(q=><button key={q} disabled={!ready} onClick={()=>ask(q)}>{q}</button>)}</div><form onSubmit={e=>{e.preventDefault();ask(thread.prompt)}}><input ref={input} aria-label="Message Sales Assistant" placeholder="Ask about this contact" maxLength={1200} value={thread.prompt} onChange={e=>change({prompt:e.target.value})}/><button disabled={!ready||!thread.prompt.trim()}>Ask</button></form>
 {contact&&<SalesCompanyQuestion actorId={actorId} key={contact.id+':'+industry} contact={contact} question={thread.prompt} onAnswer={(q,answer)=>setThreads(all=>{const current=all[key]||thread;return {...all,[key]:{...current,prompt:current.prompt===q?'':current.prompt,messages:[...current.messages,{q,answer}]}}})}/>}</footer>
 </aside>}</>
}
