import {supabase} from '../lib/supabase'
import {useEffect,useCallback, useRef, useState} from 'react'
import {useAuth} from '../context/AuthContext'

// Private per-tab recovery. Never write a working buffer to a shared work version.
const memory=new Map()
const prefix='anka:team:buffer:'
const ttl=24*60*60*1000
export function clearWorkingDrafts(actor) {
  const scope=prefix+actor+':'
  for(const key of memory.keys())if(key.startsWith(scope))memory.delete(key)
  try {
    for(let i=sessionStorage.length-1;i>=0;i--){
      const k=sessionStorage.key(i)
      if(k?.startsWith(scope))sessionStorage.removeItem(k)
    }
  }catch{/* Storage unavailable. */}
}
function recover(key) {
  let entry=memory.get(key)
  if(!entry)try {entry=JSON.parse(sessionStorage.getItem(key))}catch{return null}
  if(!entry || entry.expires<Date.now() || !('value' in Object(entry)))return null
  return entry
}
// Never send client-only retry IDs, private alternatives, model preferences,
// file bytes, or a reply target to the server as a draft.
function cloudScope(user,key){
  const parts=key.split('/')
  if(parts[0]==='brief')parts.shift()
  const [project,kind,source]=parts
  const slot=parts.at(-1)
  const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
  if(!['form','reason','design','shared','private'].includes(slot)
    || ![user,project,source].every(id=>uuid.test(id)))return null
  return {p_actor:user,p_project:project,p_kind:kind,p_source:source,p_slot:slot}
}

// One in-flight operation per user/slot, even if navigation remounts the
// editor before the previous save returns. The server compares opaque tokens.
const inflight=new Map()
function serialize(scope,run){
  const result=(inflight.get(scope)||Promise.resolve()).then(run,run)
  inflight.set(scope,result)
  const clean=()=>{if(inflight.get(scope)===result)inflight.delete(scope)}
  result.then(clean,clean)
  return result
}
function sameText(a,b){
  if(a===b)return true
  return Boolean(a&&b&&typeof a==='object'&&typeof b==='object'&&
    Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]))
}
function session(scope,args,local,replace,notify){
  let pending=false,token,other,timer,active=true,running=false,denied=false,latest=local(),writing=false
  const status=message=>{if(active)notify({scope,message,other,retry,keepLocal,restore,denied,checked:token!==undefined||denied})}
  function install(data){
    token=data.token
    other=null
    if(!active)return
    replace(data.body===null?null:{value:data.body,stamp:data.stamp,token,expires:Date.now()+ttl})
    status(data.body===null?'':'Private draft restored')
  }
  async function rpc(input){
    const {data,error}=await supabase.rpc('sphere_private_draft',{...args,...input})
    if(error)throw error
    if(!data || !Object.hasOwn(data,'token'))throw Error()
    return data
  }
  function different(data){
    other={value:data.body,at:data.saved_at}
    token=data.token
    status('The private draft changed in another session.')
  }
  function fail(error){
    if(error?.code==='42501'){
      denied=true
      other=null
      if(active)replace(null)
      status('Private draft access changed. Reopen the assignment.')
    }else status('Private backup unavailable. Check your connection and retry.')
  }
  function start(){
    running=true
    serialize(scope,async()=>{
      try{
        const data=await rpc({p_action:'read'})
        token=data.token
        const here=latest
        if(!pending&&!here?.pending&&(!here||here.token!==undefined)){
          install(data)
        }else if(sameText(here?.value??null,data.body)&&(!here||here.stamp===data.stamp)){
          pending=false
          install(data)
        }else if((here?.token??null)!==token){
          different(data)
        }else pending=true
      }catch(e){fail(e);return}
      finally{running=false}
      if(pending&&!other){
        status('Saving private draft…')
        flush()
      }
    })
  }
  function flush(){
    clearTimeout(timer)
    if(running||!pending||other||denied||token===undefined)return
    running=true
    writing=true
    serialize(scope,async()=>{
      try{
        while(pending&&!other){
          pending=false
          const here=latest
          const data=await rpc({p_action:here?'save':'clear',p_previous:token,
            p_stamp:here?.stamp??null,p_body:here?.value??null})
          if(data.conflict&&!(sameText(data.body,here?.value??null)&&data.stamp===(here?.stamp??null))){different(data);return}
          token=data.token
          if(!pending&&active){
            if(here)replace({...here,pending:false,token})
            status(here?'Private draft saved':'')
          }
        }
      }catch(e){pending=true;fail(e)}
      finally{running=false;writing=false}
    })
  }
  function keepLocal(){
    latest=local()
    other=null
    pending=true
    status('Saving private draft…')
    flush()
  }
  function restore(){
    // Recheck the current user's access at the time of explicit restore.
    if(running)return
    const before=local()
    running=true
    serialize(scope,async()=>{
      try{
        const data=await rpc({p_action:'read'})
        if(data.token!==token||before!==local()){different(data);return}
        pending=false
        install(data)
      }catch(e){fail(e)}
      finally{running=false}
    })
  }
  function retry(){
    if(running||denied)return
    if(token===undefined)start()
    else if(other)restore()
    else flush()
  }
  function edit(entry){
    if(denied)return
    latest=local()
    pending=true
    if(other)return
    clearTimeout(timer)
    status('Saving private draft…')
    if(!entry)flush()
    else timer=setTimeout(flush,600)
  }
  start()
  function beforeUnload(event){
    if(denied||(!pending&&!writing&&!other))return
    flush()
    event.preventDefault()
    event.returnValue=true
  }
  return {edit,flush,beforeUnload,stop(){active=false;flush()}}
}

