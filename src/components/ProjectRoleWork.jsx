import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {useAuth} from '../context/AuthContext'
import ProjectDesignQueues from '../apps/ProjectDesignQueues'

const lanes = ['content','design','marketing']
const button = 'workspace-button'
const field = 'block w-full my-1 rounded border p-2 bg-transparent'
const box = 'workspace-card my-3 p-4'
const names = {page:'Website page',guideline_general:'Brand guidelines',project_task:'Calendar entry',engagement_work_item:'Calendar entry'}
const label = value => value.charAt(0).toUpperCase()+value.slice(1)
async function rpc(name, args) {
  const {data,error} = await supabase.rpc(name,args)
  if (error) throw new Error(error.message)
  return data
}
const work = (project,action,args={}) => rpc('project_role_work',{p_project:project,p_action:action,...args})
function useLoad(load,deps) {
  const [state,set] = useState(null)
  const [cycle,reload] = useState(0)
  const key=JSON.stringify([...deps,cycle])
  useEffect(()=>{
    let live=true
    load().then(data=>{if(live)set({key,data})}).catch(e=>{if(live)set({key,error:e.message})})
    return ()=>{live=false}
  },[key])
  return [state?.key===key?state:null,()=>reload(n=>n+1)]
}
function Feedback({result}) {
  if(!result)return <p role="status">Loading…</p>
  return result.error?<p role="alert">{result.error}</p>:null
}

