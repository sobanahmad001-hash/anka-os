import SalesAudit from './SalesAudit.jsx'
import {industryFor} from '../data/salesAudit.js'
import {useEffect,useRef,useState} from 'react'
import {boundedPosition,contactReply} from '../data/salesCallAssistant.js'
import SalesCompanyQuestion from './SalesCompanyQuestion.jsx'

export default function SalesCallAssistant({actorId,contact,activities,tasks,ready,contacts,onSelect}){
 const [open,setOpen]=useState(false),[position,setPosition]=useState(null),[threads,setThreads]=useState({})
 const panel=useRef(null),launcher=useRef(null),drag=useRef(null),input=useRef(null),end=useRef(null)
 const key=contact?.id||'scratch',thread=threads[key]||{notes:'',prompt:'',messages:[]}
 const industry=thread.industry ?? industryFor(contact?.details?.industry || thread.notes)
 const auditRef=useRef(null)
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
 function ask(question){if(!question.trim()||!ready)return
  if(/audit|talking points|pre.call|research brief/i.test(question))return showAudit(question)
  change({prompt:'',messages:[...thread.messages,{q:question.trim(),answer:contactReply(question,contact,activities,tasks,thread.notes)}]})
 }
 return <><button ref={launcher} className="sales-assistant-launch" type="button" aria-expanded={open} aria-controls="sales-call-assistant" onClick={()=>open?close():setOpen(true)}>Sales Assistant</button>
 {open&&<aside ref={panel} id="sales-call-assistant" className="sales-assistant-panel" aria-label="Sales Assistant" style={position?{...position,right:'auto',bottom:'auto'}:undefined} onKeyDown={e=>{if(e.key==='Escape')close()}}>
 <header><strong onPointerDown={e=>{if(e.button!==0)return;const r=panel.current.getBoundingClientRect();drag.current={x:e.clientX-r.left,y:e.clientY-r.top};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={move} onLostPointerCapture={()=>{drag.current=null}}>Sales Assistant</strong><button onClick={()=>setPosition(null)}>Reset position</button><button onClick={close} aria-label="Minimize Sales Assistant">Minimize</button></header>
 <div className="sales-assistant-body"><label>Current contact<select value={contact?.id||''} onChange={e=>onSelect(contacts.find(c=>c.id===e.target.value)||null)}><option value="">Unassigned call notes</option>{(contact&&!contacts.some(c=>c.id===contact.id)?[contact,...contacts]:contacts).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label>Call notes <textarea value={thread.notes} maxLength={6000} placeholder="Paste contact details or notes for this call" onChange={e=>change({notes:e.target.value})}/></label>
 <small>Uses your CRM records and notes. This conversation lasts until you leave Sales.</small>
 <div ref={auditRef}>{thread.audit&&<SalesAudit industry={industry} contact={contact} notes={thread.notes} activities={activities} tasks={tasks} research={thread.research} onIndustry={value=>change({industry:value,research:null})}/>}</div>
 <div role="log" aria-live="polite">{thread.messages.map((m,i)=><div key={i}><p><b>You</b> · {m.q}</p><p className="sales-assistant-answer">{m.answer}</p></div>)}<div ref={end}/></div></div>
 <footer><div>{['Pre-call audit','Call brief','Recent activity','Open follow-ups'].map(q=><button key={q} disabled={!ready} onClick={()=>ask(q)}>{q}</button>)}</div><form onSubmit={e=>{e.preventDefault();ask(thread.prompt)}}><input ref={input} aria-label="Message Sales Assistant" placeholder="Ask about this contact" maxLength={1200} value={thread.prompt} onChange={e=>change({prompt:e.target.value})}/><button disabled={!ready||!thread.prompt.trim()}>Ask records</button></form>
 {contact&&<SalesCompanyQuestion actorId={actorId} key={contact.id+':'+industry} contact={contact} question={thread.prompt} industry={thread.audit?industry:''} onResearch={research=>{setThreads(all=>({...all,[key]:{...all[key],research}}));requestAnimationFrame(()=>auditRef.current?.scrollIntoView({block:'start'}))}} onAnswer={(q,answer)=>setThreads(all=>{const current=all[key]||thread;return {...all,[key]:{...current,prompt:current.prompt===q?'':current.prompt,messages:[...current.messages,{q,answer}]}}})}/>}</footer>
 </aside>}</>
}
