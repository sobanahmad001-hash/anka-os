import {MoveContacts,InactiveContacts} from './SalesInactive.jsx'
import {runContactImport} from '../data/salesContactImport.js'
import {useState,useEffect,useRef} from 'react'
import {supabase} from '../lib/supabase'
import {groupsFor,visibleRows,summaryByCampaign,smart,nextInList} from '../data/salesFocus.js'
import {ContactUpload} from './SalesContactDirectory.jsx'
import {CampaignGuide} from './SalesProjects.jsx'
import './salesFocus.css'

function Initials({name}){
 const letters=name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()
 return <span className={'sf-avatar sf-tone'+(letters.charCodeAt(0)%5)} aria-hidden="true">{letters}</span>
}
function title(r){return r.details.company_name||r.name}
function subtitle(r){
 if(r.review)return 'Review'
 if(r.promise)return 'Callback'
 if(r.reply)return 'Reply'
 return r.task?.category==='first'||!r.last_touch&&!r.task?'New':r.task?'Follow-up':'Contacted'
}
function CampaignLink({row,board,org,onChange}){
 const [message,notify]=useState(''),[busy,wait]=useState(false)
 async function submit(e){
  e.preventDefault()
  const form=e.currentTarget
  const {business,...entry}=Object.fromEntries(new FormData(form))
  wait(true)
  try{
   const {data,error}=await supabase.rpc('sales_campaign_intake',{org,business,entries:[{...entry,target:row.id,source:row.source}]})
   if(error)throw error
   notify(data.added?'Campaign linked. Ownership unchanged.':data.reasons[0]?.reason)
   if(data.added){form.reset();onChange()}
  }catch{notify('Could not confirm. Refresh and check campaign links before retrying.')}finally{wait(false)}
 }
 return <details><summary>Link campaign or opening</summary>
 <form onSubmit={submit}><label>Business<select name="business" required>{board.campaignBusinesses?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label>Campaign<input name="campaign" required maxLength={100}/></label>
 <label>Opening<input name="role" maxLength={160}/></label>
 <label>Location<input name="location" maxLength={160}/></label>
 <label>Posting URL<input type="url" name="source_url" maxLength={500}/></label>
 <button disabled={busy}>Link to this contact</button>{message&&<p role="status">{message}</p>}</form></details>
}
function LinkSelection({rows,org,businesses,onChange}){
 const [pending,setPending]=useState(false),[message,notify]=useState('')
 const run=useRef(0)
 useEffect(()=>()=>{run.current++},[])
 async function link(e){
  e.preventDefault()
  const {campaign,business}=Object.fromEntries(new FormData(e.currentTarget))
  if(!campaign.trim()||pending||!rows.length)return
  if(!window.confirm('Link these '+rows.length+' contacts to '+campaign.trim()+'? Owners and tasks will stay unchanged.'))return
  const token=++run.current
  setPending(true)
  try{
   const items=rows.map((r,i)=>({row:i+1,entry:{campaign,business,target:r.id,source:r.source}}))
   const result=await runContactImport(items,entries=>supabase.rpc('sales_campaign_intake',{org,business,entries}),state=>notify(state.next+' checked'),null,()=>token===run.current)
   if(token!==run.current)return
   notify(result.added+' linked · '+result.skipped+' skipped. '+result.error+' '+result.reasons.map(x=>title(rows[x.row-1])+' · '+x.reason).join(' / '))
   onChange()
  }finally{if(run.current===token)setPending(false)}
 }
 return <details><summary>Link filtered contacts to a campaign</summary>
 <form onSubmit={link}><label>Business<select name="business" required>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label>Campaign<input required maxLength={100} name="campaign"/></label>
 <p>Review all {rows.length} filtered contacts. No assignment or outreach.</p>
 <details><summary>Check selection</summary>{rows.map(r=><p key={r.id}>{title(r)} · {r.name}</p>)}</details>
 <button disabled={pending||!rows.length||rows.length>1000}>Link {rows.length} contacts</button>
 {rows.length>1000&&<p>Filter to 1,000 or fewer contacts.</p>}
 {message&&<p role="status">{message}</p>}</form></details>
}

function Report({rows,pick}){
 const stats=summaryByCampaign(rows)
 return <section className="sf-report"><h3>Campaign performance</h3><p>Current portfolio by business. Activity covers each contact’s full history. A contact can appear in several campaigns.</p>
 {!stats.length?<p>No linked campaigns yet. Import a campaign or link an existing contact.</p>:
 <div style={{overflowX:'auto'}}><table><thead><tr>{['Campaign','Companies','Contacts','Openings','Unassigned','Review','Outbound calls','Contacts connected','Held','Qualified'].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{stats.map(g=><tr key={g.key}><td><button onClick={()=>pick({business:g.pipeline,list:'campaign:'+g.campaign,q:'',owner:''})}>{g.business} · {g.campaign}</button></td>
 {['companies','contacts','openings','unassigned','review','attempts','connected','held','qualified'].map(k=><td key={k}>{g[k]}</td>)}</tr>)}</tbody></table></div>}</section>
}
export default function SalesFocus({workspace,org,actor,board,manager,now,contact,onOpen,onChange,editor,notices,children,busy}){
 const {state,update,back,extras,relationships,importing,setImporting}=workspace
 const {business='',list='today',q='',owner=''}=state
 const [label,nameList]=useState(''),[message,notify]=useState(''),[saving,wait]=useState(false)
 const rows=groupsFor(board,now,actor,manager)
 const inactiveCount=board.rows.filter(r=>r.inactive).length
 const history=manager?visibleRows(groupsFor(board,now,actor,manager,true),{business,owner,list:'all'}):[]
 const filtered=visibleRows(rows,state)
 const scope=visibleRows(rows,{business,owner,list:'all'})
 const selected=rows.find(r=>r.id===contact?.id)
 const index=selected?filtered.findIndex(r=>r.id===selected.id):-1
 const current=selected||filtered[0],businesses=board.campaignBusinesses||[]
 const next=selected&&nextInList(board,state,now,actor,manager,selected.id)
 const campaigns=new Map(),sources=new Map()
 for(const r of scope){
  for(const c of new Set(r.signals.filter(s=>!business||s.pipeline===business).map(s=>s.campaign)))campaigns.set(c,(campaigns.get(c)||0)+1)
  sources.set(r.source,(sources.get(r.source)||0)+1)
 }
 const heading=smart.find(([k])=>list===k)?.[1]||list.slice(list.indexOf(':')+1)
 const chosen=useRef(null)
 useEffect(()=>{chosen.current?.scrollIntoView?.({block:'nearest'})},[selected?.id])
 function pick(value){
  if(busy)return
  update(value);notify('');setImporting(false)
  if(contact)back()
 }
 function change(fields){pick({...state,...fields})}
 async function save(remove_id=null){
  wait(true);notify('')
  try{
   const {error}=await supabase.rpc('sales_focus_view',{org,label,criteria:state,remove_id})
   if(error)throw error
   nameList('');notify(remove_id?'List removed':'List saved');onChange()
  }catch{notify('Check list name and access. Refresh to see your saved lists.')}finally{wait(false)}
 }
 function item(key,label,n,icon){
  return <button key={key} disabled={busy} className="sf-filter" aria-pressed={list===key} onClick={()=>change({list:key,q:''})}>
   <span aria-hidden="true">{icon}</span><span>{label}</span><b>{n}</b></button>
 }
 return <div className={'sf-grid'+(contact?' sf-reading':'')}>
 <aside className="sf-left">
 <select aria-label="Business" value={business} onChange={e=>change({business:e.target.value,list:'all',q:''})}>
 <option value="">All businesses</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
 {manager&&<select aria-label="Filter by agent" value={owner} onChange={e=>change({owner:e.target.value})}><option value="">All owners</option><option value="unassigned">Unassigned</option>{board.agents?.map(a=><option value={a.id} key={a.id}>{a.label}</option>)}</select>}
 <h3>Smart lists</h3><div className="sf-smart">{smart.map(([k,t],i)=>item(k,t,visibleRows(scope,{list:k}).length,['◷','⚑','↩','↻','＋','◇','☷'][i]))}</div>
 <h3>Campaigns <button aria-label="Import campaign" onClick={()=>{if(contact)back();setImporting(true)}}>＋</button></h3>
 {[...campaigns].map(([s,n])=>item('campaign:'+s,s,n,'◎'))}
 {!campaigns.size&&<button className="sf-add" onClick={()=>{if(contact)back();setImporting(true)}}>+ Import campaign</button>}
 <h3>Sources</h3>{[...sources].sort((a,b)=>b[1]-a[1]).map(([s,n])=>item('source:'+s,s,n,'·'))}
 {board.focusViews?.length>0&&<h3>Saved lists</h3>}
 {board.focusViews?.map(v=><div key={v.id} className="sf-saved"><button onClick={()=>pick(Object.fromEntries(['owner','business','list','q'].filter(k=>typeof v.settings[k]==='string').map(k=>[k,v.settings[k]])))}>{v.name}</button><button disabled={saving} aria-label={'Remove '+v.name} onClick={()=>save(v.id)}>×</button></div>)}
 {relationships}
 </aside>
 <div className="sf-mid">
 <div className="sf-tools"><h2>{heading} <small>{filtered.length}</small></h2>
 <input aria-label="Search this list" type="search" placeholder="Search this list" value={q} onChange={e=>change({q:e.target.value})}/>
 <details><summary>Save filters</summary><form onSubmit={e=>{e.preventDefault();save()}}><input required aria-label="List name" maxLength={100} placeholder="List name" value={label} onChange={e=>nameList(e.target.value)}/><button disabled={saving}>Save private list</button></form></details>
 {!contact&&<MoveContacts key={JSON.stringify(state)} rows={filtered} {...{org,onChange}} disabled={busy}/>}
 {message&&<small role="status">{message}</small>}</div>
 {filtered.map((r,i)=><button key={r.id} disabled={busy} ref={index===i?chosen:null} className="sf-row" aria-pressed={current?.id===r.id} onClick={()=>onOpen(r)}>
 <Initials name={title(r)}/><span><strong>{title(r)}</strong><small>{[r.signals[0]?.location||r.details.city||r.details.industry,subtitle(r)].filter(Boolean).join(' · ')}</small></span></button>)}
 {!filtered.length&&<p>No matches. <button onClick={()=>pick({list:'all'})}>Show all contacts</button></p>}
 </div>
 <div className="sf-right">
 {notices}
 {business&&list.startsWith('campaign:')&&(!contact||index>=0)&&
  <CampaignGuide key={JSON.stringify([org,actor,business,list])} org={org} business={business} campaign={list.slice(9)}/>}
 {list!=='today'&&list!=='promises'&&rows.some(r=>r.promise&&Date.parse(r.promise.due_at)<=now&&r.id!==selected?.id)&&<button className="sf-urgent" disabled={busy} onClick={()=>pick({list:'promises'})}>Check due promises →</button>}
 {contact&&<div className="sf-breadcrumb"><button disabled={busy} onClick={back}>‹ {heading}</button>
 <span>{index<0?'Outside list':(index+1)+' of '+filtered.length}</span>
 <button disabled={busy||index<=0} aria-label="Previous contact" onClick={()=>onOpen(filtered[index-1])}>‹</button>
 <button disabled={busy||index<0||index+1>=filtered.length} aria-label="Next contact" onClick={()=>onOpen(filtered[index+1])}>›</button></div>}
 {importing&&!contact&&<section className="scd sales-desk-card sf-import"><button onClick={()=>setImporting(false)}>Close import</button><ContactUpload expanded org={org} manager={manager} businesses={businesses} initialCampaign={list.startsWith('campaign:')?list.slice(9):''} initialBusiness={business} onChange={onChange}/></section>}
 {contact?<>{selected&&<><MoveContacts key={selected.id} single rows={[selected]} org={org} disabled={busy} onChange={()=>{back();onChange()}}/>{editor}
 <p className="sf-next">{next?'Up next · '+title(next):'No other eligible action in this list'}</p>
 {manager&&<CampaignLink {...{board,org,onChange}} row={selected}/>}
 {extras}</>}{!selected&&<><p>Contact inactive or unavailable. Return to your list.</p>{inactiveCount>0&&<InactiveContacts {...{org,manager,onChange}} expanded count={inactiveCount}/>}</>}</>:
 <>{current&&!importing&&<section className="sf-preview">
 <div className="sf-breadcrumb">{heading} · 1 of {filtered.length}</div>
 <div className="sf-heading"><Initials name={title(current)}/><div><h2>{title(current)}</h2><p>{[current.details.industry,current.details.city,subtitle(current)].filter(Boolean).join(' · ')}</p></div></div>
 <p>{current.promise?.title||current.reason||current.label}</p>
 <button className="sf-primary" onClick={()=>onOpen(current)}>Open contact →</button>
 </section>}
 {manager&&filtered.length>0&&!importing&&<LinkSelection key={JSON.stringify(state)} rows={filtered} {...{org,businesses,onChange}}/>}
 {manager&&<Report rows={history} pick={pick}/>}
 <InactiveContacts {...{org,manager,onChange}} count={inactiveCount}/>
 {children}</>}
 </div></div>
}
