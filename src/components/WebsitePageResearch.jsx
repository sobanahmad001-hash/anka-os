import {useEffect,useMemo,useState} from 'react'
import ReactMarkdown from 'react-markdown'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabase.js'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'

export default function WebsitePageResearch({project,page}){
 const {user}=useAuth()
 const [rows,setRows]=useState([]),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
 const [locale,setLocale]=useState(page.targets?.[0]?.locale||page.sourceTargets?.[0]?.source?.locale||'')
 const scope=useMemo(()=>({organizationId:project.organization_id,projectId:project.id,channel:'website'}),[project.organization_id,project.id])
 useEffect(()=>{
  let active=true;setRows([]);setError('')
  supabase.rpc('read_website_page_research',{p_org:scope.organizationId,p_project:scope.projectId,p_page:page.id})
   .then(({data,error})=>{if(active){if(error)setError(error.message);else setRows(data||[])}}).catch(()=>{if(active)setError('Saved page research could not be loaded.')})
  return()=>{active=false}
 },[scope,page.id,refresh])
 const input={kind:'page_research',page_id:page.id,expected_revision:page.revision,locale:locale.trim()}
 return <section aria-label="Website page chat" className="website-page-research workspace-card p-3 space-y-3">
  <h4>Website chat · Research and page brief</h4>
  <p>Ask for competitor research, search intent or a conversion-aware brief for this page. Anka searches the web and compares the saved page targets and Search Console report. The proposal stays here for review.</p>
  <label className="block">Research market and language<input className="block w-full" maxLength={100} value={locale} onChange={e=>setLocale(e.target.value)} placeholder="For example: Pakistan, English"/></label>
  {locale.trim().length>=2&&user?.id&&<ProjectSharedAiAction key={page.id+':'+locale.trim()} scope={scope} actorId={user.id} input={input} onAnswer={()=>setRefresh(n=>n+1)}/>}
  {error&&<p role="alert">{error}</p>}
  {rows.map(row=><article key={row.id} className="space-y-2">
   <h5>App-native research proposal · {row.evidence?.research?.status==='pending_review'?'Pending review':'Incomplete evidence'}</h5>
   <p>{row.evidence?.research?.observed_at||row.created_at} · Requested scope: {row.evidence?.input?.locale}</p>
   {row.evidence?.input?.expected_revision!==page.revision&&<p role="status">The page has changed since this proposal. Recheck before using it.</p>}
   <ReactMarkdown>{row.body}</ReactMarkdown>
   <p>{row.evidence?.research?.limitations||'Research evidence unavailable. Do not treat this proposal as verified.'}</p>
   <details><summary>Search and source evidence</summary>
    {(row.evidence?.research?.actions||[]).map((action,i)=><p key={i}>{action.type}: {action.queries?.join('; ')} {action.url&&<a href={action.url} target="_blank" rel="noreferrer">{action.url}</a>}</p>)}
    <ul>{(row.evidence?.research?.sources||[]).map(s=><li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul>
   </details>
  </article>)}
  {!rows.length&&!error&&<p>No app-native research proposal saved for this page.</p>}
  <p>Assigned keywords and the live website remain unchanged. Review the proposal before applying any separate page edits.</p>
 </section>
}
