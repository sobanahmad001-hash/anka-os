import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {useAuth} from '../context/AuthContext.jsx'
import {categoryGroups,targetsFor} from '../data/websiteDashboard.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {displayPageTitle} from '../data/projectWorkPipeline.js'
import {summarizePageHealth} from '../data/websitePageHealth.js'

const titles = {pages:'Web pages','design-queue':'Page design',onpage:'On-page SEO',technical:'Technical SEO',wordpress:'WordPress & live verification'}
const areas = {pages:'content','design-queue':'design',onpage:'onpage',technical:'technical',wordpress:'wordpress'}
const failed = 'Evidence unavailable'

async function read(name,args,signal) {
 const {data,error}=await supabase.rpc(name,args).abortSignal(signal)
 if(error) throw Error(error.message)
 return data
}

async function delivery(page,view,scope,actor,signal) {
 const args={...scope,p_page:page.id}
 let copy,assets
 if(view!=='wordpress'){
   const [state,pins]=await Promise.all([
     read('website_page_content_state',{...args,p_version:null},signal),
     read('list_work_card_assets',{...scope,p_card_kind:'page',p_card_id:page.id,p_offset:0,p_search:''},signal)
   ])
   assets=pins.attached || []
   copy=state.approved?.length?'Approved copy':assets.some(a=>a.kind==='content')?'Draft ready':'Needs copy'
   if(view==='pages') return {status:copy,detail:page.state||'Inventory page'}
 }
 const designs=await read('read_website_page_design',args,signal)
 const design=designs.find(r=>r.evidence?.design?.proposal)
 if(!design){
   if(view==='wordpress')return {status:'No design handoff recorded'}
   const frame=assets.some(a=>a.kind==='link' && /figma\.com\/design\//i.test([a.url,a.label].join(' ')))
   return {status:frame?'Figma linked':copy==='Approved copy'&&targetsFor(page).length?'Ready for design':'Needs preparation',detail:[copy,targetsFor(page).length+' keyword targets'].join(' · ')}
 }
 const version={...args,p_reply:design.id}
 const draft=await read('read_website_design_draft',version,signal)
 const approved=!!draft.approvals?.length
 if(view==='design-queue')return {status:approved?'Approved design':'Awaiting design review',detail:copy}
 if(!approved)return {status:'Awaiting design approval'}
 const context=await read('website_design_publication_context',version,signal)
 const status=await read('get_website_design_publication_status',{p_organization_id:scope.p_org,p_project_id:scope.p_project,p_engagement_id:context.engagement_id,p_actor_id:actor,p_page_id:page.id,p_reply_id:design.id},signal)
 const last=status.history?.[0],source=status.sources?.[0]
 return {status:last?.status==='succeeded'?'Published':last?'Publication '+last.status:source?.approval_id?'Ready to publish':source?'WordPress draft verified':'Ready for WordPress draft',detail:last?.created_at||source?.created_at}
}

function useDashboard(project,pages,view,actor) {
 const [state,setState]=useState({data:{},health:{},plan:null})
 const [retry,setRetry]=useState(0)
 const ids=JSON.stringify(pages.map(p=>[p.id,p.revision]))
 useEffect(()=>{
   const controller=new AbortController(),signal=controller.signal
   const scope={p_org:project.organization_id,p_project:project.id}
   const patch=value=>{if(!signal.aborted)setState(prev=>({...prev,...value}))}
   setState({data:{},health:{},plan:null,busy:true})
   async function load(){
     const plan=await read('read_website_product_tree',scope,signal)
     patch({plan})
     const health={}
     if(['technical','onpage','wordpress'].includes(view)){
       for(let i=0;i<pages.length;i+=25){
         const batch=await read('website_page_health',{...scope,p_pages:pages.slice(i,i+25).map(p=>p.id)},signal)
         for(const r of batch)health[r.id]=r
         patch({health:{...health}})
       }
     }
     let next=0
     async function worker(){
       while(next<pages.length&&!signal.aborted){
         const page=pages[next++]
         let result
         try{
           if(view==='technical'||view==='onpage'){
             const h=health[page.id]
             if(!h)throw Error('Page observation unavailable')
             const aspect=summarizePageHealth(h).aspects.find(a=>a.key===view)
             let checks=aspect.checks
             if(view==='technical'){
               const inspection=await read('website_index_inspection',{...scope,p_page:page.id},signal).catch(()=>null)
               const evidence=inspection?.result
               const current=evidence?.state==='ready'&&!inspection.recheck
               const sitemap=current && evidence.sitemap
               checks=[...checks,{label:'Google index inspection',state:current&&evidence.verdict==='PASS'?'checked':current&&['FAIL','PARTIAL'].includes(evidence.verdict)?'issue':'unknown',detail:current?evidence.verdict:'Unchecked'},
                {label:'Sitemap coverage',state:Array.isArray(sitemap)&&sitemap.length?'checked':'unknown',detail:'Recorded sitemap evidence'}]
             }
             const issues=checks.filter(c=>c.state==='issue'), unknown=checks.filter(c=>c.state==='unknown')
             result={status:issues.length?'Needs attention':unknown.length===checks.length?'Not checked':unknown.length?'Partially checked':aspect.status,issues,unknown,detail:issues.length+' findings · '+unknown.length+' unchecked',date:aspect.lastChecked}
           }else result=await delivery(page,view,scope,actor,signal)
         }catch{result={status:failed}}
         if(!signal.aborted)setState(prev=>({...prev,data:{...prev.data,[page.id]:result}}))
       }
     }
     await Promise.all(Array.from({length:4},worker))
     patch({busy:false})
   }
   load().catch(e=>patch({error:e.message,busy:false}))
   return ()=>controller.abort()
 },[project.id,project.organization_id,view,actor,ids,retry])
 return {...state,reload:()=>setRetry(x=>x+1)}
}

export default function WebsiteDashboard({project,pages,view,onManageInventory}) {
 const {user}=useAuth()
 const state=useDashboard(project,pages,view,user?.id)
 const [search,setSearch]=useState(''),[filter,setFilter]=useState(''),[issue,setIssue]=useState('')
 const records=Object.values(state.data),counts=new Map(),issues=new Map()
 for(const r of records){
   counts.set(r.status,(counts.get(r.status)||0)+1)
   for(const label of new Set((r.issues||[]).map(c=>c.label)))issues.set(label,(issues.get(label)||0)+1)
 }
 const selected=pages.filter(p=>{
   const r=state.data[p.id]
   return (!filter||r?.status===filter)&&(!issue||r?.issues?.some(c=>c.label===issue))&&
     [p.title,p.path].join(' ').toLowerCase().includes(search.trim().toLowerCase())
 })
 const matches=new Set(selected.map(p=>p.id))
 const groups=categoryGroups(pages,state.plan||{})
 const technical=view==='technical'
 const wording={pages:'Open a page to review its copy.','design-queue':'Open a page to connect its Figma frame or review saved designs.',wordpress:'Publication receipts and dated live observations appear separately.'}
 return <section className="website-inventory-view space-y-4" aria-label={titles[view]}>
 <h2>{titles[view]}</h2><p>{pages.length} pages · {groups.length} groups</p>{wording[view]&&<p>{wording[view]}</p>}
 {view==='pages'&&<button onClick={onManageInventory}>Manage inventory</button>}
 {state.busy&&<p role="status">Loading evidence · {records.length}/{pages.length}</p>}
 {(state.error||counts.has(failed))&&<p role="alert">{state.error||'Some page evidence could not be read.'} <button onClick={state.reload}>Retry</button></p>}
 <nav aria-label="Filter page status" className="flex flex-wrap gap-2"><button aria-pressed={!filter} onClick={()=>{setFilter('');setIssue('')}}>All pages</button>
 {[...counts].map(([label,count])=><button key={label} aria-pressed={filter===label} onClick={()=>{setFilter(filter===label?'':label);setIssue('')}}>{label} · {count}</button>)}</nav>
 {['technical','onpage'].includes(view)&&<section><h3>Audit findings</h3><p>{records.reduce((n,r)=>n+(r.issues?.length||0),0)} findings across {counts.get('Needs attention')||0} pages</p>
 {technical&&<p>Sitemap evidence recorded for {records.filter(r=>r.unknown&&!r.unknown.some(c=>c.label==='Sitemap coverage')).length} of {pages.length} pages.</p>}
 <div className="flex flex-wrap gap-2">{[...issues].sort((a,b)=>b[1]-a[1]).map(([label,count])=><button key={label} aria-pressed={issue===label} onClick={()=>{setIssue(issue===label?'':label);setFilter('')}}>{label} · {count}</button>)}</div></section>}
 <label>Find a page <input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
 {groups.map(group=>{const rows=group.pages.filter(p=>matches.has(p.id));return !!rows.length&&<details key={group.id} open={!!search||!!issue||!!filter||groups.length===1||undefined}><summary>{group.label} · {rows.length} pages</summary><ul>
 {rows.map(p=>{const r=state.data[p.id],source=state.health[p.id]?.source;return <li key={p.id} className="border-b py-2">
 <a href={pageWorkspacePath(project.id,p.id,areas[view])}><strong>{displayPageTitle(p.title)||p.path}</strong></a> · {r?.status||'Loading evidence'}
 <p>{p.path} {r?.detail&&' · '+r.detail}</p>
 {r?.date&&<small>Last checked {r.date}</small>}
 {view==='wordpress'&&<p>Live URL observation · {source?.observedAt&&source.url===p.url&&Number.isInteger(source.meta?.status)?'HTTP '+source.meta.status+' · '+source.observedAt:'Unchecked'}</p>}
 </li>})}</ul></details>})}
 {!selected.length&&<p>No matching pages.</p>}</section>
}
