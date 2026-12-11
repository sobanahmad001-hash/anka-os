import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {readSharedWork} from '../data/sharedProjectWork.js'
import {cardDestination} from '../data/departmentCards.js'
import WorkCardAssets from './WorkCardAssets.jsx'

export default function WorkshopDestination({workspace,selection,onTarget,disabled}){
  const {project}=workspace
  const [options,setOptions]=useState([]),[error,setError]=useState('')
  const [key,choose]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    choose('');onTarget(null);setOptions([]);setError('')
    readSharedWork(workspace,controller.signal).then(rows=>{
      if(controller.signal.aborted)return
      setOptions(rows)
      const requested=selection?.cardKind+':'+selection?.cardId
      const row=rows.find(r=>r.key===requested)
      if(row){
        choose(row.key)
        onTarget({key:row.key,title:row.title,project:project.id,org:project.organization_id})
      }else if(selection?.cardId)setError('This card is unavailable. Choose another destination.')
    }).catch(()=>{if(!controller.signal.aborted)setError('Could not load Work cards. Replies will stay in Workshop.')})
    return ()=>controller.abort()
  },[workspace,project.id,project.organization_id,selection?.cardKind,selection?.cardId,onTarget])
  return <div className="flex flex-wrap items-center gap-2">
    <label className="min-w-0 max-w-full">Save new AI replies to{' '}
      <select className="workspace-button max-w-full" value={key} disabled={disabled} onChange={e=>{
        const row=options.find(r=>r.key===e.target.value)
        choose(row?.key||'');setError('')
        onTarget(row?{key:row.key,title:row.title,project:project.id,org:project.organization_id}:null)
      }}>
        <option value="">Workshop only</option>
        {options.map(r=><option value={r.key} key={r.key}>{r.group} · {r.title}{r.page?' · '+r.page.path:''}</option>)}
      </select>
    </label>
    {error&&<span role="alert">{error}</span>}
    {key&&<><Link className="underline" to={cardDestination(project.id,key)}>Open Work card</Link>
      <small>Each new answer is saved as a draft. Approvals and status stay unchanged.</small>
      <details className="w-full" key={key}><summary>Files and drafts on this card</summary><WorkCardAssets project={project} cardKey={key}/></details></>}
  </div>
}
