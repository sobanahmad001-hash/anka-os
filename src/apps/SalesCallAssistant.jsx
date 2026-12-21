import {researchIntent,discoveryQuestion} from '../data/salesSearchIntent.js'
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
 needs_identity:'Add the public business name or paste its website so I can check it.',
 blocked:'This record is unavailable for web research.',
 failed:'The search was unsuccessful. No automatic retry.',
 unreadable:'I couldn’t read that page. Check the website address.'
}
function researchReply(data){
 const r=data.report||{},answer=r.answer
 if(status[data.outcome]&&!r.flexWait)return {answer:status[data.outcome]}
 if(r.unconfirmed)return {answer:'Possible websites only. I could not match a phone or street address to this contact. Check the links before using them. Nothing was added to the brief.',sources:r.links?.slice(0,4)}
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
 useEffect(()=>{
  function checkWebsite(e){
   if(e.detail!==contact?.id)return
   setOpen(true)
   if(ready)ask(b?.site?'Check website':'Find website')
  }
  window.addEventListener('sales-website-request',checkWebsite)
  return ()=>window.removeEventListener('sales-website-request',checkWebsite)
 })
 function nextStep(){
  const next=(tasks||[]).filter(t=>!t.completed_at).sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at))[0]
  const answer=next?'Check the history before acting. '+next.title+(next.due_at?' · '+new Date(next.due_at).toLocaleString():''):
   'No open contact task found. Check business promises and replies in My Day before starting outreach.'
  change({messages:[...thread.messages,{q:'Next task',answer}].slice(-40)})
 }
 async function ask(value,mode='auto'){
  const q=value.trim()
  if(!q||!ready||inFlight.current.has(key))return
  inFlight.current.add(key)
  let intent=researchIntent(q,row,mode)
  if(intent.kind==='find'&&b?.scan?.report?.discovered)intent={kind:'provided',origin:b.scan.report.discovered}
  change({prompt:'',asking:q,action:intent.kind==='web'||intent.kind==='find'?'Searching the web…':intent.kind==='local'?'Checking evidence…':'Reading website…'})
  let result
  try{
   const allowed=contact&&!row.blocker&&!row.declined
   function publish(fields){
    window.dispatchEvent(new CustomEvent('sales-research-result',{detail:{contact:key,...fields}}))
   }
   function siteReply(site){
    const brief=prepareBrief(row||{details:{}},null,site)
    const r=site.report
    if(!r?.pages?.length)return researchReply(site)
    const lines=[r.discovered?'Matched website · '+new URL(r.discovered).hostname:contact?'Website check':'Standalone website check',
      ...brief.checks.map(c=>c.title+' · '+c.proof),
      !brief.checks.length&&(brief.quote||'No specific issue verified. Use a discovery question.'),
      '“'+brief.opener+'”',brief.service]
    return {answer:lines.filter(Boolean).join('\n'),sources:[...new Set([brief.url,...r.pages.map(p=>p.url)].filter(Boolean))].slice(0,5)}
   }
   if(contact&&!allowed&&intent.kind!=='local'){
    result={answer:'Research is unavailable for this restricted contact.'}
   }else if(intent.kind==='provided'||intent.kind==='site'){
    const direct=intent.kind==='provided'
    const site=direct?await webCheck({method:'site',action:'run',...(contact?{contact:key,candidate:intent.origin}:{site:intent.origin})}):await prepareSite(actorId,row,true)
    if(site?.report?.pages?.length){
     result=siteReply(site)
     if(contact&&(!direct||site.report.discovered))publish({site})
    }else if(site?.report?.unconfirmed||!site||['unavailable','pending','blocked'].includes(site?.outcome)){
     result=site?.outcome==='unavailable'?{answer:'Website check unavailable. Try again later.'}:researchReply(site||{})
    }else{
     result={answer:'I couldn’t verify this website. Use Search web to check public sources or paste another business domain.',sources:site.report?.links||[]}
    }
   }else{
    result=intent.kind==='local'?replyFor(q,b,row,activities||row?.history,tasks||row?.tasks,thread.notes):{answer:'',search:true}
    if(result.search&&allowed){
     change({asking:q,action:'Searching the web…',prompt:''})
     const question=intent.kind==='find'?discoveryQuestion:intent.question||q
     const deep=await webCheck({contact:key,action:'run',method:'search',question})
     result=researchReply(deep)
     if(deep.report?.discovered&&['complete','review'].includes(deep.outcome)){
      const match=siteReply(deep)
      result=deep.report.answer?{answer:match.answer+'\n\n'+result.answer,sources:[...new Set([...match.sources,...result.sources])]}:match
     }
     if(deep.report&&!deep.report.unconfirmed&&['complete','review'].includes(deep.outcome||'complete')){
      publish({deep,...(deep.report.discovered?{site:deep}:{})})
     }
     checkBalance()
    }else if(result.search&&!allowed)result={answer:'No live search for this restricted contact.'}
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
 {!thread.messages.length&&!thread.asking&&<p className="ac-intro">{contact?'Ask about the contact, next step or meeting. Use Search web for new evidence.':'Choose a contact or enter a company website.'}</p>}
 <div role="log" aria-live="polite">{thread.messages.map((m,i)=><div key={i}><p className="ac-me">{m.q}</p><p className="sales-assistant-answer">{m.answer}</p>
 {m.sources?.map((u,n)=><a key={n} href={u} rel="noreferrer" target="_blank">{new URL(u).hostname} ↗ </a>)}</div>)}
 {thread.asking&&<><p className="ac-me">{thread.asking}</p><small>{thread.action}</small></>}<div ref={end}/></div></div>
 <footer>
 {contact&&<div className="ac-prompts"><button type="button" disabled={!ready||!!thread.asking} onClick={nextStep}>Next task</button>{[b?.site?'Check website':'Find website','Show proof','Talking points','Check reviews','Meeting prep'].map(q=><button type="button" key={q} disabled={!ready||!!thread.asking} onClick={()=>ask(q)}>{q}</button>)}<button type="button" className="ac-web" disabled={!ready||!!thread.asking} onClick={()=>ask(thread.prompt.trim()||'Search web for a sourced pre-call audit of this business, including its website, local listings, reviews and social presence.','web')}>Search web ↗</button></div>}
 <form onSubmit={e=>{e.preventDefault();ask(thread.prompt)}}><input ref={input} aria-label="Message Sales Assistant" placeholder={contact?'Ask about this contact':'Enter a public domain'} maxLength={600} value={thread.prompt} onChange={e=>change({prompt:e.target.value})}/><button disabled={!ready||!!thread.asking||!thread.prompt.trim()}>Send ↑</button></form>
 <small>Website checks are free. Finding sites and searching the web use team credit. Keep notes private.</small>
 <details key={key}><summary>Working notes</summary><textarea value={thread.notes} maxLength={6000} placeholder="Private working notes" onChange={e=>change({notes:e.target.value,saveMessage:''})}/>
 {contact&&<button type="button" disabled={!thread.notes?.trim()||thread.saving} onClick={saveNote}>{thread.saving?'Saving…':'Save note to contact'}</button>}
 {thread.saveMessage&&<p role="status">{thread.saveMessage}</p>}</details>
 </footer></aside>}</>
}
