import HomepageFigmaBridge from './HomepageFigmaBridge.jsx'
import {useEffect,useState,useCallback} from 'react'
import {supabase} from '../lib/supabase.js'

import {homepageProject,homepageCard,previewLabels as labels} from '../data/homepageFigmaExports.js'
const targetCard='engagement_work_item:'+homepageCard
const filename=/^Raahbaan Homepage (above fold|desktop|mobile) - ([a-f0-9-]{36})\.png$/


function PreviewImage({asset,kind}){
  const [src,setSrc]=useState(''),[error,setError]=useState(false),[attempt,retry]=useState(0)
  useEffect(()=>{
    let active=true
    setSrc('');setError(false)
    supabase.storage.from(asset.bucket).createSignedUrl(asset.path,300).then(({data,error})=>{
      if(!active)return
      if(error||!data?.signedUrl)setError(true)
      else setSrc(data.signedUrl)
    }).catch(()=>{if(active)setError(true)})
    return()=>{active=false}
  },[asset.bucket,asset.path,attempt])
  return <figure>{error?<button type="button" onClick={()=>retry(n=>n+1)}>Retry {labels[kind]} preview</button>:src&&<img src={src} alt={labels[kind]} onError={()=>setError(true)} style={{display:'block',width:'100%',maxWidth:kind==='mobile'?390:1200,height:'auto'}}/>}<figcaption>{labels[kind]}</figcaption></figure>
}

export default function HomepageFigmaPreviews({project,cardKey}){
  const [assets,setAssets]=useState([]),[error,setError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const onSaved=useCallback(()=>setRefresh(value=>value+1),[])
  useEffect(()=>{
    let active=true
    if(project.id!==homepageProject||cardKey!==targetCard)return
    const [kind,id]=cardKey.split(':')
    supabase.rpc('list_work_card_assets',{p_org:project.organization_id,p_project:project.id,p_card_kind:kind,p_card_id:id}).then(({data,error})=>{
      if(!active)return
      if(error){setError(error.message);return}
      setAssets((data?.attached||[]).filter(a=>a.kind==='file'&&a.bucket==='work-card-files'&&a.path?.startsWith(project.id+'/')&&filename.test(a.label)))
    }).catch(e=>{if(active)setError(e.message)})
    return()=>{active=false}
  },[project.id,project.organization_id,cardKey,refresh])
  if(project.id!==homepageProject||cardKey!==targetCard)return null
  if(error)return <p role="alert">{error}</p>
  const groups=new Map()
  for(const a of assets){const id=a.label.match(filename)[2];if(!groups.has(id))groups.set(id,[]);groups.get(id).push(a)}
  return <section aria-label="Homepage design previews"><HomepageFigmaBridge project={project} onSaved={onSaved}/>{Array.from(groups,([id,items])=><div key={id}><h2>Homepage design</h2>{Object.keys(labels).map(kind=>{
    const asset=items.find(a=>a.label.match(filename)[1]===kind)
    return asset&&<PreviewImage key={asset.id} asset={asset} kind={kind}/>
  })}</div>)}</section>
}
