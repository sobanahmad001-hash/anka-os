import {useEffect, useMemo, useRef, useState} from 'react'
import {useOrganization} from '../context/OrganizationContext.jsx'
import {designWorkshop} from '../data/designWorkshopRepository.js'
import {designCapabilities} from '../data/designWorkshopContext.js'
import {creativeBriefForContext, latestBriefVersion} from '../data/designCreativeBriefs.js'
import {officialDesignImageSources} from '../data/designAttachmentSources.js'
import {moodboardImageStudio} from '../data/moodboardImageScope.js'
import DesignCreativeBriefWorkspace from './DesignCreativeBriefWorkspace.jsx'
import DesignUnifiedMediaComposer from './DesignUnifiedMediaComposer.jsx'
import MoodboardImageReceipts from './MoodboardImageReceipts.jsx'

export default function MoodboardImageWorkspace({project, engagement, card, actorId, cards, chatSource}) {
  const {activeOrganizationId, activeMembership, requestSignal}=useOrganization()
  const [workspace,setWorkspace]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState('')
  const [dirty,setDirty]=useState(false),[generationBusy,setGenerationBusy]=useState(false),[output,setOutput]=useState(null)
  const [receiptsReady,setReceiptsReady]=useState(false)
  const alive=useRef(true),flight=useRef(false)
  const studio=useMemo(()=>designWorkshop.forOrganization(project.organization_id,{signal:requestSignal}),[project.organization_id,requestSignal])
  const workRecord=useMemo(()=>({kind:'engagement_work_item',id:card.work_item_id}),[card.work_item_id])
  const current=()=>alive.current&&!requestSignal?.aborted&&activeOrganizationId===project.organization_id
  async function refresh(){
    const result=await studio.load(engagement.id,{workRecord})
    if(!current())return
    if(result.engagement?.id!==engagement.id||result.engagement?.project_id!==project.id)throw Error('Project context changed. Reopen this card.')
    setWorkspace(result)
  }
  useEffect(()=>{alive.current=true;refresh().catch(e=>{if(current())setError(e.message)});return()=>{alive.current=false}},[studio,workRecord,engagement.id,project.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const canCreate=actorId===project.owner_id&&activeOrganizationId===project.organization_id&&designCapabilities(activeMembership).createDraft
  const brief=creativeBriefForContext(workspace?.creativeBriefs,project.organization_id,engagement.id,card.engagement_service_id,workRecord)
  const latest=latestBriefVersion(brief,workspace?.creativeBriefVersions)
  const scopedStudio=useMemo(()=>moodboardImageStudio(studio,{organizationId:project.organization_id,engagementId:engagement.id,briefId:brief?.id,versions:workspace?.creativeBriefVersions||[]}),[studio,project.organization_id,engagement.id,brief?.id,workspace?.creativeBriefVersions])
  async function save(action,input){
    if(flight.current||!current()||!canCreate)return false
    flight.current=true;setBusy(action);setError('')
    try{const result=await studio[action==='save-brief'?'saveCreativeBrief':'freezeCreativeBrief'](input);await refresh();return result}
    catch(e){if(current())setError(e.message);return false}
    finally{flight.current=false;if(current())setBusy('')}
  }
  if(!workspace)return <p role="status">{error||'Loading this Mood board’s brief and project references…'}</p>
  return <section aria-label="Mood board image generation">
    <h3>Generate image</h3>
    <p>This owner-authorized pilot permits one image on the saved brief. Usage is recorded immediately; final provider cost may remain unknown until billing is reconciled. Earlier cost records remain unchanged.</p>
    <p>Set the brief, confirm its exact version, then choose an image model and review the price. A team assignment is not needed to prepare this image.</p>
    {error&&<p role="alert">{error}</p>}
    <DesignCreativeBriefWorkspace chatSource={chatSource} workspace={workspace} activeServiceId={card.engagement_service_id} workRecord={workRecord}
      busy={busy} canSave={canCreate&&!generationBusy} onSave={input=>save('save-brief',input)} onFreeze={input=>save('freeze-brief',input)} onDirtyChange={setDirty} useBriefLabel="Confirm image brief"/>
    {canCreate&&!receiptsReady&&<p role="status">Generation is waiting for this card’s receipt storage to be verified.</p>}
    {canCreate&&receiptsReady&&!dirty&&brief?.frozen_version_id&&brief.frozen_version_id===latest?.id&&<DesignUnifiedMediaComposer
      key={brief.frozen_version_id} studio={scopedStudio} mode="image" outputKind="image" organizationId={project.organization_id} userId={actorId}
      context={{kind:'engagement',id:engagement.id,service_id:card.engagement_service_id}} brief={brief} signal={requestSignal}
      officialImages={officialDesignImageSources(workspace,project.organization_id,engagement.id)} onBusyChange={setGenerationBusy}
      onOutput={setOutput} onViewOutput={setOutput} canManagePricing={['system_owner','operations_admin'].includes(activeMembership?.role)}/ >}
    <MoodboardImageReceipts project={project} cardId={card.work_item_id} actorId={actorId} cards={cards} output={output} signal={requestSignal} onReadyChange={setReceiptsReady}/>
  </section>
}
