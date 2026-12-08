import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {keywordMapGroups,pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {displayPageTitle} from '../data/projectWorkPipeline.js'
import {SearchConsolePage} from './SearchConsole.jsx'
export default function WebsiteKeywordMap({project,pages}){
 const [tree,setTree]=useState(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('read_website_product_tree',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{if(!active)return;if(error)throw error;setTree(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id])
 return <section aria-label="Site keyword map"><h2>Keyword map</h2><p>Chosen primary and supporting targets are editable on the same page. Google queries are dated observations, not assigned targets.</p>{error?<p role="alert">Hierarchy unavailable: {error}</p>:!tree?<p>Loading saved hierarchy…</p>:keywordMapGroups(pages,tree).map(group=><section key={group.id}><h3>{displayPageTitle(group.label)}</h3>{group.pages.map(page=><article key={page.id} className="workspace-card p-3"><h4><a href={pageWorkspacePath(project.id,page.id,'keywords')}>{displayPageTitle(page.title)||page.path}</a></h4><p>{page.path}</p>{(page.mode==='undecided'?page.sourceTargets:page.targets)?.length?<><p>{page.mode==='undecided'?'Saved strategy targets · no manual override':'Chosen page targets'}</p><ul>{(page.mode==='undecided'?page.sourceTargets.map(t=>({query:t.source?.term,role:t.role})):page.targets).map((target,i)=><li key={i}>{target.query} · {target.role}</li>)}</ul></>:<p>{page.mode==='none'?'No organic targets chosen.':'No targets recorded.'}</p>}<details><summary>Observed Google queries and dates for this page</summary><SearchConsolePage project={project} page={page}/></details></article>)}</section>)}</section>
}
