import {useState,useRef,useEffect} from 'react'
import {recap,canWrite,replySubject,nextPromise,pickContacts} from '../data/salesConversations.js'
import Icon from './SalesConversationIcons.jsx'
import './salesConversationDesk.css'

const folders=['All','Inbox','Sent','Drafts','Calls']
const time=at=>new Date(at).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
function date(at){
 const d=new Date(at)
 return (d.toDateString()===new Date().toDateString()?'Today':d.toLocaleDateString('en-US',{month:'short',day:'numeric'}))+' · '+time(at)
}
function ago(at){
 const n=Math.round((Date.now()-at)/60000)
 return n<1?'Now':n<60?n+'m':n<1440?Math.floor(n/60)+'h':Math.floor(n/1440)+'d'
}
function duration(s){return s>0?[Math.floor(s/60)?Math.floor(s/60)+'m':'',s%60?s%60+'s':''].filter(Boolean).join(' '):''}
function Avatar({c}){return <span className={'av '+c.tone}>{c.name.split(' ').map(w=>w[0]).slice(0,2).join('')}</span>}
function label(e){
 if(!e)return 'No activity yet'
 if(e.private)return 'Private email'
 return e.kind==='Call'?e.outcome||'Call':e.kind==='Note'?e.notes:e.subject||'Untitled draft'
}
function glyph(e){
 return e?.private?'lock':e?.kind==='Call'?'phone':e?.kind==='Note'?'note':e?.kind==='Email'?e.direction==='in'?'email':'send':'edit'
}
function Blank({children}){return <div className="empty"><Icon name="inbox" size={26}/>{children}</div>}

