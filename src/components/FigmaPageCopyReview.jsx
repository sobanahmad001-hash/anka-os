import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {compareFigmaPageCopy} from '../data/figmaPageCopy.js'
import {figmaCopyChecksum} from '../data/figmaCopyLink.js'
import {pageWorkspacePath} from '../data/websitePageWorkspace.js'

export default function FigmaPageCopyReview({project,page,build}) {
  const [open,setOpen]=useState(false)
  const linked=build.source?.content
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Compare with approved page copy</summary>
    {open&&(linked?<CopyReview key={[project.organization_id,project.id,page.id,linked.version_id,linked.checksum].join(':')} project={project} page={page} build={build} linked={linked}/>:
      <p>No linked copy. This saved build has no approved content version recorded. <a href={pageWorkspacePath(project.id,page.id,'content')}>Open page content</a></p>)}
  </details>
}

function CopyReview({project,page,build,linked}) {
  const [result,setResult]=useState(null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  useEffect(()=>{
    let active=true
    setResult(null)
    async function compare() {
      const {data:state,error}=await supabase.rpc('website_page_content_state',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:linked.version_id})
      if(!active)return
      if(error||state?.selected_approval?.version_id!==linked.version_id)throw Error('The exact linked approved copy is unavailable. A newer version has not been substituted.')
      const {data,error:readError}=await supabase.rpc('work_content_version',{p_org:project.organization_id,p_project:project.id,p_id:linked.version_id})
      if(!active)return
      if(readError||data?.id!==linked.version_id||typeof data.body!=='string'||await figmaCopyChecksum(data.body)!==linked.checksum)throw Error('The linked copy checksum could not be verified. A newer version has not been substituted.')
      if(active)setResult({title:state.selected_approval.title,version:state.selected_approval.version,...compareFigmaPageCopy(data.body,build.frames)})
    }
    compare().catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[project.organization_id,project.id,page.id,linked.version_id,linked.checksum,build.frames,revision])
  const contentPath=pageWorkspacePath(project.id,page.id,'content')
  if(error)return <p role="alert">{error} <button type="button" onClick={()=>{setError('');setRevision(n=>n+1)}}>Retry</button></p>
  if(!result)return <p role="status">Loading the linked approved wording…</p>
  return <section className="space-y-3 p-2" aria-label="Figma wording comparison">
    <p>Linked approved copy: {result.title} · v{result.version} · {linked.version_id}</p>
    <p>Matches approved lines in reading order, including menu labels. Review differences in order, capitalization and mobile navigation separately.</p>
    {['desktop','mobile'].map(mode=><div key={mode}>
      <strong>{mode==='desktop'?'Desktop':'Mobile'}</strong> · {result.count-result[mode].missing.length} of {result.count} passages found
      {result[mode].missing.length>0&&<details><summary>Review missing or reordered wording</summary>
        <ul>{result[mode].missing.map((p,i)=><li key={i}>{p}</li>)}</ul>
      </details>}
      <details><summary>Read wording from this layout</summary><p>{result[mode].wording}</p></details>
    </div>)}
    <a href={contentPath+'&reviewVersion='+encodeURIComponent(linked.version_id)}>Open this content version</a>
  </section>
}
