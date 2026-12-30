import {useReviews,CallReview} from './SalesCallReview.jsx'
import {CallExtras,InquiryEntry,ReplyEntry,rpc,useInbox} from './SalesInboxSources.jsx'
import {inboxRows,filterInbox,combine,threadEvents,folders} from '../data/salesInbox.js'
import {sources,stages} from '../data/inbound.mjs'
import Inbound from './Inbound.jsx'
import {supabase} from '../lib/supabase'
import {MyMailbox,SignatureSettings,SignaturePreview,useSignature} from './SalesMailbox.jsx'
import {QuickResult} from './SalesQuickDial.jsx'
import {CheckedDial,useDialBusy} from './SalesEmbeddedDialer.jsx'
import {mailbox as mailboxRequest,sendMessage} from '../data/salesMailboxClient.js'
import {useState,useRef,useEffect} from 'react'
import {signedBody,recap,canWrite,replySubject,nextPromise,pickContacts} from '../data/salesConversations.js'
import Icon from './SalesConversationIcons.jsx'
import './salesConversationDesk.css'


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
 if(e.reply)return 'Campaign · '+e.subject
 if(e.inquiry)return e.inquiry.source+' · '+e.subject
 if(e.voice?.voicemail)return 'Voicemail'
 if(['LinkedIn','WhatsApp'].includes(e.kind))return e.kind+' · '+e.notes
 return e.kind==='Call'?e.outcome||'Call':e.kind==='Note'?e.notes:e.subject||'Untitled draft'
}
function glyph(e){
 return e?.private?'lock':e?.kind==='Call'?'phone':e?.inquiry?'inbox':e?.reply?'reply':e?.kind==='Note'?'note':e?.kind==='Email'?e.direction==='in'?'email':'send':'edit'
}
function Blank({children}){return <div className="empty"><Icon name="inbox" size={26}/>{children}</div>}

