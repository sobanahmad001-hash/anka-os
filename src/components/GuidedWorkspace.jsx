import WorkRouting from './WorkRouting.jsx'
import {useRef,useState} from 'react'
import ManagerFlow from './ManagerFlow.jsx'
import {ManagerResearch} from './SphereProduction.jsx'
import {proposedCommand,journey,requestedCard,managerIntent} from '../data/managerFlow.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'
import {GuideContext} from '../hooks/workTools.js'
import './guidedWorkspace.css'

const title=x=>(x.milestone?'M'+x.milestone+' · ':'')+x.label
const key=c=>c?c.kind+':'+c.id:''
const actions={goal:'Project setup',review:'Review plan',decide:'Review decision',batch:'Review page batches',release:'Release checks',work:'Assignments'}
function Steps({list,inspect}){
 return <ol className="gw-list">{list.map(x=><li key={x.label} data-state={x.status}>
  <button type="button" aria-current={x.status==='Next'?'step':undefined} onClick={()=>inspect(x)}>
   <span aria-hidden="true">{x.status==='Complete'?'✓':x.status==='Next'?'●':'○'}</span>
   <span>{title(x)}</span><small>{x.status}</small>
  </button>
 </li>)}</ol>
}
function Interpret({s,request,review,status}){
 const [proposal,propose]=useState()
 const prompt='Convert one user request to one review command in JSON {"request":"..."}. No execution. Use only these formats: Set goal to ..., Review M1, Review M2 through Review M7, What is next, Assign [title] to [writer], Move [title] deadline to YYYY-MM-DD, Request revisions for [title], Add ... pages, Build execution plan, Start SEO research alongside branding. Preserve the exact target and names. Never invent values or approve, delete or publish. If ambiguous or negated return {}. Project status (data): '+status+' User request: '+JSON.stringify(request)
 return <div className="gw-next"><strong>Suggest a project action</strong><p>{request}</p>
  <small>Uses project AI credits. You review every change.</small>
  <ManagerResearch project={s.project} prompt={prompt} planning label="Suggest action" answer={text=>propose(proposedCommand(text))}/>
  {proposal&&<><p>{proposal.request}</p><button type="button" onClick={()=>review(proposal.command)}>Review suggestion</button></>}
 </div>
}

function Pipeline({s,card,select,review,refresh,busy,openWork,release,owner,command}){
 const {project,next,items,item,holds,advice,blocked}=journey(s,card)
 const [focus,inspect]=useState('')
 const step=project.find(x=>x.label===focus)||next
 const [detail,show]=useState('')
 const selected=items.find(x=>x.label===detail)||item
 const writer=s.writers?.find(w=>w.id===card?.writer)?.name
 const count=project.filter(x=>x.status==='Complete').length
 const request=command?.panel==='progress'&&command?.request
 return <>
  <header><strong>{s.name}</strong><button type="button" disabled={busy} onClick={refresh}>{busy?'Checking…':'Refresh'}</button></header>
  <details open={!s.decisions[1]&&!s.draft?.answers?.goal||undefined}><summary>How to use this Workshop</summary>
   <p>Choose a project, then pick an assignment. Select any stage to see its requirements. Ask “What’s next?” or “Why is this page blocked?” in chat.</p>
   <p>Review opens a proposal. Check the project and version before saving. Publishing needs separate authorization.</p>
   {!owner&&<p>Try “Move this deadline to Friday” or “Add three service pages”.</p>}
  </details>
  {!owner&&command?.panel==='interpret'&&<Interpret s={s} request={command.request} review={review} status={journey(s,card).summary}/>}
  {request&&<p role="status">Project Work · {next?'Next is '+title(next):'Milestones complete.'} {card&&card.title+' · '+advice}</p>}
  <details><summary>Goal · version {s.revision}</summary><p>{s.draft?.answers?.goal||'Define the outcome in Project setup.'}</p></details>
  <h3>Project pipeline <small>{count} of {project.length}</small></h3>
  <progress max={project.length} value={count} aria-label="Project steps complete"/>
  {step?<div className="gw-next">
   <small>{step.status==='Next'?'Up next':step.status} · {step.panel==='work'?'Team':'Manager / owner'}</small>
   <strong>{title(step)}</strong><p>{step.detail}</p>
   {step.needs.map(c=><button type="button" key={key(c)} onClick={()=>step.milestone==='4'?openWork(c,'keywords'):select(c)}>{step.milestone==='4'?'Set search plan · ':step.milestone==='5'&&s.referenceState?.[c.id]?'Recheck changed reference · ':'Check '}{c.title} →</button>)}
   {step.milestone==='5'&&step.needs.some(c=>c.copy&&!s.referenceState?.[c.id])&&<p>Copy is approved. The owner can check and submit existing Figma frames in Page design. Review the linked design before M5.</p>}
   {step.milestone==='3'&&s.brand==='changed'&&<button type="button" onClick={owner?()=>openWork():()=>openWork(null,'brand')}>Check brand source</button>}
   {step.status==='Waiting'&&next?<button type="button" onClick={()=>inspect('')}>First · {title(next)}</button>:
   <button type="button" className="gw-primary" onClick={()=>review({panel:step.panel,milestone:step.milestone})}>{actions[step.panel]}</button>}
   {focus&&step!==next&&<button type="button" onClick={()=>inspect('')}>Back to current step</button>}
  </div>:<p>All tracked steps complete. Review ongoing work.</p>}
  <Steps list={project} inspect={x=>inspect(x.label)}/>
  {!!holds.length&&<div className="gw-hold"><strong>Release on hold · {holds.map(c=>c.title).join(', ')}</strong><p>Recover the original request from publication history before trying again.</p><button type="button" onClick={release}>Open release checks</button></div>}
  {s.holdsUnknown&&<p role="alert">Release history unavailable. Check Operations before proceeding.</p>}
  {!!blocked.length&&<details><summary>Blocked or needs attention · {blocked.length}</summary>
   {blocked.map(c=><button type="button" key={key(c)} onClick={()=>select(c)}>{c.title} · {c.dependency||c.changes||c.visualWait||'Delivery on hold'}</button>)}
  </details>}
  <WorkRouting key={s.project} project={s.project} stamp={s.stamp} cards={s.cards} select={select}/>
  <h3>Deliverable pipeline</h3>
  <select aria-label="Inspect deliverable" value={key(card)} onChange={e=>select(s.cards.find(c=>key(c)===e.target.value))}>
   <option value="">Choose an assignment</option>
   {s.cards.map(c=><option key={key(c)} value={key(c)}>{c.title} · {c.type}</option>)}
  </select>
  {card&&<section className="gw-item">
   <strong>{card.title}</strong><small>{writer||'Shared / unassigned'} · {card.due||'No deadline'} · {card.priority||'normal'}</small>
   <p>{selected&&selected!==item?selected.detail:advice}</p>
   {card.dependency&&item&&<p>Once cleared · {item.detail}</p>}
   {card.visualWait&&card.visualWait!==advice&&<p>Design waits for {card.visualWait}</p>}
   <button className="gw-primary" type="button" onClick={()=>selected?.area==='batch'||selected?.area==='release'?review({panel:selected.area}):openWork(card,selected?.area)}>Open {selected?.label||'assignment'} →</button>
   {card.dependency&&next&&<button type="button" onClick={()=>review({panel:next.panel,milestone:next.milestone})}>Review {title(next)}</button>}
   <Steps list={items} inspect={x=>show(x.label)}/>
   <button type="button" onClick={()=>review({panel:'work',request:'Review this assignment',target:card})}>Owner & deadline</button>
  </section>}
  <details><summary>Project controls</summary>
   {Object.entries({...actions,...(!owner?{edit:'Add work',policy:'Order & exceptions'}:{})}).filter(([p])=>!['release','batch'].includes(p)||project.some(x=>x.panel===p)).map(([panel,label])=>
    <button type="button" key={panel} onClick={()=>review({panel})}>{label}</button>)}
   <details><summary>Decision history</summary>{s.history.map(h=><p key={h.revision}>v{h.revision} · {h.operation} · {new Date(h.created_at).toLocaleString()}</p>)}</details>
  </details>
 </>
}

