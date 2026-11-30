import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {projectChatCardPath,resolveProjectChatCardPath} from '../data/projectChatChannels.js'

export default function WorkCardChatLink({detail,signal}) {
 const [path,setPath]=useState(null)
 useEffect(()=>{
  let active=true
  setPath(null)
  resolveProjectChatCardPath(supabase,detail,{signal}).then(value=>{if(active&&!signal?.aborted)setPath(value)}).catch(()=>{if(active&&!signal?.aborted)setPath(projectChatCardPath(detail))})
  return()=>{active=false}
 },[detail,signal])
 return path?<Link className="workspace-button" to={path}>Open owning project chat</Link>:<button className="workspace-button" disabled>Finding owning chat…</button>
}
