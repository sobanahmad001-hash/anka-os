import {emailDetails} from '../data/salesDay.js'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

async function mailbox(action,fields={}) {
  const {data,error}=await supabase.functions.invoke('sales-mailbox-connect',{body:{action,...fields}})
  if(error){
    const details=await error.context?.json?.().catch(()=>null)
    throw new Error(details?.error||(action==='send'?'Delivery unconfirmed. Check message history before retrying.':'Mailbox service unavailable.'))
  }
  return data
}

export function MyMailbox({openContacts}) {
  const [status,setStatus]=useState(null),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    mailbox('status').then(s=>{if(active)setStatus(s)}).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[])
  async function connect(event){
    event.preventDefault()
    const form=event.currentTarget,values=new FormData(form)
    setBusy(true);setMessage('')
    try{
      await mailbox('connect',{address:values.get('address'),password:values.get('password')})
      setStatus(await mailbox('status'));setEditing(false);setMessage('Mailbox verified for incoming and outgoing mail.')
    }catch(e){setMessage(e.message)}
    finally{form.reset();setBusy(false)}
  }
  return <section className="sales-desk-card"><h2>My email</h2>
    {status && <><p>{status.connected?status.address:'Connect your individual work mailbox.'}
      {status.connected && (status.reconnect?' · Reconnect required':' · Connected')}</p>
      {status.connected && !status.reconnect && status.delivery && <p>Open a contact and choose Email beside Call. Use Check replies to refresh the conversation.</p>}
      <button type="button" disabled={!status.can_connect||busy} onClick={()=>setEditing(!editing)}>
        {status.connected?'Reconnect mailbox':'Connect mailbox'}</button>
      {editing && <form onSubmit={connect}><label>Work mailbox<input type="email" name="address" required
        defaultValue={status.address||''} readOnly={status.connected} autoComplete="off"/></label>
        <label>Mailbox password<input required name="password" type="password" autoComplete="off" maxLength={512}/></label>
        <button disabled={busy}>Verify connection</button></form>}
      {status.connected && <button onClick={openContacts}>Open contacts</button>}</>}
    <p role="status">{message}</p></section>
}

async function fingerprint(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}

export function ContactMailbox({contact,actor,onActivity,draftCache}) {
  const peerKey=JSON.stringify([actor,contact.id,emailDetails(contact).peer])
  const saved=draftCache?.mail?.key===peerKey?draftCache.mail:null
  const [status,setStatus]=useState(null),[items,setItems]=useState([]),[reply,setReply]=useState(saved?.reply||null)
  const [subject,setSubject]=useState(saved?.subject||''),[body,setBody]=useState(saved?.body||''),[message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const {peer,valid,restricted}=emailDetails(contact)
  useEffect(()=>{
    if(draftCache)draftCache.mail={key:peerKey,subject,body,reply}
  },[draftCache,peerKey,subject,body,reply])
  const canSend=valid&&!restricted&&status?.delivery&&!status?.reconnect
  const key='sales-mail:'+actor+':'+contact.id
  function load(){return mailbox('list',{contact:contact.id})}
  useEffect(()=>{
    let active=true
    mailbox('status').then(async s=>{
      if(!active)return
      setStatus(s)
      if(s.connected){const rows=await load();if(active)setItems(rows)}
    }).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[actor,contact.id])
  async function run(action){
    if(lock.current)return
    lock.current=true;setBusy(true);setMessage('')
    try{await action()}catch(e){setMessage(e.message)}finally{lock.current=false;setBusy(false)}
  }
  async function send(event){
    event.preventDefault()
    if(!canSend||!subject.trim()||!body.trim())return
    await run(async()=>{
      const fields={contact:contact.id,expected:peer,subject:subject.trim(),body,parent:reply?.id||null}
      const hash=await fingerprint(fields)
      let pending=JSON.parse(sessionStorage.getItem(key)||'null')
      if(!pending||pending.hash!==hash)pending={hash,id:crypto.randomUUID()}
      sessionStorage.setItem(key,JSON.stringify(pending))
      const result=await mailbox('send',{...fields,request:pending.id})
      if(result.state==='accepted'){
        if(draftCache?.mail?.key===peerKey&&draftCache.mail.body===body&&draftCache.mail.subject===subject)delete draftCache.mail
        setBody('');setSubject('');setReply(null);sessionStorage.removeItem(key)
        setMessage('Mail server accepted the message.')
      }else if(result.state==='rejected'){
        sessionStorage.removeItem(key);setMessage('Mail server rejected the message. Check the mailbox before retrying.')
      }else setMessage('Delivery is unconfirmed. Check the mailbox before sending again.')
      onActivity()
      try{setItems(await load());setStatus(await mailbox('status'))}
      catch{setMessage(m=>m+' Reopen the contact to refresh history.')}
    })
  }
  async function sync(){
    await run(async()=>{
      const result=await mailbox('sync',{contact:contact.id,expected:peer})
      setItems(await load());onActivity()
      setMessage(result.more?'More messages available. Check replies again.':'Replies checked.')
    })
  }
  function respond(item){
    setReply(item);setSubject((/^re:/i.test(item.subject)?item.subject:'Re: '+item.subject).replace(/[\r\n]/g,' ').slice(0,240))
  }
  const threads=Map.groupBy?Map.groupBy(items,item=>item.thread):items.reduce((map,item)=>{
    if(!map.has(item.thread))map.set(item.thread,[])
    map.get(item.thread).push(item);return map
  },new Map())
  return <section aria-label="Individual email" className="cb-mail">
    <h3>Individual email</h3>
    {!status&&!message&&<p role="status">Opening mailbox…</p>}
    {status&&!status.connected&&<p>Connect your mailbox in Inbox → My email.</p>}
    {status?.connected&&<><p>From {status.address}</p>
      <p>To <b>{peer||'No contact email'}</b></p>
      {status.reconnect&&<p>Reconnect your mailbox in Inbox → My email.</p>}
      {!valid&&<p>Add a valid email to this contact before sending.</p>}
      {restricted&&<p>Sending is restricted for this contact.</p>}
      <button disabled={busy||!valid||!(status.can_sync??status.can_connect)||status.reconnect} onClick={sync}>Check replies</button>
      {[...threads].map(([id,messages])=><details key={id}><summary>{messages[0].subject} · {messages.length}</summary>
        {messages.map(item=><article key={item.id}><p>{item.direction==='in'?item.peer:status.address} · {new Date(item.at).toLocaleString()} · {item.state}</p>
          <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{item.body}</p>
          {canSend&&['accepted','received'].includes(item.state)&&item.peer===peer?.toLowerCase()&&<button type="button" disabled={busy||!!body.trim()} onClick={()=>respond(item)}>Reply</button>}</article>)}</details>)}
      {canSend&&<form onSubmit={send}>
        {reply&&<p>Replying to {reply.subject}</p>}
        <label>Subject<input disabled={busy} required maxLength={240} value={subject} onChange={e=>setSubject(e.target.value)}/></label>
        <label>Message<textarea rows={6} disabled={busy} required maxLength={32000} value={body} onChange={e=>setBody(e.target.value)}/></label>
        {reply && <button type="button" disabled={busy} onClick={()=>{setReply(null);setSubject('')}}>Cancel reply</button>}
        <button type="submit" disabled={busy||!subject.trim()||!body.trim()}>{reply?'Send reply':'Send email'}</button></form>}
      {!status.delivery&&<p>Individual email delivery is inactive.</p>}</>}
    <p role="status">{message}</p></section>
}