export function LastConversation({events,tasks,onComplete}){
 const last=recap(events),promise=nextPromise(tasks)
 return <section className="recap" aria-label="Last call">
  <header><strong><Icon name="phone" size={15}/>Last call</strong>
   {last&&<><small>{date(last.at)}{last.seconds>0&&' · '+duration(last.seconds)}</small>
    <span className="badge">{last.outcome||'Logged'}</span></>}
  </header>
  {last?<><p>{last.text}</p>
    {last.previous&&<p><b>Previous conversation · {date(last.previous.at)}</b><br/>{last.previous.text}</p>}
    <small>{last.source}</small></>:<p>No calls logged yet.</p>}
  {promise&&<footer><Icon name="calendar" size={19}/>
   <div><b>Next promise</b><span>{promise.title}</span></div>
   <time>{date(promise.due??promise.due_at)}</time>
   {onComplete&&<button aria-label="Complete promise" title="Complete promise" onClick={()=>onComplete(promise)}><Icon name="check"/></button>}
  </footer>}
 </section>
}
function Touch({e,people,reply,open,allowed,contact}){
 const [expanded,toggle]=useState(open)
 const call=e.kind==='Call',email=e.kind==='Email',note=e.kind==='Note'
 const title=call?(e.direction==='in'?'Incoming call':'Outgoing call'):email?(e.direction==='in'?'Email received':'Email sent'):'Note added'
 const summary=call?recap([e]):null
 return <article className={'touch '+(call?'phone':note?'memo':'mail')}>
  <span className="bubble"><Icon name={glyph(e)} size={16}/></span>
  <div>
   <header><b>{title}</b><small>{email&&e.direction==='in'?contact.name:people[e.actor]?.name||'Team'} · {date(e.at)}</small></header>
   {e.private?<small>Private message · Only the mailbox owner can read it</small>:
   note?<p>{e.notes}</p>:<>
    <button className="subject" aria-expanded={expanded} onClick={()=>toggle(!expanded)}>
     {label(e)}{call&&e.seconds>0?' · '+duration(e.seconds):''}<Icon name={expanded?'up':'down'} size={15}/>
    </button>
    {expanded&&<>{call?<><p>{summary.text}</p><small>{summary.source}</small></>:<p>{e.body}</p>}
     {email&&allowed&&<button className="reply" onClick={()=>reply(e)}><Icon name="reply" size={15}/>Reply</button>}</>}
   </>}
  </div>
 </article>
}
function ContactList({rows,selected,choose}){
 return <div className="contactList">{rows.map(c=><button key={c.id} aria-current={selected===c.id?'true':undefined} onClick={()=>choose(c)}>
  <Avatar c={c}/><span className="who"><b>{c.name}</b><small>{c.company}</small>
   <span className="snippet">{c.top&&<Icon name={glyph(c.top)} size={13}/>}<span>{label(c.top)}</span></span></span>
  <span className="when">{c.top&&ago(c.top.at)}{nextPromise(c.tasks)&&<Icon name="calendar" size={15}/>}</span>
 </button>)}{!rows.length&&<Blank>No conversations here yet.</Blank>}</div>
}
const emptyDraft={subject:'',body:''}
function Composer({card,mailbox,draft,setDraft,close,submit,discard}){
 const [confirm,setConfirm]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const locked=useRef(false)
 const update=patch=>{setConfirm(false);setDraft({...draft,...patch,at:Date.now()})}
 async function send(e){
  e.preventDefault()
  if(locked.current)return
  if(!confirm){setConfirm(true);return}
  locked.current=true;setBusy(true)
  try{await submit()}catch{setError('Could not confirm sending. Check Sent before trying again.')}
  finally{locked.current=false;setBusy(false)}
 }
 function suggest(){
  const promised=nextPromise(card.tasks)
  const greeting='Hi '+card.name.split(' ')[0]+','
  const intent=promised?'I wanted to follow up on our conversation about '+card.company+'.':'I’m reaching out about '+card.company+'.'
  update({subject:draft.subject||'Following up with '+card.company,body:greeting+'\n\n'+intent+' Would you have time for a quick conversation this week?\n\nThanks,\n'+mailbox.name})
 }
 return <form className="composer" onSubmit={send}>
  <header><b>{draft.parent?'Reply':'New email'}</b><button type="button" disabled={busy} aria-label="Close and save draft" onClick={close}><Icon name="x"/></button></header>
  {nextPromise(card.tasks)&&<small>Remember · {nextPromise(card.tasks).title}</small>}
  <small>From {mailbox.email}</small><small>To {card.name} · {card.email}</small>
  <input aria-label="Subject" placeholder="Subject" maxLength={240} value={draft.subject} disabled={busy} required onChange={e=>update({subject:e.target.value})}/>
  <textarea aria-label="Message" placeholder="Write a message…" rows={6} maxLength={32000} value={draft.body} disabled={busy} required onChange={e=>update({body:e.target.value})}/>
  {confirm&&<p role="status">Simulate sending to {card.email}? No email will leave this preview.</p>}
  {error&&<p role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy||!draft.subject.trim()||!draft.body.trim()}><Icon name="send"/>{confirm?'Confirm simulation':'Preview send'}</button>
   {!draft.body&&<button type="button" onClick={suggest}>Suggest draft</button>}
   <button type="button" disabled={busy} onClick={close}>Save draft</button>
   <button type="button" disabled={busy} onClick={discard}>Discard</button>
  </footer>
 </form>
}
function CallPanel({card,close,save,hasNext}){
 const [outcome,setOutcome]=useState('Connected')
 const [notes,write]=useState(''),[follow,schedule]=useState(''),[due,setDue]=useState('')
 const [ended,end]=useState(false)
 const [seconds,tick]=useState(0)
 useEffect(()=>{
  if(ended)return
  const timer=setInterval(()=>tick(n=>n+1),1000)
  return ()=>clearInterval(timer)
 },[ended])
 function finish(e){
  e.preventDefault()
  const promise=follow.trim()?{title:follow.trim(),due:new Date(due).getTime(),category:'promise'}:null
  save({kind:'Call',direction:'out',outcome,notes:notes.trim(),seconds:['No answer','Left voicemail'].includes(outcome)?0:seconds},promise,e.nativeEvent.submitter?.value==='next')
 }
 return <form className="composer" onSubmit={finish}>
  <header><b>{ended?'Log call':'Simulated call · '+duration(seconds)}</b>
   <button type="button" onClick={close} aria-label="Cancel call"><Icon name="x"/></button></header>
  <small>{card.name} · {card.phone} · No live connection</small>
  <textarea aria-label="Call notes" placeholder="What did you discuss?" rows={3} maxLength={3000} value={notes} onChange={e=>write(e.target.value)}/>
  {!ended?<button className="hang" type="button" onClick={()=>end(true)}>End simulation</button>:<>
   <label>Outcome<select value={outcome} onChange={e=>setOutcome(e.target.value)}>
    {['Connected','Interested','Callback requested','Meeting requested','No answer','Left voicemail','Not interested','Do not call'].map(s=><option key={s}>{s}</option>)}
   </select></label>
   {!['Do not call','Not interested'].includes(outcome)&&<><label>Next promise<input placeholder="Optional follow-up" maxLength={240} value={follow} required={outcome==='Callback requested'} onChange={e=>schedule(e.target.value)}/></label>
   {follow.trim()&&<label>Due in your local time<input type="datetime-local" required value={due} onChange={e=>setDue(e.target.value)}/></label>}</>}
   <footer><button className="primary" disabled={outcome==='Callback requested'&&!follow.trim()}>Save outcome</button>
   {hasNext&&<button value="next" disabled={outcome==='Callback requested'&&!follow.trim()}>Save &amp; Next <Icon name="arrow"/></button>}</footer>
  </>}
 </form>
}

