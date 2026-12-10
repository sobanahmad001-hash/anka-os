import {readContentWord} from '../data/contentWordSource.js'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {brandingDocument} from '../data/brandingDocument.js'
import {readProjectAttachmentSheet} from '../data/readProjectAttachmentSheet.js'
import {documentSections,mergeTargets,sheetEntries} from '../data/contentIntake.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'

async function checked(query) {
  const {data,error}=await query
  if(error) throw error
  return data
}

async function destinations(scope,engagement,signal) {
  const cards=[]
  for(let offset=0;;) {
    const {items,total}=await checked(supabase.rpc('website_page_index',{...scope,p_offset:offset}).abortSignal(signal))
    cards.push(...items.map(page=>({...page,key:'page:'+page.id})))
    offset+=items.length
    if(!items.length || offset>=total) break
  }
  if(!engagement) return cards
  for(let offset=0;;offset+=250) {
    const items=await checked(supabase.from('work_items').select('id,title').eq('organization_id',scope.p_org)
      .eq('project_id',scope.p_project).eq('engagement_id',engagement).eq('department_id','marketing')
      .is('deleted_at',null).order('id').range(offset,offset+249).abortSignal(signal))
    cards.push(...items.map(item=>({...item,key:'engagement_work_item:'+item.id})))
    if(items.length<250) break
  }
  return cards
}

async function saveEntry(scope,card,entry) {
  const [kind,id]=card.key.split(':')
  if(entry.kind==='keyword') {
    if(kind!=='page') throw Error('Select a website page for the keyword.')
    const {items}=await checked(supabase.rpc('website_page_index',{...scope,p_page:id}))
    const page=items.find(p=>p.id===id)
    if(!page) throw Error('This page is no longer available.')
    const targets=mergeTargets(page,entry)
    if(targets) await checked(supabase.rpc('save_website_manual_page',{...scope,p_id:id,p_source:page.sourceId,
      p_revision:page.revision,p_page:{...page,state:page.state||'existing',mode:'targets',targets}}))
    return pageWorkspacePath(scope.p_project,id,'keywords')
  }
  // Stable per actor, destination and exact wording, including after a lost response.
  const {data:{user},error}=await supabase.auth.getUser()
  if(error || !user) throw Error('Sign in again to save the reviewed wording.')
  const title=entry.title.trim()||card.title
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(
    ['content-import-v1',scope,user.id,card.key,title,entry.body]))))
  bytes[6]=(bytes[6]&15)|80
  bytes[8]=(bytes[8]&63)|128
  const hex=Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('')
  const version=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
  const saved=await checked(supabase.rpc('save_work_content',{...scope,p_card_kind:kind,p_card_id:id,p_request:version,
    p_previous:null,p_title:title,p_body:entry.body}))
  if(saved!==version) throw Error('The saved version did not match. Retry this entry.')
  const reopened=await checked(supabase.rpc('work_content_version',{...scope,p_id:saved}))
  if(reopened?.id!==saved || reopened.body!==entry.body || reopened.title!==title) throw Error('Could not verify the saved wording. Retry this entry.')
  return kind==='page'?pageWorkspacePath(scope.p_project,id,'content')+'&reviewVersion='+version:'/sphere/workspace/items/'+kind+'/'+id
}

