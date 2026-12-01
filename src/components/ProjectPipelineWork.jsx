import PipelineEvidenceEditor from './PipelineEvidenceEditor.jsx'
import {useEffect, useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {createProjectStagePlanRepository} from '../data/projectStagePlanRepository.js'
import {projectStagePlan} from '../data/projectStagePlan.js'
import {groupPipelineCards, recordedNextAction} from '../data/projectWorkPipeline.js'

const serviceNames = {branding:'Branding & Design', website:'Website', marketing:'Marketing'}
const repository = createProjectStagePlanRepository(supabase)

function Cards({rows, records, journey}) {
  return <ul className="divide-y divide-[var(--anka-line)]">{rows.map(row=>{
    const record=records.get(row.key)
    const stage=journey.get(record?.linked_engagement_stage_instance_id)
    const next=row.nextAction || recordedNextAction(record?.description)
    return <li key={row.key} className="py-2">
      <Link className="font-semibold underline" to={row.href}>{row.title}</Link>
      <span className="ml-2 text-sm">{row.key.startsWith('page:')?'Inventory type':'Card status'} · {row.status}</span>
      {stage&&<p className="text-sm">{stage.name} · {stage.status}</p>}
      {next&&<p className="text-sm">Next action: {next}</p>}
    </li>
  })}</ul>
}

export default function ProjectPipelineWork({workspace,rows,error,onRefresh}) {
  const [result,setResult]=useState(null)
  const [refresh,setRefresh]=useState(0)
  const organizationId=workspace.project.organization_id, projectId=workspace.project.id, engagementId=workspace.engagement?.id
  useEffect(()=>{
    const controller=new AbortController()
    setResult(null)
    if(engagementId)repository.read({organizationId,projectId,engagementId},{signal:controller.signal}).then(header=>{
      if(!controller.signal.aborted)setResult({header,plan:projectStagePlan(header)})
    }).catch(cause=>{if(!controller.signal.aborted)setResult({error:cause.message})})
    return ()=>controller.abort()
  },[organizationId,projectId,engagementId,refresh])
  const records=new Map((workspace.engagementWorkItems||[]).map(item=>['engagement_work_item:'+item.id,item]))
  const journey=new Map((workspace.journey||[]).map(stage=>[stage.id,stage]))
  const {byPhase,byService}=groupPipelineCards(rows||[])
  const pages=(rows||[]).filter(row=>row.key.startsWith('page:'))
  const seoPassed=pages.filter(page=>page.manualSeoReview?.passed&&page.schemaReview?.status==='passed').length
  const other=[...byService].filter(([name])=>!Object.values(serviceNames).includes(name)).flatMap(([,items])=>items)
  if(!result?.plan)other.push(...[...byPhase.values()].flat())
  return <section aria-label="Project pipeline" className="space-y-3">
    <div className="flex items-center justify-between"><h3>Project pipeline</h3>
      <button type="button" className="workspace-button" onClick={()=>setRefresh(n=>n+1)}>Refresh stages</button></div>
    {result?.error&&<p role="alert">{result.error}</p>}
    {!engagementId?<p>No linked engagement.</p>:!result?<p role="status">Loading saved plan…</p>:result.plan&&<p>{result.header.plan_version?'Saved plan v'+result.header.plan_version:'No saved plan yet'}</p>}
    {result?.header?.can_manage&&<PipelineEvidenceEditor workspace={workspace} rows={rows} onRefresh={onRefresh}/>}
    {error&&<p role="alert">{error}</p>}{!error&&!rows&&<p role="status">Loading project cards…</p>}
    <div className="grid gap-3 xl:grid-cols-3">{Object.entries(serviceNames).map(([track,name])=>{
      const stages=result?.plan?.tracks.find(t=>t.id===track)?.stages||[]
      const groups=result?.header?.groups.filter(group=>group.kind===track)||[]
      const cards=byService.get(name)||[]
      return <section aria-label={name} className="workspace-card min-w-0 p-4 [overflow-wrap:anywhere]" key={track}>
        <h4 className="font-semibold">{name}</h4>
        {result?.plan&&<div className="my-3">
          {groups.map(g=><div key={g.id}><strong>{g.name}</strong>
            <ol>{g.steps.map(step=><li key={step.key}>{step.label||step.key}</li>)}</ol>
          </div>)}
          <ol className="list-decimal space-y-2 pl-5">{stages.map(stage=>{
            const links=byPhase.get(stage.id)||[]
            return <li key={stage.id}><span>{stage.title}</span> <small>{stage.configured?'Mapped':stage.configurationUnavailable?'Needs remapping':'No execution mapping'}</small>
              {stage.id==='website.seo_review'&&pages.length>0&&<details><summary>Manual SEO sign-off · {seoPassed}/{pages.length} pages passed</summary>
                <p>Reviewed title, description, image alternatives and technical checks.</p>
                <ul>{pages.map(page=><li key={page.key}><Link to={page.href} className="underline">{page.title}</Link> · {page.manualSeoReview?.passed&&page.schemaReview?.status==='passed'?'Passed · '+page.manualSeoReview.date:'Schema/breadcrumb '+(page.schemaReview?.status||'pending')}</li>)}</ul>
              </details>}
              {links.length>0&&<Cards rows={links} records={records} journey={journey}/>}</li>
          })}</ol>
        </div>}
        {cards.length?<div><h5>{track==='website'?'Pages and related work':'Other service cards'}</h5><Cards rows={cards} records={records} journey={journey}/></div>:!stages.some(s=>byPhase.has(s.id))&&rows&&!error&&<p>No recorded cards.</p>}
      </section>
    })}</div>
    {other.length>0&&<details className="workspace-card p-4"><summary>Other project work ({other.length})</summary><Cards rows={other} records={records} journey={journey}/></details>}
  </section>
}
