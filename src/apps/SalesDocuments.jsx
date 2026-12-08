import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

export default function SalesDocuments({recordId,editable}){
 const [files,setFiles]=useState([]),[links,setLinks]=useState([]),[error,setError]=useState(''),[version,refresh]=useState(0),[busy,setBusy]=useState(false),[download,setDownload]=useState(null)
 useEffect(()=>{
  let active=true
  Promise.all([supabase.storage.from('sales-documents').list(recordId,{limit:100,sortBy:{column:'created_at',order:'desc'}}),supabase.from('sales_document_links').select('id,title,url').eq('record_id',recordId).order('created_at',{ascending:false})]).then(([a,b])=>{
   if(active){setFiles(a.data||[]);setLinks(b.data||[]);setError((a.error||b.error)?.message||'')}
  });return ()=>{active=false}
 },[recordId,version])
 async function upload(file){
  if(!file)return
  if(file.size>20971520){setError('Choose a file under 20 MB.');return}
  setBusy(true)
  const name=crypto.randomUUID()+'_'+file.name.replace(/[^a-zA-Z0-9._-]/g,'_')
  const {error}=await supabase.storage.from('sales-documents').upload(recordId+'/'+name,file,{upsert:false})
  setBusy(false);setError(error?.message||'');if(!error)refresh(v=>v+1)
 }
 async function addLink(e){
  e.preventDefault();const form=e.currentTarget,data=new FormData(form)
  const {error}=await supabase.from('sales_document_links').insert({record_id:recordId,title:data.get('title'),url:data.get('url')})
  setError(error?.message||'');if(!error){form.reset();refresh(v=>v+1)}
 }
 async function openFile(name){
  const {data,error}=await supabase.storage.from('sales-documents').createSignedUrl(recordId+'/'+name,60,{download:name.slice(37)})
  setError(error?.message||'');setDownload(data?.signedUrl?{url:data.signedUrl,name:name.slice(37)}:null)
 }
 return <details><summary>Documents</summary>{error&&<p role="alert">{error}</p>}<ul>{links.map(l=><li key={l.id}><a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a></li>)}{files.map(f=><li key={f.name}><button onClick={()=>openFile(f.name)}>{f.name.slice(37)}</button></li>)}</ul>
 {download&&<a href={download.url} rel="noreferrer">Download {download.name}</a>}
 {editable&&<><label>Upload attachment<input type="file" disabled={busy} onChange={e=>upload(e.target.files[0])}/></label>
 <form onSubmit={addLink}><label>Document title<input required name="title"/></label><label>Document link<input required name="url" type="url"/></label><button>Add link</button></form></>}</details>
}