export function useWorkingDraft(key,initial,version,enabled=true) {
  const {user}=useAuth()
  // Only the restricted team session uses cross-device private drafts.
  // The regular project editor keeps its working buffer in the current tab.
  const hasTeamBackup=enabled&&user.app_metadata?.workspace_scope==='design'
  const scope=prefix+user.id+':'+key
  const [state,render]=useState(()=>({scope,entry:recover(scope)}))
  const current=useRef(state)
  const server=useRef(null)
  const [recovery,notify]=useState(null)
  if(state.scope!==scope){
    const next={scope,entry:recover(scope)}
    current.current=next
    render(next)
  }
  const replace=useCallback(entry=>{
    if(current.current.scope!==scope)return
    try{
      if(entry)sessionStorage.setItem(scope,JSON.stringify(entry))
      else sessionStorage.removeItem(scope)
    }catch{
      if(entry)entry={...entry,volatile:true}
      try{sessionStorage.removeItem(scope)}catch{/* memory only */}
    }
    if(entry?.volatile)memory.set(scope,entry)
    else memory.delete(scope)
    current.current={scope,entry}
    render(current.current)
  },[scope])
  useEffect(()=>{
    const args=hasTeamBackup&&cloudScope(user.id,key)
    notify(null)
    if(!args)return
    const local=()=>current.current.scope===scope?current.current.entry:null
    const controller=session(scope,args,local,replace,notify)
    server.current=controller
    const hide=()=>{if(document.hidden)controller.flush()}
    document.addEventListener?.('visibilitychange',hide)
    window.addEventListener?.('beforeunload',controller.beforeUnload)
    window.addEventListener?.('pagehide',controller.flush)
    return ()=>{
      document.removeEventListener?.('visibilitychange',hide)
      window.removeEventListener?.('beforeunload',controller.beforeUnload)
      window.removeEventListener?.('pagehide',controller.flush)
      controller.stop()
      server.current=null
    }
  },[user.id,key,hasTeamBackup,scope,replace])
  const commit=useCallback(entry=>{
    if(current.current.scope!==scope)return
    replace(entry&&server.current?{...entry,pending:true,token:entry.token??current.current.entry?.token??null}:entry)
    server.current?.edit(entry)
  },[scope,replace])
  const clear=useCallback(()=>commit(null),[commit])
  const stamp=JSON.stringify(version??null)
  const setValue=useCallback(update=>{
    const previous=current.current.entry
    const value=typeof update==='function'?update(previous?previous.value:initial):update
    if(sameText(value,initial)||JSON.stringify(value)===JSON.stringify(initial))return clear()
    commit({value,stamp:previous?.stamp??stamp,expires:Date.now()+ttl})
  },[initial,stamp,commit,clear])
  const keep=useCallback(()=>{
    if(current.current.entry)commit({...current.current.entry,volatile:false,stamp})
  },[commit,stamp])
  const currentStatus=hasTeamBackup&&recovery?.scope===scope?recovery:null
  // A locally cached backup cannot be displayed while access to the source
  // is still being checked. The editor's own read is also role-scoped.
  const waiting=Boolean(hasTeamBackup&&cloudScope(user.id,key)&&!currentStatus?.checked&&!currentStatus?.message)
  const locked=waiting||Boolean(currentStatus?.denied)
  const entry=enabled&&!locked&&state.scope===scope?state.entry:null
  const remote=waiting?{message:'Checking private drafts…'}:currentStatus?.message?currentStatus:null
  return {remote,locked,otherSession:Boolean(remote?.other),value:entry?entry.value:initial,setValue,clear,keep,discard:clear,
    conflict:Boolean(entry&&entry.stamp!==stamp),stored:Boolean(entry&&!entry.volatile)}
}
