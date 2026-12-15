import {useCallback, useRef, useState} from 'react'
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
export function useWorkingDraft(key,initial,version) {
  const {user}=useAuth()
  const scope=prefix+user.id+':'+key
  const [state,render]=useState(()=>({scope,entry:recover(scope)}))
  const current=useRef(state)
  if(state.scope!==scope){
    const next={scope,entry:recover(scope)}
    current.current=next
    render(next)
  }
  const commit=useCallback(entry=>{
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
  const clear=useCallback(()=>commit(null),[commit])
  const stamp=JSON.stringify(version??null)
  const setValue=useCallback(update=>{
    const previous=current.current.entry
    const value=typeof update==='function'?update(previous?previous.value:initial):update
    if(JSON.stringify(value)===JSON.stringify(initial))return clear()
    commit({value,stamp:previous?.stamp??stamp,expires:Date.now()+ttl})
  },[initial,stamp,commit,clear])
  const keep=useCallback(()=>{
    if(current.current.entry)commit({...current.current.entry,volatile:false,stamp})
  },[commit,stamp])
  const entry=state.scope===scope?state.entry:null
  return {value:entry?entry.value:initial,setValue,clear,keep,discard:clear,
    conflict:Boolean(entry&&entry.stamp!==stamp),stored:Boolean(entry&&!entry.volatile)}
}
