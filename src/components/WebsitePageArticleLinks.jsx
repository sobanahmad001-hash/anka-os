import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {articleUrl,pageArticleLinks} from '../data/websitePageArticles.js'

export default function WebsitePageArticleLinks({project,page}){
  const [url,setUrl]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const [assets,setAssets]=useState(null),[error,setError]=useState(''),[revision,reload]=useState(0)
  const flight=useRef(false)
  const org=project.organization_id,projectId=project.id,pageId=page.id
  const links=pageArticleLinks(page.brief)
  useEffect(()=>{
    let active=true
    setAssets(null);setError('')
    supabase.rpc('list_work_card_assets',{p_org:org,p_project:projectId,p_card_kind:'page',p_card_id:pageId,p_search:'',p_offset:0})
      .then(({data,error})=>{
        if(!active)return
        if(error)throw error
        setAssets((data?.attached||[]).filter(a=>a.kind==='link'&&articleUrl(a.url)))
      }).catch(()=>{if(active)setError('Page link assets could not be loaded.')})
    return ()=>{active=false}
  },[org,projectId,pageId,revision])
  async function save(event){
    event.preventDefault()
    const href=articleUrl(url)
    if(!href){setMessage('Enter a complete HTTPS article URL.');return}
    if(flight.current)return
    flight.current=true;setBusy(true);setMessage('')
    try{
      const {error}=await supabase.rpc('attach_work_card_asset',{p_org:org,p_project:projectId,
        p_card_kind:'page',p_card_id:pageId,p_kind:'link',p_url:href})
      if(error)throw error
      setUrl('');setMessage('URL attached to this page card.');reload(n=>n+1)
    }catch(e){setMessage(e.message)}finally{flight.current=false;setBusy(false)}
  }
  return <section aria-label="Related articles" className="space-y-3"><h4>Related articles</h4>
    {links.length?<ul>{links.map(href=><li key={href}><a href={href} target="_blank" rel="noreferrer">{href}</a></li>)}</ul>:<p>No articles are identified in the saved page brief.</p>}
    <form onSubmit={save} className="space-y-2"><label className="block">Article URL<input type="url" required className="block w-full" value={url} onChange={e=>setUrl(e.target.value)} disabled={busy}/></label>
    <button type="submit" className="workspace-button" disabled={busy||!url.trim()}>{busy?'Saving…':'Attach URL to page card'}</button></form>
    {message&&<p role="status">{message}</p>}
    <h5>Links attached to this page</h5><p>Card links can include articles, design files and other references.</p>
    {error?<p role="alert">{error}</p>:!assets?<p>Loading links…</p>:assets.length?<ul>{assets.map(a=><li key={a.id}><a href={a.url} target="_blank" rel="noreferrer">{a.url}</a></li>)}</ul>:<p>No links attached.</p>}
  </section>
}
