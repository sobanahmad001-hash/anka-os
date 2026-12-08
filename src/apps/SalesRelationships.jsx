import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function SalesRelationships({record, editable, onOpen}) {
  const [links,setLinks]=useState([])
  const [matches,setMatches]=useState([])
  const [search,setSearch]=useState('')
  const [relation,setRelation]=useState('company')
  const [version,refresh]=useState(0)
  const [error,setError]=useState('')
  const [history,setHistory]=useState([])
  useEffect(()=>{
    let active=true
    Promise.all([
      supabase.from('sales_relations').select('record_id,related_id,source:sales_records!record_id(*),target:sales_records!related_id(*)').or('record_id.eq.'+record.id+',related_id.eq.'+record.id),
      supabase.from('sales_record_history').select('*').eq('record_id',record.id).order('changed_at',{ascending:false}).limit(50)
    ]).then(([relations,audit])=>{
      if(!active)return
      setLinks(relations.data||[]);setHistory(audit.data||[])
      if(relations.error||audit.error)setError((relations.error||audit.error).message)
    })
    return ()=>{active=false}
  },[record.id,version])
  useEffect(()=>{
    let active=true
    const timer=setTimeout(()=>{
      supabase.from('sales_records').select('id,name').eq('organization_id',record.organization_id).eq('kind',relation).eq('archived',false).ilike('name','%'+search.trim()+'%').order('name').order('id').limit(20).then(({data,error})=>{
        if(active){setMatches(data||[]);if(error)setError(error.message)}
      })
    },200)
    return ()=>{active=false;clearTimeout(timer)}
  },[record.organization_id,relation,search])
  async function change(target,remove){
    setError('')
    const table=supabase.from('sales_relations')
    const {error}=await (remove?table.delete().eq('record_id',record.id).eq('related_id',target):table.insert({record_id:record.id,related_id:target,relation}))
    if(error)setError(error.message)
    else refresh(v=>v+1)
  }
  return <section className="space-y-3"><h2 className="text-xl">Related records</h2>{error&&<p role="alert">{error}</p>}
    <ul>{links.map(link=>{
      const outgoing=link.record_id===record.id
      const related=outgoing?link.target:link.source
      return related&&<li key={related.id}><button type="button" className="underline" onClick={()=>onOpen(related)}>{related.name}</button> · {related.kind} {outgoing&&editable&&<button type="button" onClick={()=>change(related.id,true)}>Remove link</button>}</li>
    })}</ul>
    {editable&&record.kind!=='company'&&<details><summary>Link a record</summary>
      <label>Record type<select value={relation} onChange={e=>setRelation(e.target.value)}><option value="company">Company</option>{record.kind==='deal'&&<option value="contact">Contact</option>}</select></label>
      <label>Find by name<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <ul>{matches.filter(m=>!links.some(l=>l.related_id===m.id)).map(m=><li key={m.id}><button type="button" onClick={()=>change(m.id,false)}>Link {m.name}</button></li>)}</ul>
    </details>}
    <details><summary>Record history</summary><ol>{history.map(h=><li key={h.id}>{new Date(h.changed_at).toLocaleString()} · {Object.keys(h.changes).join(', ')}</li>)}</ol></details>
  </section>
}