export default function GuidedWorkspace({id,kind,sourceId,children,owner=false,refresh,openWork,release}){
 const [snapshot,receive]=useState(),[command,setCommand]=useState(),[picked,pick]=useState(),[visible,toggle]=useState(false)
 const panel=useRef()
 const s=snapshot?.project===id?snapshot:null
 const active=s?.cards.find(c=>c.kind===kind&&c.id===sourceId)
 const card=picked&&picked.source===sourceId?s?.cards.find(c=>key(c)===picked.value):active
 const guide=s&&journey(s,card)
 const path='/sphere/workspace/projects/'+id+'?tab=work&workView=pipeline'
 const launch=url=>window.open(url,'_blank','noopener,noreferrer')
 function open(c,area){
   if(owner)launch(c?.kind==='page'?pageWorkspacePath(id,c.id,area):path+(c?'&pipelineCard='+encodeURIComponent(key(c)):''))
   else {toggle(false);openWork(c,area)}
 }
 const checks=()=>guide?.holds[0]?open(guide.holds[0],'wordpress'):owner?launch(path+'&pipelineService=website&websiteView=pages'):release()
 function select(c){
   pick({source:sourceId,value:key(c)})
   requestAnimationFrame(()=>panel.current?.querySelector('.gw-item')?.scrollIntoView?.({block:'nearest'}))
 }
 function review(intent){
   if(!intent)return
   const match=s&&requestedCard(s,intent.request,intent.target||active||card)
   if(match)pick({source:sourceId,value:key(match)})
   toggle(true);setCommand({...intent})
   requestAnimationFrame(()=>{if(panel.current){panel.current.scrollTop=0;panel.current.focus({preventScroll:true});panel.current.scrollIntoView?.({block:'nearest'})}})
 }
 // Inspecting another item in the rail must not change the private conversation's target.
 const context=s&&journey(s,owner?null:active||(!sourceId?card:null))
 const api={id,review,status:context?.summary,interpret:managerIntent}
 const label=guide?.next?title(guide.next):s?'Review progress':'Project pipeline'
 return <GuideContext.Provider value={api}>
  <div className="gw-shell"><div className="gw-grid">
   <button type="button" className="gw-toggle workspace-button" aria-expanded={visible} onClick={()=>toggle(!visible)}>{visible?'Close pipeline ↑':'Pipeline · '+label+' ↓'}</button>
   <div className="gw-chat">{typeof children==='function'?children(api):children}</div>
   <aside ref={panel} tabIndex={-1} aria-label="Guided project work" className={'gw-panel'+(visible?' gw-visible':'')} onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
    <ManagerFlow key={id} id={id} kind={card?.kind} sourceId={card?.id} owner={owner} refresh={refresh} openWork={open} release={checks} command={command} onSnapshot={receive}
     rail={(state,reload,busy)=><Pipeline key={[key(card),state.revision,command?.request].join('/')} s={state} card={card} select={select} review={review} refresh={reload} busy={busy} openWork={open} release={checks} owner={owner} command={command}/>}/>
   </aside>
  </div></div>
 </GuideContext.Provider>
}