function Brief({project,kind,id,onSaved}) {
  const [result,reload]=useLoad(()=>work(project,'read',{p_kind:kind,p_source:id}),[project,kind,id])
  return <><Feedback result={result}/>{result?.data&&<BriefForm key={result.data.version||'new'} {...{project,kind,id}} record={result.data}
    onSaved={()=>{reload();onSaved?.()}}/>}</>
}
function BriefForm({project,kind,id,record,onSaved}) {
  const [form,change]=useState({copy:record.copy,instructions:'',keywords:'',seo_title:'',seo_description:'',cta:'',needs_design:kind!=='guideline_general',...record.detail})
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const attempt=useRef(null)
  const lock=useRef(false)
  function update(name,value){change(f=>({...f,[name]:value}));attempt.current=null}
  async function act(action){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{
      if(attempt.current?.action!==action)attempt.current={action,id:crypto.randomUUID()}
      await work(project,action,{p_kind:kind,p_source:id,p_previous:record.version,p_request:attempt.current.id,p_input:form})
      onSaved()
    }catch(e){setError(e.message)}finally{lock.current=false;setBusy(false)}
  }
  const fields=[['copy','Written copy'],...(kind==='page'?[['keywords','Target keywords'],['seo_title','SEO title'],['seo_description','Meta description']]:[]),
    ['cta','Call to action'],['instructions','Design brief']]
  return <section className={box}><h3>{record.title}</h3>
    <p>{record.approved?'Reviewed by manager':record.ready?(form.needs_design?'Submitted for design':'Submitted for manager review'):record.version?'Saved draft':'Ready to write'}</p>
    <fieldset disabled={busy||!record.editable}>{fields.map(([name,title])=><label className="block my-3" key={name}>{title}
      <textarea className={field} rows={name==='copy'?5:2} value={form[name]||''} onChange={e=>update(name,e.target.value)}/></label>)}
      <label><input type="checkbox" checked={form.needs_design} onChange={e=>update('needs_design',e.target.checked)}/> Requires design</label>
    </fieldset>
    {record.design&&<p>Design · {record.design.status.replaceAll('_',' ')} {record.design.filename}
      {['desktop','mobile','figma'].map(k=>record.design[k]&&<a className="underline ml-2" href={record.design[k]} target="_blank" rel="noreferrer" key={k}>{label(k)}</a>)}</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="flex gap-2 flex-wrap mt-3">
      {record.editable&&<><button disabled={busy||!form.copy.trim()} className={button} onClick={()=>act('save')}>Save draft</button>
        <button disabled={busy||!form.copy.trim()} className={button} onClick={()=>act('submit')}>{form.needs_design?'Send to Design':'Send for review'}</button></>}
      {record.manager&&record.ready&&!record.approved&&<button disabled={busy||JSON.stringify(form)!==JSON.stringify({copy:record.copy,instructions:'',keywords:'',seo_title:'',seo_description:'',cta:'',needs_design:kind!=='guideline_general',...record.detail})} className={button} onClick={()=>act('review')}>Approve saved handoff</button>}
    </div></section>
}

export function SourceRoleBrief({project,kind,id}){
  const [opened,set]=useState(false)
  return <details className={box} onToggle={e=>set(e.currentTarget.open)}><summary>Team copy and design brief</summary>
    {opened&&<Brief {...{project,kind,id}}/>}</details>
}

function AddActivity({project,onSaved}) {
  const [eng]=useLoad(()=>work(project,'engagements'),[project])
  const [input,set]=useState({title:'',date:'',channel:'social',engagement:''})
  const [busy,spin]=useState(false),[error,fail]=useState('')
  const pending=useRef(null),locked=useRef(false)
  function update(k,v){pending.current=null;set(f=>({...f,[k]:v}))}
  async function submit(e){e.preventDefault();if(locked.current)return;locked.current=true;spin(true);fail('')
    try{
      pending.current??=crypto.randomUUID()
      const id=await work(project,'calendar',{p_request:pending.current,p_input:{...input,engagement:input.engagement||eng.data[0].id}})
      set({title:'',date:'',channel:'social',engagement:''});pending.current=null;onSaved(id)
    }catch(err){fail(err.message)}finally{locked.current=false;spin(false)}
  }
  return <details className={box}><summary>Add calendar entry</summary><Feedback result={eng}/>
    {eng?.data?.length===0&&<p>Set up the project engagement before adding a calendar entry.</p>}
    {!!eng?.data?.length&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Title<input required className={field} value={input.title} onChange={e=>update('title',e.target.value)}/></label>
      <label>Date<input required className={field} type="date" value={input.date} onChange={e=>update('date',e.target.value)}/></label>
      <label>Channel<select className={field} value={input.channel} onChange={e=>update('channel',e.target.value)}>{['social','content','email'].map(v=><option value={v} key={v}>{label(v)}</option>)}</select></label>
      {eng.data.length>1&&<label>Engagement<select className={field} value={input.engagement||eng.data[0].id} onChange={e=>update('engagement',e.target.value)}>{eng.data.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
      <button className={button}>Save calendar entry</button></fieldset>{error&&<p role="alert">{error}</p>}</form>}</details>
}

function Board({project,marketing=false}) {
  const [res,reload]=useLoad(()=>work(project,'list'),[project])
  const [choice,select]=useState('')
  const rows=(res?.data||[]).filter(r=>!marketing||['project_task','engagement_work_item'].includes(r.kind))
  const row=rows.find(r=>r.kind+'/'+r.id===choice)
  return <section>{marketing&&<AddActivity project={project} onSaved={id=>{select('project_task/'+id);reload()}}/>}
    <Feedback result={res}/>{res?.data&&<><label className="block my-3">Work card<select className={field} value={row?choice:''} onChange={e=>select(e.target.value)}>
      <option value="">Choose a card</option>{rows.map(r=><option key={r.kind+'/'+r.id} value={r.kind+'/'+r.id}>{names[r.kind]} · {r.title} · {r.status}</option>)}</select></label>
      {!rows.length&&<p>No cards available here yet.</p>}{row&&<Brief key={choice} project={project} kind={row.kind} id={row.id} onSaved={reload}/>}</>}</section>
}

export function ProjectWorkMembers({project}) {
  const [open,setOpen]=useState(false)
  return <details className={box} onToggle={e=>setOpen(e.currentTarget.open)}><summary>Project team and work roles</summary>
    {open&&<Roster key={project} project={project}/>}</details>
}
function Roster({project}) {
  const [res,reload]=useLoad(()=>rpc('project_work_members',{p_project:project}),[project])
  const [email,setEmail]=useState(''),[selected,pick]=useState([]),[msg,setMsg]=useState(''),[busy,spin]=useState(false)
  async function submit(e){e.preventDefault();if(!window.confirm('Apply these project roles to '+email+'? This account will use the restricted contributor workspace.'))return
    spin(true);setMsg('')
    try{await rpc('project_work_members',{p_project:project,p_email:email,p_lanes:selected});setMsg('Project roles saved.');setEmail('');pick([]);reload()}catch(err){setMsg(err.message)}finally{spin(false)}
  }
  return <><Feedback result={res}/>{res?.data&&<><p>Choose the roles a contributor can use in this project. Select a teammate to update their access.</p>
    <ul>{res.data.map(r=><li key={r.email}><button className={button} onClick={()=>{setEmail(r.email);pick(r.lanes);setMsg('')}}>{r.email} · {r.lanes.map(label).join(' + ')}</button></li>)}</ul>
    <form onSubmit={submit}><fieldset disabled={busy}><label>Existing contributor’s work email<input type="email" required className={field} value={email} onChange={e=>{setEmail(e.target.value);pick(res.data.find(r=>r.email.toLowerCase()===e.target.value.trim().toLowerCase())?.lanes||[])}}/></label>
    <div className="flex gap-4 my-2">{lanes.map(v=><label key={v}><input type="checkbox" checked={selected.includes(v)} onChange={e=>pick(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/> {label(v)}</label>)}</div>
    <button className={button} disabled={!selected.length&&!res.data.some(r=>r.email.toLowerCase()===email.trim().toLowerCase())}>{selected.length?'Save project roles':'Remove project access'}</button></fieldset></form>
    <details className={box}><summary>Review team work</summary><Board project={project}/></details></>}
    {msg&&<p role="status">{msg}</p>}</>
}

export default function ProjectRoleWork() {
  const {signOut,user}=useAuth()
  const [res,reload]=useLoad(()=>rpc('my_project_work_roles',{}),[user.id])
  const [id,select]=useState(''),[tab,open]=useState('')
  const row=res?.data?.find(r=>r.project_id===id)||res?.data?.[0]
  const lane=row?.lanes.includes(tab)?tab:row?.lanes[0]
  return <main className="workspace-page"><div className="workspace-container"><header className="flex justify-between items-center">
    <h1 className="workspace-title">My project work</h1><div><button className={button} onClick={reload}>Refresh</button> <button className={button} onClick={signOut}>Sign out</button></div></header>
    <Feedback result={res}/>{res?.data&&!row&&<p>No project roles assigned yet.</p>}
    {row&&<><label>Project<select className={field} value={row.project_id} onChange={e=>{select(e.target.value);open('')}}>{res.data.map(p=><option key={p.project_id} value={p.project_id}>{p.project_name}</option>)}</select></label>
    <nav className="flex gap-2" aria-label="Work roles">{row.lanes.map(v=><button className={button} key={v} aria-pressed={lane===v} onClick={()=>open(v)}>{label(v)}</button>)}</nav>
    {lane==='design'?<ProjectDesignQueues fixedProject={row.project_id}/>:<Board key={row.project_id+lane} project={row.project_id} marketing={lane==='marketing'}/>}</>}
    </div></main>
}