export function LastConversation({events,tasks,onComplete,reviews}){
 const last=recap(events),promise=nextPromise(tasks)
 const ai=reviews?.get(last?.id)
 return <section className="recap" aria-label="Last call">
  <header><strong><Icon name="phone" size={15}/>Last call</strong>
   {last&&<><small>{date(last.at)}{last.seconds>0&&' · '+duration(last.seconds)}</small>
    <span className="badge">{last.outcome||'Logged'}</span></>}
  </header>
  {last?<><p>{last.text}</p>
    {last.previous&&<p><b>Previous conversation · {date(last.previous.at)}</b><br/>{last.previous.text}</p>}
    <small>{last.source}</small>
    {ai?.result&&<p><b>AI summary{(ai.partial||ai.result.partial)&&' · Partial'}</b><br/>{ai.result.summary.text}</p>}</>:<p>No calls logged yet.</p>}
  {promise&&<footer><Icon name="calendar" size={19}/>
   <div><b>Next promise</b><span>{promise.title}</span></div>
   <time>{date(promise.due??promise.due_at)}</time>
   {onComplete&&<button aria-label="Review promise on contact" title="Review promise on contact" onClick={()=>onComplete(promise)}><Icon name="check"/></button>}
  </footer>}
 </section>
}
function Touch({e,people,reply,open,allowed,contact,org,run,busy,review,manager,updated}){
 const [expanded,toggle]=useState(open)
 const call=e.kind==='Call',email=e.kind==='Email',note=!email&&!call
 const title=call?(['in','incoming','inbound'].includes(e.direction)?'Incoming call':'Outgoing call'):email?(e.direction==='in'?'Email received':'Email sent'):e.kind==='Note'?'Note added':e.kind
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
    {expanded&&<>{call?<> {summary.text!==label(e)&&<p>{summary.text}</p>}<small>{summary.source}</small></>:<p>{e.body}</p>}
     {email&&allowed&&e.peer===contact.email&&<button className="reply" onClick={()=>reply(e)}><Icon name="reply" size={15}/>Reply</button>}</>}
   </>}
   {call&&review&&<CallReview key={e.id} org={org} row={review} manager={manager} onChange={updated}/>}
   {call&&<CallExtras {...{e,org,run,busy}}/>}
  </div>
 </article>
}
function ContactList({rows,selected,choose}){
 return <div className="contactList">{rows.map(c=><button key={c.id} data-unread={!!c.unseen.length} aria-current={selected===c.id?'true':undefined} onClick={()=>choose(c)}>
  <Avatar c={c}/><span className="who"><b>{c.name}</b><small>{c.company}</small>
   <span className="snippet">{c.top&&<Icon name={glyph(c.top)} size={13}/>}<span>{label(c.top)}</span></span></span>
  <span className="when">{c.top&&ago(c.top.at)}{c.unseen.length>0&&<i aria-label="Unread"/>}{nextPromise(c.tasks)&&<Icon name="calendar" size={15}/>}</span>
 </button>)}{!rows.length&&<Blank>No conversations here yet.</Blank>}</div>
}
const emptyDraft={subject:'',body:''}
function Composer({card,mailbox,signature,draft,setDraft,close,submit,discard}){
 const [confirm,setConfirm]=useState(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const locked=useRef(false)
 const update=patch=>{setError('');setConfirm(false);setDraft({...draft,...patch,at:Date.now()})}
 async function send(e){
  e.preventDefault()
  if(locked.current||!signature.ready||signedBody(draft.body,signature.value).length>32000)return
  if(!confirm){setConfirm(true);return}
  locked.current=true;setBusy(true)
  try{await submit()}catch(err){setError(err.message)}
  finally{locked.current=false;setBusy(false)}
 }
 function suggest(){
  const promised=nextPromise(card.tasks)
  const greeting='Hi '+card.name.split(' ')[0]+','
  const intent=promised?'I wanted to follow up on our conversation about '+card.company+'.':'I’m reaching out about '+card.company+'.'
  update({subject:draft.subject||'Following up with '+card.company,body:greeting+'\n\n'+intent+' Would you have time for a quick conversation this week?'+(signature.value?'':'\n\nThanks,\n'+mailbox.name)})
 }
 return <form className="composer" onSubmit={send}>
  <header><b>{draft.parent?'Reply':'New email'}</b><button type="button" disabled={busy} aria-label="Close and save draft" onClick={close}><Icon name="x"/></button></header>
  {nextPromise(card.tasks)&&<small>Remember · {nextPromise(card.tasks).title}</small>}
  <small>From {signature.profile?.name} {mailbox.email}</small><small>To {card.name} · {card.email}</small>
  <input aria-label="Subject" placeholder="Subject" maxLength={240} value={draft.subject} disabled={busy} required onChange={e=>update({subject:e.target.value})}/>
  <textarea aria-label="Message" placeholder="Write a message…" rows={6} maxLength={32000} value={draft.body} disabled={busy} required onChange={e=>update({body:e.target.value})}/>
  <SignaturePreview signature={signature} body={draft.body}/>
  {confirm&&<p role="status">Send this email to {card.email} from {mailbox.email}?</p>}
  {error&&<p role="alert">{error}</p>}
  <footer><button className="primary" disabled={busy||!signature.ready||signedBody(draft.body,signature.value).length>32000||!draft.subject.trim()||!draft.body.trim()}><Icon name="send"/>{confirm?'Confirm send':'Review email'}</button>
   {!draft.body&&signature.ready&&<button type="button" onClick={suggest}>Suggest draft</button>}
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
 const signature=useSignature(org,actor)
 const [owner,byOwner]=useState(''),[stage,byStage]=useState('All stages'),[source,bySource]=useState('All')
 const [threadError,threadFail]=useState('')
 const [status,setStatus]=useState(null),[version,refresh]=useState(0)
 const [folder,folderTo]=useState(()=>new URLSearchParams(globalThis.location?.search).has('email_campaign')?'Campaign replies':'All conversations'),[query,search]=useState(''),[target,select]=useState('')
 const [panel,setPanel]=useState(''),[filter,show]=useState('All'),[list,showList]=useState(true)
 const [message,notify]=useState(''),[note,write]=useState('')
 const [recipient,find]=useState(''),[thread,setThread]=useState(null),[pages,extend]=useState(1)
 const [saving,setSaving]=useState(false),lock=useRef(false),noteRequest=useRef(null)
 const calling=useDialBusy()
 const busy=saving||calling
 const storage='sales:drafts:'+org+':'+actor
 const [saved,save]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storage))||{}}catch{return {}}})
 const {data,mark,error:failure,warning,read}=useInbox(org,actor,revision,version)
 const {cards=[],team=[]}=data||{}
 const drafts={[actor]:Object.fromEntries(cards.filter(c=>saved[c.id]?.peer===c.email&&saved[c.id]?.sender===status?.address).map(c=>[c.id,saved[c.id]]))}
 const connected=!!(status?.connected&&!status.reconnect&&status.delivery)
 const mailbox={email:status?.address||'My email',name:signature.profile?.name||status?.address?.split('@')[0]||''}
 const people=Object.fromEntries(team.map(t=>[t.uid,{name:t.label}]))
 people[actor]={name:'You'}
 const all=inboxRows({...data,actor,manager,read,drafts:drafts[actor]})
 const scope=owner?all.filter(c=>(c.owner||'unassigned')===owner):all
 const rows=filterInbox(scope,{folder,query,stage,source})
 const selected=scope.find(c=>c.id===target)
 const selectedId=selected?.linked?selected.id:null
 const detail=useRef(null)
 const loaded=!!selectedId&&thread?.id===selectedId
 const current=loaded?{...selected,...thread,events:combine([...selected.events,...thread.events])}:selected
 const reviewData=useReviews(org,current?.events||[],version+'-'+revision+'-'+(data?.ids?.length||0))
 const reviews=new Map(reviewData.rows?.map(r=>[r.id,r])||[])
 function updated(){reviewData.retry();refresh(n=>n+1)}
 const unreadCount=scope.filter(c=>c.unseen.length).length
 const filterCase=['Website inquiries','Inquiries'].includes(folder)
 const audience=manager?'Team inbox':'My inbox'
 const [checking,setChecking]=useState(false),[lastCheck,checked]=useState(null)
 const syncing=useRef(false)
 useEffect(()=>{
  let live=true
  async function read(){
   if(!selectedId){setThread(null);return}
   const [[card],board]=await Promise.all([page(org,selectedId,0),supabase.rpc('sales_work_board',{org,target:selectedId})])
   const row=board.data?.rows?.find(r=>r.id===selectedId)
   if(!card||card.id!==selectedId||!row||board.error||!manager&&card.owner!==actor)throw Error('Contact unavailable. Refresh conversations.')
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
   const archive=[]
   for(let i=0;live&&i<pages*2;i++){
    const block=await rpc('sales_communications',{company:org,target:selectedId,page_no:i})
    archive.push(...block.slice(0,25))
    if(block.length<=25)break
   }
   card.events=threadEvents({...card,events:[...new Map(card.events.map(e=>[e.id,e])).values()]},actor,manager,archive)
   if(live){setThread(card);threadFail('')}
  }
  read().catch(()=>{if(live){setThread(null);threadFail('Could not open this contact. Check access or retry.')}})
  return ()=>{live=false}
 },[org,selectedId,revision,version,actor,manager,pages,data])
 useEffect(()=>{extend(1);write('')},[selectedId])
 useEffect(()=>{
  const box=detail.current
  if(!box||list)return
  box.scrollTop=0
  if(box.getBoundingClientRect().top<0)box.scrollIntoView({block:'start'})
 },[panel,selectedId,list])
 const options=pickContacts(cards,actor,manager,'All',recipient,drafts)
 const draft=drafts[actor]?.[current?.id]||emptyDraft
 const canEmail=loaded&&current.email===selected.email&&canWrite(current,actor,manager,connected)
 const feed=current?.events.filter(e=>filter==='All'||e.kind===filter||filter==='Note'&&['WhatsApp','LinkedIn'].includes(e.kind))||[]
 useEffect(()=>{
  if(!current||list||panel||(current.linked&&!loaded)||!data?.ids||document.hidden)return
  // Opening the calls tab must not clear an unseen email or a campaign reply.
  const ids=feed.filter(e=>!e.reply&&current.unseen.includes(e.id)).map(e=>e.id)
  if(ids.length)mark(ids)
 },[target,loaded,list,panel,data,thread,filter])
 function run(action){
  perform(async()=>{await action();notify('Saved.');refresh(n=>n+1)})
 }
 function reset(){
  select('');setThread(null);threadFail('');show('All');setPanel('');notify('');showList(true)
 }
 function tools(mode){
  reset();find('');setPanel(mode);showList(false)
 }
 function launch(mode){
  select(current.id)
  notify('')
  setPanel(mode)
 }
 function focus(id,mode=''){
  if(id!==target){setThread(null);threadFail('')}
  select(id);showList(false);show('All');setPanel(mode);write('');notify('')
 }
 function open(c){
  focus(c.id,folder==='Drafts'?'email':'')
  if(folder==='Campaign replies'||folder==='Handled')show('Campaign')
  if(filterCase)show('Inquiry')
  if(folder==='Calls & voicemail')show('Call')
  if(['Emails','Sent'].includes(folder))show('Email')
  if(['WhatsApp','LinkedIn'].includes(folder))show('Note')
 }
 function changeFolder(key){
  folderTo(key);reset();search('');byStage('All stages');bySource('All')
 }
 function compose(c){
  byOwner('');search('');folderTo('All conversations');focus(c.id,'email')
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
   const result=await sendMessage(org,actor,{contact:current.id,expected:draft.peer,subject:draft.subject.trim(),body:signedBody(draft.body,signature.value),parent:draft.parent||null})
   if(result.state!=='accepted')throw Error(result.state==='rejected'?'Mail server rejected this message.':'Delivery unconfirmed. Check your mailbox before retrying.')
   remember(null);folderTo('All conversations');search('');focus(current.id);notify('Mail server accepted the message.')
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
 useEffect(()=>{
  let live=true
  mailboxRequest('status',{org}).then(s=>{if(live)setStatus(s)}).catch(()=>{if(live)setStatus(null)})
  return ()=>{live=false}
 },[org,version])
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
 const blocked=!loaded?'':!connected?'Connect your mailbox in Settings to email.':!current?.email?'No email address on file.':!canEmail?'Email is restricted for this contact.':''
 return <div className={'conversationDesk '+(list?'showList':'showContact')}>
  <div className="toolbar">
   <h1>Inbox <small>{audience}</small></h1>
   <div className="actions">
    <button onClick={()=>refresh(n=>n+1)} disabled={busy} title="Refresh inbox" aria-label="Refresh inbox"><Icon name="sync"/></button>
    {manager&&<button disabled={busy} onClick={()=>tools('create')}>Add inquiry</button>}
    <button disabled={busy} onClick={()=>tools('settings')}>Settings</button>
    <button disabled={busy} className="primary" onClick={()=>tools(connected?'picker':'settings')}><Icon name="edit"/>Compose</button>
   </div>
  </div>
  {(failure||warning)&&<p role="alert">{failure||warning} <button disabled={busy} onClick={()=>refresh(n=>n+1)}>Retry</button></p>}
  <div className="workspace">
   <aside className="rail">
    <label className="search"><Icon name="search"/><input type="search" aria-label="Search conversations" placeholder="Search contacts or dial a number" value={query} disabled={busy} onChange={e=>{search(e.target.value);reset()}}/></label>
    <QuickResult query={query} disabled={busy} revision={revision}/>
    <div className="inboxFilters">
     {manager&&<select disabled={busy} aria-label="Filter by agent" value={owner} onChange={e=>{byOwner(e.target.value);reset()}}>
      <option value="">All owners</option><option value="unassigned">Unassigned</option>
      {team.map(t=><option key={t.uid} value={t.uid}>{t.label}</option>)}
     </select>}
     <select disabled={busy} aria-label="Conversation type" value={folder} onChange={e=>changeFolder(e.target.value)}>
      {folders.map(f=><option key={f} value={f}>{f}{f==='Unread'?' ('+unreadCount+')':''}</option>)}
     </select>
     {folder==='Inquiries'&&<select disabled={busy} aria-label="Inquiry channel" value={source} onChange={e=>{bySource(e.target.value);reset()}}>
      {['All',...sources].map(s=><option value={s} key={s}>{s==='All'?'All channels':s}</option>)}</select>}
     {filterCase&&<select disabled={busy} aria-label="Inquiry stage" value={stage} onChange={e=>{byStage(e.target.value);reset()}}>
      {['All stages','Active','Unassigned',...stages].map(s=><option key={s}>{s}</option>)}</select>}
    </div>
    <div className="quick">
     {['All conversations','Unread','Calls & voicemail','Emails'].map(f=><button key={f} disabled={busy} aria-pressed={folder===f} onClick={()=>changeFolder(f)}>
      {f==='All conversations'?'All':f==='Calls & voicemail'?'Calls':f==='Unread'?'Unread '+unreadCount:f}
     </button>)}
    </div>
    {manager&&<small className="privacy"><Icon name="lock" size={14}/>Private mail stays with its owner</small>}
    {busy?<Blank>{calling?'Finish your call to switch contacts.':'Saving…'}</Blank>:!data?<Blank>Loading conversations…</Blank>:<ContactList rows={rows} selected={current?.id} choose={open}/>}
   </aside>
   <main className="detail" ref={detail} key={current?.id||'none'}>
    <button disabled={busy} className="mobileBack" onClick={reset}><Icon name="back"/>Conversations</button>
    {message&&<div className="notice" role="status">{message}<button aria-label="Dismiss" onClick={()=>notify('')}><Icon name="x"/></button></div>}
    {panel==='create'&&manager?<Inbound mode="create" org={org} onSaved={()=>{refresh(n=>n+1);byOwner('');changeFolder('Inquiries')}}/>:
     panel==='settings'?<section><header><h2>Inbox settings</h2><button onClick={reset}>Done</button></header>
     <SignatureSettings signature={signature}/><MyMailbox org={org} onStatus={setStatus}/></section>:
     panel==='picker'?<section className="picker">
     <header><h2>Choose a contact</h2><button aria-label="Cancel" onClick={reset}><Icon name="x"/></button></header>
     <label className="search"><Icon name="search"/><input type="search" aria-label="Find recipient" value={recipient} placeholder="Name, company or email" onChange={e=>find(e.target.value)}/></label>
     {options.map(c=><button key={c.id} disabled={!canWrite(c,actor,manager,connected)} onClick={()=>compose(c)}><Avatar c={c}/><span>{c.name}<small>{c.company} · {!c.email?'Missing email':c.email_stop||c.declined?'Email restricted':c.email}</small></span><Icon name="arrow"/></button>)}
     {!options.length&&<Blank>No matching contacts.</Blank>}
    </section>:!current?<Blank>{target?'Conversation unavailable. Refresh to check access.':'Select a conversation to see its history.'}</Blank>:<>
     <header className="person">
      <Avatar c={current}/><div className="personInfo"><h2>{current.name}</h2><p>{[current.company!==current.name&&current.company,current.city].filter(Boolean).join(' · ')}</p></div>
      {current.linked&&<div className="actions">
       {loaded&&!current.blocker&&current.phone?<CheckedDial id={current.id} compact/>:<button disabled><Icon name="phone"/>Call</button>}
       <button disabled={busy||!canEmail} onClick={()=>launch('email')}><Icon name="email"/>{draft===emptyDraft?'Email':'Edit draft'}</button>
      </div>}
     </header>
     {current.linked&&<>
     <div className="metadata"><span>{current.phone||'No phone'}</span><span>{current.email}</span>{manager&&<span>Owner · {people[current.owner]?.name||(current.owner?'Team member':'Unassigned')}</span>}</div>
     <div className="threadLinks"><button disabled={busy} onClick={openRecord}>Open contact · Log outcome</button>
      {canSync&&current.email&&<button disabled={busy||checking||!loaded||!!panel} onClick={()=>sync(current,true)}>{checking?'Checking…':'Check replies'}{lastCheck?.id===selectedId?' · '+time(lastCheck.at):''}</button>}</div>
     {typeof current.research==='string'&&current.research&&<details className="research"><summary>Contact brief</summary><p>{current.research}</p></details>}
     {blocked&&<small>{blocked}</small>}{current.blocker&&<small>Calling restricted · {current.blocker}</small>}
     {panel==='email'&&canEmail&&<Composer key={current.id} signature={signature} card={current} mailbox={mailbox} draft={draft} setDraft={remember}
      close={()=>{setPanel('');notify(draft===emptyDraft?'No changes.':'Draft saved for this tab.')}} submit={send} discard={()=>{remember(null);setPanel('')}}/>}

     {threadError?<p role="alert">{threadError} <button onClick={()=>refresh(n=>n+1)}>Retry</button></p>:loaded?<LastConversation reviews={reviews} events={current.events} tasks={current.tasks} onComplete={!busy?openRecord:null}/>:<p>Opening conversation…</p>}
     </>}
     {reviewData.failed&&<p role="alert">Call reviews unavailable. <button onClick={reviewData.retry}>Retry reviews</button></p>}
     <div className="timelineTitle"><h3>Timeline</h3>{current.linked&&<button disabled={busy||!loaded} onClick={()=>launch(panel==='note'?'':'note')}><Icon name="note" size={15}/>Add note</button>}</div>
     {panel==='note'&&<form className="composer" onSubmit={saveNote}>
      <textarea aria-label="Contact note" rows={3} value={note} placeholder="Add a note to this contact" maxLength={3000} onChange={e=>write(e.target.value)}/>
      <footer><button disabled={busy||!note.trim()}>Save note</button><button type="button" onClick={()=>{write('');setPanel('')}}>Cancel</button></footer>
     </form>}
     <nav aria-label="Timeline filter">{['All','Call','Email','Note','Inquiry','Campaign'].filter(k=>['All','Call','Email','Note',filter].includes(k)||current.events.some(e=>e.kind===k)).map(k=><button key={k} aria-pressed={filter===k} onClick={()=>show(k)}>{k==='All'?'All activity':k==='Inquiry'?'Inquiries':k==='Campaign'?'Campaign replies':k+'s'}</button>)}</nav>
      {(!current.linked||loaded)&&<div className="timeline">{feed.map((e,i)=>e.inquiry?
      <InquiryEntry key={'case:'+e.id} row={e.inquiry} team={team} manager={manager&&data.manage} org={org} busy={busy} run={run} onOpen={openRecord} expanded={filter==='Inquiry'||i===0}/>:
      e.reply?<ReplyEntry key={'reply:'+e.id} row={e.reply} {...{org,manager,busy,run,mark}}/>:
      <Touch review={reviews.get(e.id)} manager={manager} updated={updated} key={e.id+filter+folder} {...{org,run,busy}} e={e} people={people} contact={current} reply={reply} allowed={!busy&&canEmail} open={i===0||e.id===current.top?.id}/>)}
      {!feed.length&&<Blank>No activity in this view.</Blank>}
     {current.more&&<button disabled={busy} onClick={()=>extend(n=>n+1)}>Load older activity</button>}
     </div>}
    </>}
   </main>
  </div>
 </div>
}
