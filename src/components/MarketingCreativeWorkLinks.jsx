import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {createCreativeWorkRepository,creativeAssetsHref} from '../data/creativeWorkLinks.js'
const repository=createCreativeWorkRepository(supabase)
export default function MarketingCreativeWorkLinks({organizationId,projectId,recordKind,recordId}){
 const [rows,setRows]=useState([]),[error,setError]=useState('')
 useEffect(()=>{const controller=new AbortController();setRows([]);setError('');repository.links({organizationId,projectId},controller.signal).then(items=>{if(!controller.signal.aborted)setRows(items.filter(r=>r.target_kind===recordKind&&r.target_id===recordId))}).catch(()=>{if(!controller.signal.aborted)setError('Creative links could not be verified.')});return()=>controller.abort()},[organizationId,projectId,recordKind,recordId])
 if(!rows.length&&!error)return null
 return <section aria-label="Linked creative versions"><h3>Creative versions</h3>{rows.map(row=><Link key={row.id} className="workspace-button" to={creativeAssetsHref(projectId,row.source,row.service_id)}>{row.title} · {row.format} · Open exact version</Link>)}{error&&<p role="status">{error}</p>}</section>
}
