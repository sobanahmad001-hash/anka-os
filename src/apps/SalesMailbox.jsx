import {emailDetails} from '../data/salesDay.js'
import {useEffect,useRef,useState} from 'react'
import {mailbox,sendMessage} from '../data/salesMailboxClient.js'

import {supabase} from '../lib/supabase'
import {signedBody} from '../data/salesConversations.js'

export function useSignature(org,actor){
 const [state,set]=useState(null),[attempt,retry]=useState(0)
 const key=org+'|'+actor
 useEffect(()=>{
  let live=true
  set(null)
  async function load(){
   try{
    const {data,error}=await supabase.rpc('sales_personal_signature',{org})
    if(error||typeof data!=='string')throw Error()
    if(live)set({key,value:data})
   }catch{if(live)set({key,error:true})}
  }
  load()
  return ()=>{live=false}
 },[org,key,attempt])
 return {ready:state?.key===key&&typeof state.value==='string',value:state?.key===key?state.value:'',error:state?.key===key&&state.error,
  retry:()=>retry(n=>n+1),save:async content=>{
   const {data,error}=await supabase.rpc('sales_personal_signature',{org,content})
   if(error||typeof data!=='string')throw Error('Unable to save signature. Try again.')
   set({key,value:data})
  }}
}

export function SignatureSettings({signature}){
 const [draft,edit]=useState(null),[saving,wait]=useState(false),[message,notify]=useState('')
 async function save(e){
  e.preventDefault()
  if(saving)return
  wait(true);notify('')
  try{await signature.save(draft.trim());edit(null);notify(draft.trim()?'Signature saved.':'Signature removed.')}
  catch{notify('Could not save. Your changes are still here.')}
  finally{wait(false)}
 }
 return <form className="composer" onSubmit={save}>
  <label>My email signature
   <textarea rows={5} maxLength={1500} placeholder={'Your name\nTitle · Company\nPhone · Website'} value={draft??signature.value??''}
    disabled={!signature.ready||saving} onChange={e=>{edit(e.target.value);notify('')}}/>
  </label>
  <small>Plain text for your new emails and replies. Clear and save to remove it.</small>
  {!signature.ready&&<SignaturePreview signature={signature} body=""/>}
  <footer><button className="primary" disabled={saving||!signature.ready||draft===null}>{saving?'Saving…':'Save signature'}</button></footer>
  {message&&<p role="status">{message}</p>}
 </form>
}

export function SignaturePreview({signature,body}){
 if(signature.error)return <p role="alert">Signature unavailable. <button type="button" onClick={signature.retry}>Retry</button></p>
 if(!signature.ready)return <small>Loading signature…</small>
 const full=signedBody(body,signature.value)
 return <>{signature.value&&(!body.trim()||full!==body)&&<div aria-label="Email signature" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:'8px 0',borderTop:'1px solid #d5dfec'}}>{signature.value}</div>}
 {full.length>32000&&<p role="alert">Shorten the message by {full.length-32000} characters to fit your signature.</p>}</>
}

export function MyMailbox({org,openContacts,onStatus}) {
  const [status,setStatus]=useState(null),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    mailbox('status',{org}).then(s=>{if(active){setStatus(s);onStatus?.(s)}}).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[org,onStatus])
  async function connect(event){
    event.preventDefault()
    const form=event.currentTarget,values=new FormData(form)
    setBusy(true);setMessage('')
    try{
      await mailbox('connect',{org,address:values.get('address'),password:values.get('password')})
      const next=await mailbox('status',{org});setStatus(next);onStatus?.(next);setEditing(false);setMessage('Mailbox verified for incoming and outgoing mail.')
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
      {status.connected && openContacts && <button onClick={openContacts}>Open contacts</button>}</>}
    <p role="status">{message}</p></section>
}

export function ContactMailbox({org,contact,actor,onActivity,draftCache}) {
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
  const signature=useSignature(org,actor)
  const outgoing=signedBody(body,signature.value)
  const canSend=valid&&!restricted&&status?.delivery&&!status?.reconnect
  function load(){return mailbox('list',{org,contact:contact.id})}
  useEffect(()=>{
    let active=true
    mailbox('status',{org}).then(async s=>{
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
    if(!signature.ready||outgoing.length>32000||!canSend||!subject.trim()||!body.trim())return
    await run(async()=>{
      const fields={contact:contact.id,expected:peer,subject:subject.trim(),body:outgoing,parent:reply?.id||null}
      const result=await sendMessage(org,actor,fields)
      if(result.state==='accepted'){
        if(draftCache?.mail?.key===peerKey&&draftCache.mail.body===body&&draftCache.mail.subject===subject)delete draftCache.mail
        setBody('');setSubject('');setReply(null)
        setMessage('Mail server accepted the message.')
      }else if(result.state==='rejected'){
        setMessage('Mail server rejected the message. Check the mailbox before retrying.')
      }else setMessage('Delivery is unconfirmed. Check the mailbox before sending again.')
      onActivity()
      try{setItems(await load());setStatus(await mailbox('status',{org}))}
      catch{setMessage(m=>m+' Reopen the contact to refresh history.')}
    })
  }
  async function sync(){
    await run(async()=>{
      const result=await mailbox('sync',{org,contact:contact.id,expected:peer})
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
        <SignaturePreview signature={signature} body={body}/>
        <button type="submit" disabled={busy||!signature.ready||outgoing.length>32000||!subject.trim()||!body.trim()}>{reply?'Send reply':'Send email'}</button></form>}
      {!status.delivery&&<p>Individual email delivery is inactive.</p>}</>}
    <p role="status">{message}</p></section>
}
