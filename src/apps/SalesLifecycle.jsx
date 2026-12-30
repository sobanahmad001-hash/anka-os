import {useState} from 'react'
import {lanes,lifecycle} from '../data/salesLifecycle.js'
import './salesLifecycle.css'

const stamp=s=>new Date(s).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
const pct=(n,d)=>d?Math.round(100*n/d)+'%':'—'
export default function SalesLifecycle({board,rows,now,actor,manager,onOpen,onDeal,onCalendar,refresh}){
 const [tab,choose]=useState('Prospecting'),[stage,filter]=useState(''),[query,search]=useState(''),[limit,more]=useState(25)
 const [agent,select]=useState(''),[priority,toggle]=useState(false)
 const selected=rows.filter(r=>!agent||r.owner_id===agent)
 const records=lifecycle(selected,manager?board.deals:board.my_deals,now)
 const names=new Map([...(board.agents||[]),...(board.closers||[])].map(a=>[a.id,a.label]))
 const count=stages=>records.filter(x=>stages.includes(x.stage)).length
 const deals=records.filter(r=>r.deal),won=count(lanes.Delivery),lost=count(['Lost'])
 const visible=records.filter(x=>(stage?stage===x.stage:lanes[tab].includes(x.stage))&&(!priority||x.rank<=3)&&
  [x.row.name,x.row.details?.company_name,x.deal?.name,x.reason].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 function view(t,s=''){choose(t);filter(s);more(25)}
 return <section className="sl-flow" aria-label="Sales pipeline">
  <header><div><strong>{manager?'Team pipeline':'My pipeline'}</strong>
   <small>{selected.length} active contacts · {deals.length} linked deals · {pct(won,won+lost)} win rate on decided deals</small></div>
   <div><button onClick={()=>onCalendar(true)}>Calendar</button> <button onClick={refresh}>Refresh</button></div></header>
  <div className="sl-tools">
   <input type="search" aria-label="Find pipeline record" placeholder="Find contact or deal" value={query} onChange={e=>{search(e.target.value);more(25)}}/>
   {manager&&<select aria-label="Contact owner" value={agent} onChange={e=>{select(e.target.value);more(25)}}>
    <option value="">All contact owners</option>{[...names].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
   <label><input type="checkbox" checked={priority} onChange={e=>toggle(e.target.checked)}/> Needs attention</label>
  </div>
  <div className="sl-lanes">{Object.keys(lanes).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>view(t)}>{t}<b>{count(lanes[t])}</b></button>)}</div>
  <div className="sl-stages">{lanes[tab].map(s=><button key={s} aria-pressed={stage===s} onClick={()=>view(tab,stage===s?'':s)}>{s} · {count([s])}</button>)}</div>
  <small>Counts follow contact ownership. Each active meeting and linked deal appears once. Search and attention filter the list below.</small>
  {tab==='Delivery'&&<p>Open a won deal to request handoff. The owner approves the destination in Workshop handoff. The receiving team accepts the work to start kickoff.</p>}
  <div className="sl-list"><h2>{stage||tab} · {visible.length}</h2>
   {!visible.length&&<p>{stage||query||priority||agent?'No matching records. Clear filters to see more.':tab==='Closing'?'Discovery and qualified deals will appear here.':tab==='Delivery'?'Won deals will appear here for handoff.':'No active prospects in this view.'}</p>}
   {visible.slice(0,limit).map(({row:r,deal,meeting,stage:s,due,reason,rank})=><article key={deal?.id||meeting?.id||r.id}>
    <button className="sl-contact" onClick={()=>onOpen(r)}><b>{deal?.name||r.name}</b>
     <small>{deal?.name?r.name+' · ':''}{r.owner_id===actor?'Me':names.get(r.owner_id)||(!r.owner_id?'Unassigned':'Team')} {deal?.amount&&' · '+deal.amount+' '+(deal.currency||'')}</small></button>
    <span className="sl-badge">{s}</span>
    <div><strong className={rank<2?'sl-hot':''}>{reason}</strong>{due&&<small>{stamp(due)} local</small>}</div>
    {deal&&manager?<button onClick={()=>onDeal(deal.id)}>Deal</button>:<button onClick={()=>onOpen(r)}>Open →</button>}
   </article>)}
   {visible.length>limit&&<button onClick={()=>more(limit+25)}>Show more</button>}
   {(stage||query||priority||agent)&&<button onClick={()=>{search('');select('');toggle(false);view(tab)}}>Clear filters</button>}
  </div>
 </section>
}
