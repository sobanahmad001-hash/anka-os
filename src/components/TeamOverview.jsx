import {visibleQueue,ownerKey,decisionGroups} from '../data/teamQueue.js'
import './teamOverview.css'

const columns = [
  ['Review','review'],
  ['Missing owner','assignment'],
  ['Blocked','blocked'],
  ['Overdue','late'],
  ['Implementation','implementation'],
  ['Client decision','client'],
  ['Ready to deliver','ready'],
  ['Delivery issue','failure'],
  ['Verify','verification'],
]

function Stats({items,filter,project}) {
  return columns.map(([title,match])=>{
    const count=items.filter(r=>r[match]).length
    return <td key={title} data-label={title} data-flag={count?title:null}>{count?<button type="button" aria-label={title+' · '+count+' · '+(project?.project_name||'All projects')} onClick={()=>filter(match,project?.project_id)}>{count}</button>:0}</td>
  })
}

function Portfolio({projects,items,chooseProject,filter}) {
  const grouped=new Map(projects.map(project=>[project.project_id,[]]))
  const owners=new Map()
  for (const item of items) {
    grouped.get(item.project.project_id)?.push(item)
    const owner=item.owner || 'Unassigned'
    const id=ownerKey(item)
    if (!owners.has(id)) owners.set(id,{owner,count:0,late:0})
    const load=owners.get(id)
    load.count++
    if (item.late) load.late++
  }
  return <div className="ops-portfolio">
    <div className="ops-scroll">
      <table aria-label="Project overview">
        <thead><tr><th scope="col">Project</th>{columns.map(([title])=><th scope="col" key={title}>{title}</th>)}</tr></thead>
        <tbody>{projects.map(p=><tr key={p.project_id}>
          <th scope="row"><button type="button" onClick={()=>chooseProject(p.project_id)}>{p.project_name}</button></th>
          <Stats items={grouped.get(p.project_id)} filter={filter} project={p}/>
        </tr>)}</tbody>
        {projects.length>1 && <tfoot><tr><th scope="row">Total</th><Stats items={items} filter={filter}/></tr></tfoot>}
      </table>
    </div>
    {items.length>0 && <details className="ops-load">
      <summary>Workload by next owner · {items.length} open</summary>
      <ul>{Array.from(owners).sort((a,b)=>b[1].count-a[1].count).map(([key,{owner,count,late}])=>
        <li key={key}><button onClick={()=>filter('owner:'+key)}>{owner} · {count}{late>0&&<span className="tw-late"> · {late} overdue</span>}</button></li>)}</ul>
      <p>Each open item counts once, against whoever needs to act next. A role is shown when no name is available.</p>
    </details>}
  </div>
}

export default function TeamOverview({rows,projects,mode,select,onDecision,chooseProject,filter}) {
  if (!projects.length) return null
  const manager=mode==='manager'
  const items=visibleQueue(rows,manager?'Overview':mode==='design'?'My Queue':'My Day')
  const decisions=manager?decisionGroups(projects,items):[]
  const actions=items.filter(r=>r.actionable)
  const next=actions[0]
  const waiting=items.length-actions.length
  const mentions=rows.filter(r=>r.mentions>0 && r.unread>0).length
  const blocked=items.filter(r=>r.blocked||r.late).length
  const revisions=actions.filter(r=>r.changesDue && !r.blocked).length
  return <section className="ops-overview" aria-label="Current work">
    <div className="ops-lead">
      <div aria-live="polite" aria-atomic="true">
        <h2>{next?<button onClick={()=>filter('for-me')}>{actions.length} for you</button>:decisions.length?decisions.length+' project decisions':waiting?'Waiting on next steps':'No open work'}</h2>
        <div className="ops-summary">
          {waiting>0 && <button onClick={()=>filter('waiting')}>{waiting} waiting</button>}
          {revisions>0 && <button onClick={()=>filter('changes')}>{revisions} to revise</button>}
          {blocked>0 && <button onClick={()=>filter('at-risk')}>{blocked} blocked or overdue</button>}
          {mentions>0 && <button onClick={()=>filter('mentioned')}>Mentioned in {mentions} {mentions===1?'thread':'threads'}</button>}
          {next && !waiting && !revisions && !blocked && !mentions && <span>{next.dueToday?"Due today":"Ready to start"}</span>}
        </div>
      </div>
      {next && <button type="button" className="ops-next" onClick={()=>select(next.key)}>
        <span>{next.nextAction} · {next.project.project_name}</span>
        <strong>{next.card.title}</strong>
        <span aria-hidden="true">→</span>
      </button>}
    </div>
    {decisions.map(({key,project,title,step,items})=><button key={key} className="workspace-card tw-decision" onClick={()=>onDecision(project.project_id,step)}>
      <strong>{project.project_name} · {items.length?items.length+' waiting':'Setup'}</strong>
      <span>{step==='3'&&project.pipeline?.brand_source==='changed'?'Review changed frames':title} →</span>
      <small>{project.pipeline?.active_services??'—'} active services · {project.pipeline?.brand_source==='changed'?'Brand references changed':project.pipeline?.missing?.length?project.pipeline.missing.length+' discovery gaps':'Manager review'}</small>
    </button>)}
    {manager&&<details><summary>Project totals and team workload</summary><Portfolio projects={projects} items={items} filter={filter} chooseProject={chooseProject}/></details>}
  </section>
}
