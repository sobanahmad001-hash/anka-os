import {IncomingHistory} from "./SalesIncoming.jsx"
import CampaignReplies from './CampaignReplies.jsx'
import {supabase} from '../lib/supabase'
import {MyMailbox} from './SalesMailbox.jsx'
import {CheckedDial,useDialBusy} from './SalesEmbeddedDialer.jsx'
import {mailbox as mailboxRequest,sendMessage} from '../data/salesMailboxClient.js'
import {useState,useRef,useEffect} from 'react'
import {recap,visibleEvents,canWrite,replySubject,nextPromise,pickContacts} from '../data/salesConversations.js'
import Icon from './SalesConversationIcons.jsx'
import './salesConversationDesk.css'

const folders=['All','Inbox','Sent','Drafts','Calls']
const time=at=>new Date(at).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
function date(at){
 const d=new Date(at)
 return (d.toDateString()===new Date().toDateString()?'Today':d.toLocaleDateString('en-US',{month:'short',day:'numeric'}))+' · '+time(at)
}
function ago(at){
 const n=Math.round((Date.now()-new Date(at))/60000)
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
   {onComplete&&<button aria-label="Review promise on contact" title="Review promise on contact" onClick={()=>onComplete(promise)}><Icon name="check"/></button>}
  </footer>}
 </section>
}
function Touch({e,people,reply,open,allowed,contact}){
 const [expanded,toggle]=useState(open)
 const call=e.kind==='Call',email=e.kind==='Email',note=e.kind==='Note'
 const title=call?(['in','incoming','inbound'].includes(e.direction)?'Incoming call':'Outgoing call'):email?(e.direction==='in'?'Email received':'Email sent'):'Note added'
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
     {email&&allowed&&e.peer===contact.email&&<button className="reply" onClick={()=>reply(e)}><Icon name="reply" size={15}/>Reply</button>}</>}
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
 const update=patch=>{setError('');setConfirm(false);setDraft({...draft,...patch,at:Date.now()})}
 async function send(e){
  e.preventDefault()
  if(locked.current)return
  if(!confirm){setConfirm(true);return}
  locked.current=true;setBusy(true)
  try{await submit()}catch(err){setError(err.message)}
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
  {confirm&&<p role="status">Send this email to {card.email} from {mailbox.email}?</p>}
  {error&&<p role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy||!draft.subject.trim()||!draft.body.trim()}><Icon name="send"/>{confirm?'Confirm send':'Review email'}</button>
   {!draft.body&&<button type="button" onClick={suggest}>Suggest draft</button>}
   <button type="button" disabled={busy} onClick={close}>Save draft</button>
   <button type="button" disabled={busy} onClick={discard}>Discard</button>
  </footer>
 </form>
}
async function page(org,target,page_no){
 const {data,error}=await supabase.rpc('sales_conversation_desk',{company:org,target,page_no})
 if(error||!Array.isArray(data))throw Error('Could not load conversations. Check your Sales access and try again.')
 return data
}