export default function SalesConversationDesk({actor,manager,people,cards,drafts,saveDraft,add,complete,check,connected,lastCheck}){
 const [folder,folderTo]=useState('All'),[query,search]=useState(''),[target,select]=useState('')
 const [panel,setPanel]=useState(''),[filter,show]=useState('All'),[list,showList]=useState(false)
 const [message,notify]=useState(''),[note,write]=useState('')
 const [recipient,find]=useState('')
 const rows=pickContacts(cards,actor,manager,folder,query,drafts)
 const current=rows.find(c=>c.id===target)||rows[0]
 const detail=useRef(null)
 const selectedId=current?.id
 useEffect(()=>{
  const box=detail.current
  if(!box||list)return
  box.scrollTop=0
  if(box.getBoundingClientRect().top<0)box.scrollIntoView({block:'start'})
 },[panel,selectedId,list])
 const options=pickContacts(cards,actor,manager,'All',recipient,drafts)
 // Preserve the selected conversation when a reply changes the inbox order.
 useEffect(()=>{if(!target&&selectedId)select(selectedId)},[target,selectedId])
 const mailbox=people[actor], draft=drafts[actor]?.[current?.id]||emptyDraft
 const canEmail=canWrite(current,actor,manager,connected)
 const busy=panel==='call'
 const feed=current?.events.filter(e=>filter==='All'||e.kind===filter)||[]
 function launch(mode){
  select(current.id)
  notify('')
  setPanel(mode)
 }
 function focus(id,mode=''){
  select(id);showList(false);show('All');setPanel(mode);write('');notify('')
 }
 function open(c){
  focus(c.id,folder==='Drafts'?'email':'')
 }
 function changeFolder(key){
  folderTo(key);select('');show('All');setPanel('');notify('');search('');showList(true)
 }
 function compose(c){
  search('');folderTo('All');focus(c.id,'email')
 }
 function remember(d){
  saveDraft(current.id,d&&(d.body||d.subject)?d:null)
 }
 function reply(e){
  select(current.id)
  if(draft!==emptyDraft&&draft.parent!==e.id){
   notify('A draft is already open for this contact. Send or discard it before replying.')
  }else{
   remember({parent:e.id,subject:replySubject(e.subject),body:'',at:Date.now()})
   notify('')
  }
  setPanel('email')
 }
 function send(){
  if(!canEmail||!draft.subject.trim()||!draft.body.trim())return
  add(current.id,{kind:'Email',direction:'out',subject:draft.subject.trim(),body:draft.body,parent:draft.parent,state:'accepted'})
  remember(null);folderTo('All');search('');focus(current.id);notify('Simulated email saved to Sent. No email was sent.')
 }
 function log(call,promise,next){
  const nextRow=rows[rows.findIndex(c=>c.id===current.id)+1]
  add(current.id,call,['Do not call','Not interested'].includes(call.outcome)?null:promise)
  folderTo('All');search('');focus(next&&nextRow?nextRow.id:current.id)
  notify('Call outcome saved in this preview.')
 }
 function sync(){if(current)select(current.id);notify(check()?'New sample reply received. Open Inbox to view it.':'Sample inbox is up to date.')}
 const blocked=!connected?'Connect a mailbox to send email.':!current?.email?'No email address on file.':!canEmail?'Email is restricted for this contact.':''
 return <div className={'conversationDesk '+(list?'showList':'showContact')}>
  <div className="toolbar">
   <h1>Communications</h1>
   <div className="actions">
    <button onClick={sync} disabled={busy||!connected||!!panel} title="Check sample replies" aria-label="Check replies"><Icon name="sync"/></button>
    <button disabled={busy||!connected} className="primary" onClick={()=>{find('');setPanel('picker');notify('');showList(false)}}><Icon name="edit"/>Compose</button>
   </div>
  </div>
  {message&&list&&<div role="status" className="listNotice">{message}</div>}
  <div className="workspace">
   <aside className="rail">
    <div className="mailbox"><span className="dot"/><div><b>{mailbox.email}</b><small>{connected?'Sample sync · '+time(lastCheck):'Reconnect mailbox'}</small></div></div>
    <label className="search"><Icon name="search"/><input type="search" aria-label="Search conversations" placeholder="Search contacts or subjects" value={query} disabled={busy} onChange={e=>{search(e.target.value);select('');setPanel('');show('All');notify('')}}/></label>
    <nav aria-label="Folders">{folders.map(f=><button disabled={busy} key={f} aria-pressed={folder===f} onClick={()=>changeFolder(f)}>{f}</button>)}</nav>
    {manager&&<small className="privacy"><Icon name="lock" size={14}/>Team activity · Private mail stays with its owner</small>}
    {busy?<Blank>Finish your call to switch contacts.</Blank>:<ContactList rows={rows} selected={current?.id} choose={open}/>}
   </aside>
   <main className="detail" ref={detail} key={current?.id||'none'}>
    <button disabled={busy} className="mobileBack" onClick={()=>{setPanel('');showList(true)}}><Icon name="back"/>Conversations</button>
    {message&&<div className="notice" role="status">{message}<button aria-label="Dismiss" onClick={()=>notify('')}><Icon name="x"/></button></div>}
    {panel==='picker'?<section className="picker">
     <header><h2>Choose a contact</h2><button aria-label="Cancel" onClick={()=>setPanel('')}><Icon name="x"/></button></header>
     <label className="search"><Icon name="search"/><input type="search" aria-label="Find recipient" value={recipient} placeholder="Name, company or email" onChange={e=>find(e.target.value)}/></label>
     {options.map(c=><button key={c.id} disabled={!canWrite(c,actor,manager,connected)} onClick={()=>compose(c)}><Avatar c={c}/><span>{c.name}<small>{c.company} · {!c.email?'Missing email':c.email_stop||c.declined?'Email restricted':c.email}</small></span><Icon name="arrow"/></button>)}
     {!options.length&&<Blank>No matching contacts.</Blank>}
    </section>:!current?<Blank>Choose a conversation or compose an email.</Blank>:<>
     <header className="person">
      <Avatar c={current}/><div className="personInfo"><h2>{current.name}</h2><p>{current.company} · {current.city}</p></div>
      <div className="actions">
       <button className="primary" disabled={busy||!!current.blocker||!current.phone} onClick={()=>launch('call')}><Icon name="phone"/>Call</button>
       <button disabled={busy||!canEmail} onClick={()=>launch('email')}><Icon name="email"/>{draft===emptyDraft?'Email':'Edit draft'}</button>
      </div>
     </header>
     <div className="metadata"><span>{current.phone||'No phone'}</span><span>{current.email}</span>{manager&&<span>Owner · {people[current.owner].name}</span>}</div>
     {current.research&&<details className="research"><summary>Contact brief</summary><p>{current.research}</p></details>}
     {blocked&&<small>{blocked}</small>}{current.blocker&&<small>Calling restricted · {current.blocker}</small>}
     {panel==='email'&&canEmail&&<Composer card={current} mailbox={mailbox} draft={draft} setDraft={remember}
      close={()=>{setPanel('');notify(draft===emptyDraft?'No changes.':'Draft saved until this preview closes.')}} submit={send} discard={()=>{remember(null);setPanel('')}}/>}
     {busy&&<CallPanel card={current} close={()=>setPanel('')} save={log} hasNext={rows.at(-1)?.id!==current.id}/>}
     <LastConversation events={current.events} tasks={current.tasks} onComplete={!busy&&current.owner===actor?p=>complete(current.id,p):null}/>
     <div className="timelineTitle"><h3>Timeline</h3><button disabled={busy} onClick={()=>launch(panel==='note'?'':'note')}><Icon name="note" size={15}/>Add note</button></div>
     {panel==='note'&&<form className="composer" onSubmit={e=>{e.preventDefault();if(note.trim()){add(current.id,{kind:'Note',notes:note.trim()});focus(current.id)}}}>
      <textarea aria-label="Contact note" rows={3} value={note} placeholder="Add a note to this contact" maxLength={3000} onChange={e=>write(e.target.value)}/>
      <footer><button disabled={!note.trim()}>Save note</button><button type="button" onClick={()=>{write('');setPanel('')}}>Cancel</button></footer>
     </form>}
     <nav aria-label="Timeline filter">{['All','Call','Email','Note'].map(k=><button key={k} aria-pressed={filter===k} onClick={()=>show(k)}>{k==='All'?'All activity':k+'s'}</button>)}</nav>
     <div className="timeline">{feed.map((e,i)=><Touch key={e.id+filter+folder} e={e} people={people} contact={current} reply={reply} allowed={!busy&&canEmail} open={i===0||e.id===current.top?.id}/>)}
      {!feed.length&&<Blank>No activity in this view.</Blank>}
     </div>
    </>}
   </main>
  </div>
 </div>
}
