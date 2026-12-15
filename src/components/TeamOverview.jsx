import {visibleQueue} from '../data/teamQueue.js'
import './teamOverview.css'

const columns = [
  ['Review',r=>r.review],
  ['Blocked',r=>r.blocked],
  ['Overdue',r=>r.late],
  ['Ready to deliver',r=>r.ready],
]

function Stats({items}) {
  return columns.map(([title,match])=>{
    const count=items.filter(match).length
    return <td key={title} data-label={title} data-flag={count?title:null}>{count}</td>
  })
}

function Portfolio({projects,items,chooseProject}) {
  const grouped=new Map(projects.map(project=>[project.project_id,[]]))
  const owners=new Map()
  for (const item of items) {
    grouped.get(item.project.project_id)?.push(item)
    const owner=item.owner || 'Unassigned'
    const key=item.lane==='design'?item.card.designer:
      item.lane==='content' && !item.assignment?item.card.assignee||item.card.author:null
    const id=key || 'role:'+owner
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
          <Stats items={grouped.get(p.project_id)}/>
        </tr>)}</tbody>
        {projects.length>1 && <tfoot><tr><th scope="row">Total</th><Stats items={items}/></tr></tfoot>}
      </table>
    </div>
    {items.length>0 && <details className="ops-load">
      <summary>Workload by next owner · {items.length} open</summary>
      <ul>{Array.from(owners).sort((a,b)=>b[1].count-a[1].count).map(([key,{owner,count,late}])=>
        <li key={key}><span>{owner}</span><strong>{count}</strong>{late>0&&<span className="tw-late">{late} overdue</span>}</li>)}</ul>
      <p>Each open item counts once, against whoever needs to act next. A role is shown when no name is available.</p>
    </details>}
  </div>
}

export default function TeamOverview({rows,projects,mode,select,chooseProject,filter}) {
  if (!projects.length) return null
  const manager=mode==='manager'
  const items=visibleQueue(rows,manager?'Overview':mode==='design'?'My Queue':'My Day')
  const actions=items.filter(r=>r.actionable)
  const next=actions[0]
  const waiting=items.length-actions.length
  const mentions=rows.filter(r=>r.mentions>0 && r.unread>0).length
  const blocked=items.filter(r=>r.blocked||r.late).length
  const revisions=actions.filter(r=>r.changesDue && !r.blocked).length
  return <section className="ops-overview" aria-label="Current work">
    <div className="ops-lead">
      <div aria-live="polite" aria-atomic="true">
        <h2>{next?actions.length+' for you':waiting?'No action needed right now':'No open work'}</h2>
        <div className="ops-summary">
          {waiting>0 && <span>{waiting} waiting</span>}
          {revisions>0 && <button onClick={()=>filter('attention')}>{revisions} to revise</button>}
          {blocked>0 && <button onClick={()=>filter('attention')}>{blocked} blocked or overdue</button>}
          {mentions>0 && <button onClick={()=>filter('messages')}>Mentioned in {mentions} {mentions===1?'thread':'threads'}</button>}
          {next && !waiting && !revisions && !blocked && !mentions && <span>{next.dueToday?"Due today":"Ready to start"}</span>}
        </div>
      </div>
      {next && <button type="button" className="ops-next" onClick={()=>select(next.key)}>
        <span>{next.nextAction} · {next.project.project_name}</span>
        <strong>{next.card.title}</strong>
        <span aria-hidden="true">→</span>
      </button>}
    </div>
    {manager&&<Portfolio projects={projects} items={items} chooseProject={chooseProject}/>}
  </section>
}
