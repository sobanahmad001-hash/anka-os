import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import SalesConversationDesk from '../../src/apps/SalesConversationDesk.jsx'
import {appendOnce} from '../../src/data/salesConversations.js'
import {samples,people,incoming} from './sample.js'
import Icon from '../../src/apps/SalesConversationIcons.jsx'
import './shell.css'

function Demo(){
 const [actor,as]=useState('agent')
 const [version,reset]=useState(0)
 const [cards,replace]=useState(()=>samples(Date.now()))
 const [drafts,store]=useState({})
 const [lastCheck,stamp]=useState(Date.now)
 const sequence=useRef(0)
 function update(id,change){replace(all=>all.map(c=>c.id===id?change(c):c))}
 function add(id,entry,promise){
  const item={...entry,id:'sample'+ ++sequence.current,at:Date.now(),actor}
  update(id,c=>({...c,events:appendOnce(c.events,item),tasks:promise?[...c.tasks,promise]:c.tasks,
   blocker:entry.outcome==='Do not call'?'Do not call':entry.outcome==='Not interested'?'Declined':c.blocker,
   declined:entry.outcome==='Not interested'||c.declined}))
 }
 function complete(id,promise){
  update(id,c=>({...c,tasks:c.tasks.map(t=>t===promise?{...t,completed:true}:t)}))
 }
 function saveDraft(id,draft){
  store(all=>({...all,[actor]:{...all[actor],[id]:draft}}))
 }
 function check(){
  stamp(Date.now())
  const item=incoming(actor,Date.now())
  const id=actor==='manager'?'bay':'clear'
  if(cards.find(c=>c.id===id).events.some(e=>e.id===item.id))return false
  update(id,c=>({...c,events:appendOnce(c.events,item)}))
  return true
 }
 useEffect(()=>{
  // A deterministic local mailbox. Manual and scheduled checks use the same id.
  const timer=setInterval(()=>{
   if(document.hidden)return
   const now=Date.now(), item=incoming(actor,now)
   stamp(now)
   replace(all=>all.map(c=>c.id===(actor==='manager'?'bay':'clear')?
    {...c,events:appendOnce(c.events,item)}:c))
  },90000)
  return ()=>clearInterval(timer)
 },[actor,version])
 function restart(){
  replace(samples(Date.now()));store({});stamp(Date.now());reset(v=>v+1)
 }
 return <div className="ankaDemo">
  <header className="brandBar">
   <strong><svg width="28" height="28" fill="none" viewBox="0 0 32 32" aria-hidden="true"><path d="m3 26 11-22h4l11 22h-6L16 12 9 26Z" fill="#6ce0b6"/><path d="m16 18 4 8h-8Z" fill="#c5f8db"/></svg>Anka Sales</strong>
   <span className="demoFlag">Preview</span>
   <div className="viewAs" aria-label="Sample account">{['agent','manager'].map(k=><button key={k} aria-pressed={actor===k} onClick={()=>as(k)}>{people[k].role}</button>)}</div>
   <button className="restart" title="Reset sample data" aria-label="Reset sample data" onClick={restart}><Icon name="sync" size={15}/><span>Reset</span></button>
  </header>
  <div className="wrap">
   <SalesConversationDesk key={actor+version} {...{actor,people,cards,drafts,saveDraft,add,complete,check,lastCheck}} manager={actor==='manager'} connected/>
   <footer className="disclaimer"><Icon name="info" size={15}/>Sample data only. Calls, mail and follow-ups stay in this preview. Reload to reset.</footer>
  </div>
 </div>
}
createRoot(document.getElementById('root')).render(<Demo/>)
