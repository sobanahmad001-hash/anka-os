import {useEffect, useRef, useState} from 'react'
import {PROJECT_STAGE_PHASES} from '../data/projectStagePlan.js'
import {supabase} from '../lib/supabase.js'

export default function PipelineEvidenceEditor({workspace,rows,onRefresh}){
  const [selection,setSelection]=useState(null)
  const [choice,setChoice]=useState('')
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const sending=useRef(false)
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const cards=(rows||[]).filter(row=>row.key.startsWith('engagement_work_item:')&&Number.isSafeInteger(row.rowVersion))
  const current=cards.find(row=>row.key===selection?.key)
  const stale=Boolean(current&&current.rowVersion!==selection.rowVersion)
  const phase=choice==='remove'?null:choice
  function chooseCard(key){
    const card=cards.find(item=>item.key===key)
    setSelection(card?{key:card.key,rowVersion:card.rowVersion}:null)
    setChoice(card?.evidencePhase||'')
    setError('')
    setNotice('')
  }
  async function save(){
    if(sending.current||!current||!choice||stale||phase===(current.evidencePhase||null))return
    sending.current=true;setBusy(true);setError('');setNotice('')
    const workItemId=current.key.slice('engagement_work_item:'.length)
    try{
      const {data,error:rejected}=await supabase.functions.invoke('work-items',{body:{
        action:'set_pipeline_evidence_phase',organizationId:workspace.project.organization_id,
        projectId:workspace.project.id,engagementId:workspace.engagement.id,workItemId,
        expectedRowVersion:selection.rowVersion,phaseKey:phase,
      }})
      if(rejected)throw rejected
      const receipt=data?.data
      if(receipt?.id!==workItemId||receipt.phase_key!==phase||!Number.isSafeInteger(receipt.row_version))throw Error('The save could not be confirmed. Refresh the cards and check the current phase.')
      if(!mounted.current)return
      setNotice(phase?'Saved the stage evidence link.':'Removed the stage evidence link.')
      setSelection(null);setChoice('');onRefresh()
    }catch(cause){
      if(mounted.current)setError(cause.message||'The evidence link could not be saved. Refresh the cards before trying again.')
    }finally{
      sending.current=false
      if(mounted.current)setBusy(false)
    }
  }
  return <details className="workspace-card p-3"><summary>Assign card to stage</summary>
    <fieldset disabled={busy} className="mt-3 grid gap-2">
      <label>Work card <select value={selection?.key||''} onChange={e=>chooseCard(e.target.value)}>
        <option value="">Choose a card</option>{cards.map(card=><option key={card.key} value={card.key}>{card.title}</option>)}
      </select></label>
      {current&&<><label>Evidence stage <select value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">Choose a stage</option>
        {Object.entries({branding:'Branding & Design',website:'Website',marketing:'Marketing'}).map(([track,name])=><optgroup key={track} label={name}>
          {PROJECT_STAGE_PHASES.filter(stage=>stage.track===track).map(stage=><option key={stage.key} value={stage.key}>{stage.label}</option>)}
        </optgroup>)}
        {current.evidencePhase&&<option value="remove">Remove evidence link</option>}
      </select></label>
      {stale?<p role="status">This card changed. Select it again to use its latest version.</p>:<button type="button" className="workspace-button" disabled={!choice||phase===(current.evidencePhase||null)} onClick={save}>{busy?'Saving…':'Save evidence link'}</button>}</>}
    </fieldset>
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error} <button type="button" className="workspace-button" onClick={()=>{chooseCard('');onRefresh()}}>Refresh cards</button></p>}
  </details>
}
