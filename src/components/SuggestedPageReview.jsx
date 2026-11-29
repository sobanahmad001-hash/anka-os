import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {usePageHealth} from './WebsitePageHealth.jsx'
import {summarizePageHealth} from '../data/websitePageHealth.js'
import {Link} from 'react-router-dom'
export default function SuggestedReview({project}){
 const [pages,setPages]=useState([])
 useEffect(()=>{
  let active=true
  supabase.rpc('website_pages_table',{p_org:project.organization_id,p_project:project.id,p_search:'',p_filter:'all',p_owner:null,p_offset:0,p_sort:'title',p_attention:'all'})
   .then(({data,error})=>{if(active&&!error)setPages(data?.items||[])}).catch(()=>{})
  return ()=>{active=false}
 },[project.id,project.organization_id])
 const health=usePageHealth(project,pages.map(p=>p.id),0)
 const flagged=health.rows.find(row=>summarizePageHealth(row).aspects.some(a=>a.issues))
 const page=pages.find(p=>p.id===flagged?.id)
 return page?<p className="my-2"><Link className="underline" to={'?tab=website-work&page='+encodeURIComponent(page.id)}>Review {page.title} →</Link></p>:null
}
