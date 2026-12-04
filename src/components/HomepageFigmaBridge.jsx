import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {approvedBoardId} from '../data/approvedBoardHandoff.js'
import {pluginId} from '../data/automaticBoardReturn.js'
import {attachHomepageExports,homepageProject} from '../data/homepageFigmaExports.js'
import {readHomepageJob} from '../data/homepageFigmaSource.js'

export default function HomepageFigmaBridge({project,onSaved}){
  const mode=new URLSearchParams(window.location.search).get('homepageFigma')
  const [notice,setNotice]=useState(''),[job,setJob]=useState(null),[attempt,retry]=useState(0)
  useEffect(()=>{
    if(window.parent===window||!['render','save'].includes(mode))return
    let active=true,saving=false,finished=false,ownerJob,scopedProject,timer
    const storageKey='homepage-figma:'+project.organization_id+':'+project.id
    async function receive(e){
      if(mode!=='save'||e.source!==window.parent||e.data?.kind!=='homepage-frame-exports'||!ownerJob||saving||finished)return
      const ticket=JSON.parse(sessionStorage.getItem(storageKey)||'null')
      if(!ticket||ticket.proof!==e.data.proof||ticket.version!==ownerJob.versionId||ticket.actor!==scopedProject.owner_id||ticket.until<Date.now()){setNotice('Reopen the Homepage command to recover this export.');return}
      saving=true
      try{
        const result={...e.data.result}
        for(const key of ['above','desktop','mobile']){
          if(typeof result[key]!=='string'||result[key].length>20*1024*1024)throw Error('Image exceeds the export limit.')
          result[key]=Uint8Array.from(atob(result[key]),c=>c.charCodeAt(0))
        }
        await attachHomepageExports(supabase,scopedProject,ownerJob,result)
        if(!active)return
        finished=true;clearInterval(timer);sessionStorage.removeItem(storageKey)
        setNotice('Two editable frame links and three Figma previews saved.'+(result.substitutions?.length?' Font substitutions: '+result.substitutions.join(', '):''))
        onSaved()
      }catch(error){if(active){clearInterval(timer);setNotice(error.message)}}finally{saving=false}
    }
    async function load(){
      const {data,error}=await supabase.from('projects').select('id,owner_id,organization_id').eq('id',project.id).eq('organization_id',project.organization_id).single()
      if(error)throw error
      const auth=await supabase.auth.getUser()
      if(!data?.owner_id||data.owner_id!==auth.data?.user?.id)throw Error('Sign in as the Raahbaan project owner.')
      scopedProject=data
      ownerJob=await readHomepageJob(supabase,data)
      if(!active)return
      setJob(ownerJob)
      if(mode==='save'){
        window.addEventListener('message',receive)
        const ready=()=>window.parent.postMessage({kind:'anka-ready-for-homepage'},'*')
        ready();timer=setInterval(ready,2500)
      }
    }
    load().catch(e=>{if(active)setNotice(e.message)})
    return()=>{active=false;clearInterval(timer);window.removeEventListener('message',receive)}
  },[mode,project.organization_id,project.id,attempt,onSaved])
  if(window.parent===window||!['render','save'].includes(mode))return null
  function render(){
    const host=new URL(document.referrer||'https://www.figma.com').origin
    if(!['https://www.figma.com','https://figma.com','https://app.figma.com'].includes(host)){setNotice('Open the installed Homepage command in Figma.');return}
    const proof=crypto.randomUUID()
    sessionStorage.setItem('homepage-figma:'+project.organization_id+':'+project.id,JSON.stringify({proof,version:job.versionId,actor:job.ownerId,until:Date.now()+15*60000}))
    window.parent.postMessage({pluginId,pluginMessage:{kind:'render-homepage',project:homepageProject,board:approvedBoardId,proof,job:{versionId:job.versionId,proposal:job.proposal}}},host)
    setNotice('Rendering the saved Website proposal in Figma…')
  }
  return <section aria-label="Homepage Figma handoff"><h2>Homepage Figma handoff</h2>{job&&<p>{job.proposal.content.title} · Website design for review · {job.versionId}</p>}
    {mode==='render'&&job&&<button className="workspace-button" onClick={render}>Render desktop and mobile frames</button>}
    {notice&&<p role="status">{notice}</p>}
    {(!job||mode==='save')&&<button type="button" onClick={()=>{setJob(null);setNotice('');retry(n=>n+1)}}>Refresh handoff</button>}
  </section>
}
