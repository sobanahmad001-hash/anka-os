import {useRef,useState} from 'react'
import {GuideContext} from '../hooks/workTools.js'
import {designJourney,designStatus,designIntent} from '../data/designerGuide.js'
import './guidedWorkspace.css'

const sections={Brief:'Open brief',Work:'Figma & submission',Media:'Open media',Feedback:'Team discussion',Submit:'Check submission'}
function Steps({items,inspect}){
 return <ol className="gw-list">{items.map(x=><li key={x.label} data-state={x.status}>
  <button type="button" aria-current={x.status==='Next'?'step':undefined} onClick={()=>inspect(x)}>
   <span aria-hidden="true">{x.status==='Complete'?'✓':x.status==='Next'?'●':'○'}</span>
   <span>{x.label}</span><small>{x.status}</small>
  </button>
 </li>)}</ol>
}

function DesignSteps({row,evidence,open}){
 const [selected,show]=useState('')
 const flow=designJourney(row,evidence)
 const step=flow.items.find(x=>x.label===selected)
 const card=row.card
 return <div className="gw-item">
   <strong>{card.title}</strong>
   <small>{row.target?'Due '+row.target:'No deadline'} · {card.priority||'normal'} priority</small>
   <small>{[card.copy_number&&'Copy v'+card.copy_number,card.design_number&&'Design v'+card.design_number].filter(Boolean).join(' · ')}</small>
   <p role="status"><strong>{flow.action}</strong><br/>{flow.reason}</p>
   {flow.waiting&&<p>When cleared · {flow.instructions}</p>}
   <button type="button" className="gw-primary" onClick={()=>open(row,flow.area)}>{sections[flow.area]} →</button>
   <Steps items={flow.items} inspect={x=>show(selected===x.label?'':x.label)}/>
   {step&&<div><p>{step.detail}</p>
    {(!flow.waiting||step.area==='Brief')&&<button type="button" onClick={()=>open(row,step.area)}>{sections[step.area]}</button>}
   </div>}
   <div className="gw-actions">
    {['Brief','Media','Work','Feedback'].filter(area=>area!==flow.area&&(!flow.waiting||area==='Feedback')&&(!flow.closed||area!=='Media')).map(area=>
      <button type="button" key={area} onClick={()=>open(row,area)}>{sections[area]}</button>)}
   </div>
 </div>
}

export default function DesignerWorkspace({designProject:project,designRows,activeDesign,openDesign,evidence,refresh,children}){
 const [visible,toggle]=useState(false),[picked,pick]=useState(),[stage,inspect]=useState('')
 const panel=useRef()
 const id=project.project_id
 const rows=designRows.filter(r=>r.design&&r.project.project_id===id)
 const active=rows.find(r=>r.key===activeDesign?.key)
 const row=(picked?.from===active?.key&&rows.find(r=>r.key===picked?.key))||active||rows.find(r=>!r.done)||rows[0]
 const {stages,next,counts,summary}=designStatus(project,rows,active,evidence)
 const current=stages.find(x=>x.label===stage)||next
 const ready=rows.find(x=>x.actionable&&x.key!==row?.key)
 function open(target,area,patch){
   toggle(false)
   openDesign(target,{area,patch})
 }
 function review(intent){
   const target=rows.find(r=>r.key===intent.key)
   if(target&&intent.area!=='Progress'&&(!target.dependency||['Feedback','Brief'].includes(intent.area))&&
     (!target.done||intent.area!=='Media')){
     open(target,intent.area,intent.patch);return
   }
   inspect('');pick({from:active?.key,key:target?.key})
   toggle(true)
   requestAnimationFrame(()=>{if(panel.current){panel.current.scrollTop=0;panel.current.focus({preventScroll:true});panel.current.scrollIntoView?.({block:'nearest'})}})
 }
 const guide={id,designer:true,status:summary,review,interpret:q=>designIntent(q,rows,active)}
 return <GuideContext.Provider value={guide}>
  <div className="gw-shell"><div className="gw-grid">
   <button className="gw-toggle workspace-button" type="button" aria-expanded={visible} onClick={()=>toggle(!visible)}>
    {visible?'Close pipeline ↑':'Pipeline · '+(next?.label||'Designs')+' ↓'}
   </button>
   <div className="gw-chat">{typeof children==='function'?children(guide):children}</div>
   <aside ref={panel} tabIndex={-1} aria-label="Designer guide" className={'gw-panel'+(visible?' gw-visible':'')} onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
    <header><strong>{project.project_name}</strong><button type="button" onClick={refresh}>Refresh</button></header>
    <small>{counts.ready} ready for you · {counts.waiting} blocked</small>
    <details open={!rows.length||undefined}><summary>How to use your Workshop</summary>
     <p>Choose a design. Ask “What’s next?”, “Open my brief” or “Show feedback”. Prepare images and video in Media, then place them in Figma.</p>
     <p>Paste both page links in chat as “Use desktop [link] mobile [link]”. Review the draft, save it and choose a reviewer. Only you can confirm submission.</p>
    </details>
    <h3>Project pipeline <small>{project.design_progress?'v'+project.design_progress.revision:'Project Work'}</small></h3>
    <progress max={stages.length} value={stages.filter(x=>x.status==='Complete').length} aria-label="Project steps complete"/>
    {current?<div className="gw-next"><small>{current.status} · Project</small><strong>{current.label}</strong><p>{current.detail}</p>
      {stage&&<button type="button" onClick={()=>inspect('')}>Back to current step</button>}
    </div>:<p>{stages.some(x=>x.status==='Unconfirmed')?'Refresh to check project milestones.':'Tracked approvals complete. Check ongoing assignments.'}</p>}
    <details><summary>All project steps</summary><Steps items={stages} inspect={x=>inspect(x.label)}/></details>
    {ready&&<button type="button" className="gw-primary" onClick={()=>open(ready,ready.changesDue?'Work':'Brief')}>Ready now · {ready.card.title} →</button>}
    <h3>Deliverable pipeline</h3>
    {row?<><select aria-label="Inspect design assignment" value={row.key} onChange={e=>pick({from:active?.key,key:e.target.value})}>
      {rows.map(r=><option key={r.key} value={r.key}>{r.card.title} · {r.status}</option>)}
     </select>
     {row!==active&&<small>Preview only · Open the assignment to switch chats.</small>}
     <DesignSteps key={row.key} row={row} evidence={evidence} open={open}/>
    </>:<p>No design assignments yet. Use project chat to prepare ideas while waiting for a handoff.</p>}
    {!!counts.waiting&&<details><summary>Waiting for others · {counts.waiting}</summary>
     {rows.filter(r=>r.dependency&&!r.done).map(r=><button type="button" key={r.key} onClick={()=>pick({from:active?.key,key:r.key})}>{r.card.title} · {r.dependency.title} · {r.dependency.owner||'Manager'}</button>)}
    </details>}
   </aside>
  </div></div>
 </GuideContext.Provider>
}