export default function ContentImportReview({org,project,engagement}) {
  const [cards,setCards]=useState(null),[entries,setEntries]=useState([]),[error,setError]=useState('')
  const [busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0)
  const flight=useRef(false)
  useEffect(()=>{
    const controller=new AbortController()
    destinations({p_org:org,p_project:project},engagement,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setCards(value)})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[org,project,engagement,refresh])
  function change(index,values) {setEntries(previous=>previous.map((row,i)=>i===index?{...row,...values}:row))}
  async function run(action) {
    if(flight.current)return
    flight.current=true;setBusy(true);setError('')
    try{await action()}catch(e){setError(e.message)}finally{flight.current=false;setBusy(false)}
  }
  async function read(files) {
    const result=[]
    for(const file of files) {
      if(/\.(csv|xlsx)$/i.test(file.name)) {
        const {workbook}=await readProjectAttachmentSheet(file)
        for(const sheet of workbook.sheets.filter(s=>!s.hidden && s.rows.length)) result.push(...sheetEntries(sheet,file.name,cards))
      } else {
        const structured=/\.docx$/i.test(file.name)?await readContentWord(file,cards):null
        if(structured){result.push(...structured);continue}
        const doc=await brandingDocument(file)
        result.push(...documentSections(doc.text,doc.name,cards))
      }
    }
    setEntries(previous=>{
      const combined=[...previous,...result]
      return combined.map(row=>{
        if(row.kind!=='keyword'||row.destination||row.title)return row
        const matched=combined.filter(k=>k.kind==='keyword'&&k.destination&&k.body.toLowerCase()===row.body.toLowerCase())
        const keys=[...new Set(matched.map(k=>k.destination))]
        return keys.length===1?{...row,destination:keys[0],role:matched[0].role}:row
      })
    })
  }
  return <section className="workspace-card space-y-4 p-4" aria-label="Import content for review">
    <h2>Import content for review</h2>
    <p>Attach copy and keyword sheets. Review the destination and wording before saving each entry.</p>
    <label>Content documents and keyword sheets <input type="file" multiple disabled={busy||!cards}
      accept=".docx,.pdf,.md,.txt,.csv,.xlsx" onChange={event=>{const files=Array.from(event.target.files);event.target.value='';void run(()=>read(files))}}/></label>
    {error&&<p role="alert">{error}</p>}
    {!cards&&<button type="button" className="workspace-button" onClick={()=>setRefresh(v=>v+1)}>Reload destinations</button>}
    {entries.map((entry,i)=>{
      const card=cards.find(c=>c.key===entry.destination)
      return <fieldset key={i} className="workspace-card grid gap-2 p-3" disabled={busy||Boolean(entry.saved)}>
        <legend>{entry.title && <strong>{entry.title} · </strong>}{entry.kind==='keyword'?'Keyword':'Copy'} · {entry.source}</legend>
        {entry.kind==='keyword' && (entry.volume || entry.difficulty) && <p>Source volume {entry.volume||'—'} · Difficulty {entry.difficulty||'—'}</p>}
        <label>Destination <select value={entry.destination} onChange={e=>change(i,{destination:e.target.value})}>
          <option value="">Choose a destination</option>{cards.filter(c=>entry.kind!=='keyword'||c.key.startsWith('page:')).map(c=><option key={c.key} value={c.key}>{c.title} · {c.path||'Marketing'}</option>)}</select></label>
        <label>{entry.kind==='copy'?'Wording':'Term'} <textarea className="block w-full" rows={entry.kind==='copy'?6:2} value={entry.body} onChange={e=>change(i,{body:e.target.value})}/></label>
        {entry.kind==='keyword'&&<><label>Role <select value={entry.role} onChange={e=>change(i,{role:e.target.value})}>
          <option value="primary">Primary</option><option value="supporting">Supporting</option></select></label>
          {['intent','locale'].map(key=><label key={key}>{key} <input value={entry[key]} onChange={e=>change(i,{[key]:e.target.value})}/></label>)}</>}
        {entry.saved?<Link to={entry.saved}>{entry.kind==='copy'?'Open saved wording':'Open page keywords'}</Link>:
          <button type="button" className="workspace-button" disabled={!card||!entry.body.trim()} onClick={()=>void run(async()=>{
            const saved=await saveEntry({p_org:org,p_project:project},card,entry);change(i,{saved})
          })}>Save reviewed {entry.kind==='copy'?'draft':'keyword'}</button>}
      </fieldset>
    })}
  </section>
}