export default function SalesConversationDesk({org,actor,manager,revision,onOpen}){
 const [cards,setCards]=useState([]),[failure,fail]=useState('')
 const [status,setStatus]=useState(null),[version,refresh]=useState(0)
 const [folder,folderTo]=useState('All'),[query,search]=useState(''),[target,select]=useState('')
 const [panel,setPanel]=useState(''),[filter,show]=useState('All'),[list,showList]=useState(false)
 const [message,notify]=useState(''),[note,write]=useState('')
 const [recipient,find]=useState(''),[thread,setThread]=useState(null),[pages,extend]=useState(1)
 const [saving,setSaving]=useState(false),lock=useRef(false),noteRequest=useRef(null)
 const calling=useDialBusy()
 const busy=saving||calling
 const storage='sales:drafts:'+org+':'+actor
 const [saved,save]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storage))||{}}catch{return {}}})
 const drafts={[actor]:Object.fromEntries(cards.filter(c=>saved[c.id]?.peer===c.email&&saved[c.id]?.sender===status?.address).map(c=>[c.id,saved[c.id]]))}
 const connected=!!(status?.connected&&!status.reconnect&&status.delivery)
 const mailbox={email:status?.address||'My email',name:status?.address?.split('@')[0]||''}
 const people={[actor]:{name:'You'}}
 const rows=pickContacts(cards,actor,manager,folder,query,drafts)
 const selected=rows.find(c=>c.id===target)||rows[0]
 const selectedId=selected?.id
 const detail=useRef(null)
 const current=selected&&thread?.id===selectedId?{...selected,...thread}:selected
 const loaded=!!selectedId&&thread?.id===selectedId
 const [checking,setChecking]=useState(false),[lastCheck,checked]=useState(null)
 const syncing=useRef(false)
 useEffect(()=>{
  let live=true
  async function load(){
   const items=[]
   for(let index=0;live;index++){
    const batch=await page(org,null,index)
    items.push(...batch)
    if(batch.length<300)break
   }
   if(live){setCards(items);fail('')}
  }
  load().catch(e=>{if(live){setCards([]);fail(e.message)}})
  return ()=>{live=false}
 },[org,revision,version])
 useEffect(()=>{
  let live=true
  async function read(){
   if(!selectedId){setThread(null);return}
   const [[card],board]=await Promise.all([page(org,selectedId,0),supabase.rpc('sales_work_board',{org,target:selectedId})])
   const row=board.data?.rows?.find(r=>r.id===selectedId)
   if(!card||!row||board.error)throw Error('Contact unavailable. Refresh conversations.')
   const verification=row.intel?.report?.verification
   card.email_stop ||= row.email_stop||(verification?.status==='invalid'&&verification.value?.trim().toLowerCase()===card.email)
   card.blocker ||= row.blocker||(!manager&&row.tasks?.some(t=>t.assignee&&t.assignee!==actor)?'Waiting on another team member':null)
   card.research ||= row.preparation?.pitch?.opening||row.details?.brief
   card.company ||= typeof row.details?.company==='string'&&row.details.company||card.name
   for(let i=1;live&&i<pages&&card.more;i++){
    const [next]=await page(org,selectedId,i)
    card.events.push(...next.events)
    card.more=next.more
   }
   card.events=visibleEvents({...card,events:[...new Map(card.events.map(e=>[e.id,e])).values()]},actor,manager)
   if(live)setThread(card)
  }
  read().catch(e=>{if(live){setThread(null);notify(e.message)}})
  return ()=>{live=false}
 },[org,selectedId,revision,version,actor,manager,pages])
 useEffect(()=>{extend(1);write('')},[selectedId])
 useEffect(()=>{
  const box=detail.current
  if(!box||list)return
  box.scrollTop=0
  if(box.getBoundingClientRect().top<0)box.scrollIntoView({block:'start'})
 },[panel,selectedId,list])
 const options=pickContacts(cards,actor,manager,'All',recipient,drafts)
 // Preserve the selected conversation when a reply changes the inbox order.
 useEffect(()=>{if(target!==selectedId&&selectedId)select(selectedId)},[target,selectedId])
 const draft=drafts[actor]?.[current?.id]||emptyDraft
 const canEmail=loaded&&canWrite(current,actor,manager,connected)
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
  const next={...saved}
  if(d&&(d.body||d.subject))next[current.id]={...d,peer:current.email,sender:status.address}
  else delete next[current.id]
  save(next)
  try{sessionStorage.setItem(storage,JSON.stringify(next))}catch{notify('Storage unavailable. Keep this screen open to keep your draft.')}
 }
 function reply(e){
  select(current.id)
  if(draft!==emptyDraft){
   notify('A draft is already open for this contact. Send or discard it before replying.')
  }else{
   remember({parent:e.id,subject:replySubject(e.subject),body:'',at:Date.now()})
   notify('')
  }
  setPanel('email')
 }
 async function perform(action){
  if(lock.current||calling)return
  lock.current=true;setSaving(true);notify('')
  try{await action()}catch(e){notify(e.message)}
  finally{lock.current=false;setSaving(false)}
 }
 async function send(){
  if(!canEmail||!draft.subject.trim()||!draft.body.trim()||draft.peer!==current.email||lock.current)return
  lock.current=true;setSaving(true)
  try{
   const result=await sendMessage(org,actor,{contact:current.id,expected:draft.peer,subject:draft.subject.trim(),body:draft.body,parent:draft.parent||null})
   if(result.state!=='accepted')throw Error(result.state==='rejected'?'Mail server rejected this message.':'Delivery unconfirmed. Check your mailbox before retrying.')
   remember(null);folderTo('All');search('');focus(current.id);notify('Mail server accepted the message.')
   refresh(n=>n+1)
  }finally{lock.current=false;setSaving(false)}
 }
 function saveNote(e){
  e.preventDefault()
  if(!note.trim())return
  perform(async()=>{
   const key=JSON.stringify([current.id,note])
   if(noteRequest.current?.key!==key)noteRequest.current={key,id:crypto.randomUUID()}
   const {error}=await supabase.rpc('sales_work_action',{target:current.id,request_id:noteRequest.current.id,p:{op:'log',kind:'Note',note:note.trim()}})
   if(error)throw error
   noteRequest.current=null
   focus(current.id);notify('Note saved.');refresh(n=>n+1)
  })
 }
 function openRecord(){
  perform(async()=>{
   const {data,error}=await supabase.from('sales_records').select('*').eq('organization_id',org).eq('id',current.id).eq('archived',false).single()
   if(error||!data)throw Error('Contact unavailable. Refresh conversations.')
   onOpen(data)
  })
 }
 const canSync=!!(status?.connected&&!status.reconnect&&status.can_sync)
 async function sync(c,manual){
  if(syncing.current||!c?.email)return
  syncing.current=true;setChecking(true)
  try{
   const result=await mailboxRequest('sync',{org,contact:c.id,expected:c.email})
   checked({id:c.id,at:Date.now()})
   if(manual)notify(result.more?'Check again for older messages.':'Replies checked for '+c.name+'.')
   if(manual||result.count)refresh(n=>n+1)
  }catch(e){if(manual)notify(e.message)}
  finally{syncing.current=false;setChecking(false)}
 }
 // One read-only IMAP lookup at a time while Communications is visible.
 const queue=useRef(0)
 useEffect(()=>{
  if(!canSync||!cards.length)return
  const eligible=cards.filter(c=>c.email)
  const timer=setInterval(()=>{
   if(!document.hidden&&eligible.length&&!syncing.current)sync(eligible[queue.current++%eligible.length],false)
  },60000)
  return ()=>clearInterval(timer)
 },[canSync,cards,org])
 const blocked=!loaded?'':!connected?'Connect a mailbox to send email.':!current?.email?'No email address on file.':!canEmail?'Email is restricted for this contact.':''
 return <div className={'conversationDesk '+(list?'showList':'showContact')}>
  <div className="toolbar">
   <h1>Communications</h1>
   <div className="actions">
    <button onClick={()=>sync(current,true)} disabled={busy||checking||!canSync||!loaded||!current?.email||!!panel} title="Check replies for selected contact" aria-label="Check replies"><Icon name="sync"/></button>
    <button disabled={busy||!connected} className="primary" onClick={()=>{find('');setPanel('picker');notify('');showList(false)}}><Icon name="edit"/>Compose</button>
   </div>
  </div>
  <CampaignReplies key={org+actor+manager} org={org} manager={manager} disabled={busy||!!panel}
   onContact={id=>{
    if(!cards.some(c=>c.id===id)){refresh(n=>n+1);notify('Refresh contact details and reopen the reply.');return}
    folderTo('All');search('');focus(id)
   }}/>
  <IncomingHistory org={org} revision={revision} choose={id=>{if(!busy){search('');folderTo('All');focus(id);refresh(n=>n+1)}}}/>
  <details className="account" open={!status?.connected||status?.reconnect}>
   <summary>My email · {status?.address||'Mailbox settings'}</summary>
   <MyMailbox org={org} onStatus={setStatus}/>
  </details>
  {failure&&<p role="alert">{failure} <button onClick={()=>refresh(n=>n+1)}>Retry</button></p>}
  {message&&list&&<div role="status" className="listNotice">{message}</div>}
  <div className="workspace">
   <aside className="rail">
    <div className="mailbox"><span className="dot"/><div><b>{mailbox.email}</b><small>{checking?'Checking replies…':!connected?'Connect mailbox':lastCheck?.id===selectedId&&lastCheck?'Checked · '+time(lastCheck.at):'Connected'}</small></div></div>
    <label className="search"><Icon name="search"/><input type="search" aria-label="Search conversations" placeholder="Search contacts or subjects" value={query} disabled={busy} onChange={e=>{search(e.target.value);select('');setPanel('');show('All');notify('')}}/></label>
    <nav aria-label="Folders">{folders.map(f=><button disabled={busy} key={f} aria-pressed={folder===f} onClick={()=>changeFolder(f)}>{f}</button>)}</nav>
    {manager&&<small className="privacy"><Icon name="lock" size={14}/>Team activity · Private mail stays with its owner</small>}
    {busy?<Blank>{calling?'Finish your call to switch contacts.':'Saving…'}</Blank>:<ContactList rows={rows} selected={current?.id} choose={open}/>}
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
      <Avatar c={current}/><div className="personInfo"><h2>{current.name}</h2><p>{[current.company!==current.name&&current.company,current.city].filter(Boolean).join(' · ')}</p></div>
      <div className="actions">
       {loaded&&!current.blocker&&current.phone?<CheckedDial id={current.id} compact/>:<button disabled><Icon name="phone"/>Call</button>}
       <button disabled={busy||!canEmail} onClick={()=>launch('email')}><Icon name="email"/>{draft===emptyDraft?'Email':'Edit draft'}</button>
      </div>
     </header>
     <div className="metadata"><span>{current.phone||'No phone'}</span><span>{current.email}</span>{manager&&<span>Owner · {people[current.owner]?.name||(current.owner?'Team member':'Unassigned')}</span>}</div>
     <button disabled={busy} onClick={openRecord}>Open contact · Log outcome</button>
     {typeof current.research==='string'&&current.research&&<details className="research"><summary>Contact brief</summary><p>{current.research}</p></details>}
     {blocked&&<small>{blocked}</small>}{current.blocker&&<small>Calling restricted · {current.blocker}</small>}
     {panel==='email'&&canEmail&&<Composer card={current} mailbox={mailbox} draft={draft} setDraft={remember}
      close={()=>{setPanel('');notify(draft===emptyDraft?'No changes.':'Draft saved for this tab.')}} submit={send} discard={()=>{remember(null);setPanel('')}}/>}

     {loaded?<LastConversation events={current.events} tasks={current.tasks} onComplete={!busy?openRecord:null}/>:<p>Opening conversation…</p>}
     <div className="timelineTitle"><h3>Timeline</h3><button disabled={busy||!loaded} onClick={()=>launch(panel==='note'?'':'note')}><Icon name="note" size={15}/>Add note</button></div>
     {panel==='note'&&<form className="composer" onSubmit={saveNote}>
      <textarea aria-label="Contact note" rows={3} value={note} placeholder="Add a note to this contact" maxLength={3000} onChange={e=>write(e.target.value)}/>
      <footer><button disabled={busy||!note.trim()}>Save note</button><button type="button" onClick={()=>{write('');setPanel('')}}>Cancel</button></footer>
     </form>}
     <nav aria-label="Timeline filter">{['All','Call','Email','Note'].map(k=><button key={k} aria-pressed={filter===k} onClick={()=>show(k)}>{k==='All'?'All activity':k+'s'}</button>)}</nav>
     {loaded&&<div className="timeline">{feed.map((e,i)=><Touch key={e.id+filter+folder} e={e} people={people} contact={current} reply={reply} allowed={!busy&&canEmail} open={i===0||e.id===current.top?.id}/>)}
      {!feed.length&&<Blank>No activity in this view.</Blank>}
     {current.more&&<button disabled={busy} onClick={()=>extend(n=>n+1)}>Load older activity</button>}
     </div>}
    </>}
   </main>
  </div>
 </div>
}
