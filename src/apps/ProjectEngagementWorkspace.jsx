import ChannelReview from '../components/ChannelReview.jsx'
import SphereJourney from '../components/SphereJourney.jsx'
import { legacyWorkEnabled, projectWorkTab } from '../config/sphereWork.js'
import ProjectOverview from '../components/ProjectOverview.jsx'
import {MarketingManagerAccess} from '../components/MarketingManagerProjects.jsx'
import {ProjectWorkMembers} from '../components/ProjectRoleWork.jsx'
import ProjectDrive from '../components/ProjectDrive.jsx'
import WorkCardAssets from '../components/WorkCardAssets.jsx'
import {useExecutionNavigation} from '../config/executionNavigation.js'
import SharedProjectWork from '../components/SharedProjectWork.jsx'
import MarketingServiceDelivery from '../components/MarketingServiceDelivery.jsx'
import ProjectMarketingWorkspace from '../components/ProjectMarketingWorkspace.jsx'
import ManualSeoWork from '../components/ManualSeoWork.jsx'
import OrganicSocialWork from '../components/OrganicSocialWork.jsx'
import WebsiteManagement from '../components/WebsiteManagement.jsx'
import WebsiteConnectors from '../components/WebsiteConnectors.jsx'
import {websiteView} from '../data/websiteWorkspaceNavigation.js'
import SuppliedBrandAssets from '../components/SuppliedBrandAssets.jsx'
import BrandingLibrary from '../components/BrandingLibrary.jsx'
import {groupFor} from '../data/brandAssetGroups.js'
import BrandDeliverableCards from '../components/BrandDeliverableCards.jsx'
import _AssistantFloat from '../components/AssistantFloat.jsx'
import {directChatRecoveryKey,readDirectChatRecovery} from '../data/directChatRecovery.js'
import {readDirectChatDraft} from '../data/directChatDraft.js'
import {attachmentConversationHint} from '../data/projectAttachmentReading.js'
import ProjectStagePlanPanel from '../components/ProjectStagePlanPanel.jsx'
import {useAuth} from '../context/AuthContext.jsx'
import _WorkBatchEntry from '../components/WorkBatchEntry.jsx'
import _ProjectOutputLibrary from '../components/ProjectOutputLibrary.jsx'
import ProjectDeliveryContextPanel from '../components/ProjectDeliveryContextPanel.jsx'
import ProjectOverviewSummary from '../components/ProjectOverviewSummary.jsx'
import {projectDeliveryIntent} from '../data/projectDeliveryContext.js'
import _ProjectBriefDialog from '../components/ProjectBriefDialog.jsx'
import DescriptionDisclosure from '../components/DescriptionDisclosure.jsx'
import _ProjectScopedPipelineView from '../components/ProjectScopedPipelineView.jsx'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useOrganization } from '../context/OrganizationContext.jsx'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { projectEngagementWorkspace } from '../data/projectEngagementWorkspace'
import RetainerPlanningPanel from '../components/RetainerPlanningPanel'
import ProjectPlanningPanel from '../components/ProjectPlanningPanel.jsx'
import ProjectDraftActivation from './ProjectDraftActivation.jsx'
import ProjectLifecyclePanel from './ProjectLifecyclePanel.jsx'
import ProjectManagerAssignment from './ProjectManagerAssignment.jsx'
import ProjectDiscussionPanel from './ProjectDiscussionPanel.jsx'
import ContextConversationPanel from '../components/ContextConversationPanel.jsx'
import ProjectSharedChat from '../components/ProjectSharedChat.jsx'
import ProjectCreativeLibrary from '../components/ProjectCreativeLibrary.jsx'
import './projectConversationLayout.css'
import ProjectDeliverySetup from '../components/ProjectDeliverySetup.jsx'
import { projectWorkCard } from '../data/projectWorkCard.js'
import _ProjectReviewEvidencePanel from './ProjectReviewEvidencePanel.jsx'
import { architectureReviewLink } from '../data/projectArchitectureEditor.js'
import { appendWorkshopNavigation, parseWorkshopNavigation } from '../data/workshopNavigation.js'

const TABS = [
  ['strategy','Strategy'], ['project-chat', 'Workshop'], ['discussion', 'Private AI history'], ['work', 'Plan & Work'], ['outputs', 'Assets'], ['overview', 'Settings'],
]
const SPECIALIST_TABS = [['branding-work','Branding & Design'], ['website-work','Website'], ['marketing-work','Marketing']]
const WORK_TABS = [['work', 'Project plan'], ...SPECIALIST_TABS, ['reviews','Reviews & delivery']]
const SERVICES_TABS = [['services', 'Scope & Services'], ['journey', 'Journey']]
const MORE_TABS = [['services', 'Services & Pipelines'], ['journey', 'Journey'], ['reviews', 'Reviews & Delivery'], ['activity', 'Activity']]
const primaryTab = id => WORK_TABS.some(([key]) => key === id) || id === 'retainer-planning'
  ? 'work' : ['services','journey','activity','resources'].includes(id) ? 'overview' : id
const label = (value) => value ? value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown'
const date = (value) => value ? new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString() : 'Not set'
const loadFailureKind = (cause) => cause?.membershipMismatch || [401, 403].includes(Number(cause?.status))
  ? 'denied'
  : Number(cause?.status) === 404
    ? 'missing'
    : 'error'

export default function ProjectEngagementWorkspace() {
  const { projectId } = useParams()
  const {user}=useAuth()
  const [productEntry,setProductEntry]=useState(null)
  const [foundationSelection,setFoundationSelection]=useState(null)
  const [stageSelection,setStageSelection]=useState(null),[exactOutput,setExactOutput]=useState(null)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const originalTab = projectWorkTab(searchParams.get('tab') ?? 'work')
  const branch = searchParams.get('designBranch')
  const brandingWorkspace = ['guidelines','website-guidelines','marketing-guidelines','marketing'].includes(branch)
  const legacyWebsite = originalTab === 'website-work' && websiteView(originalTab,searchParams)
  const requestedTab = legacyWebsite === 'connectors' ? 'overview'
    : legacyWebsite === 'chat' ? 'project-chat'
    : originalTab === 'project-chat' && searchParams.get('channel') === 'branding' && searchParams.get('guideView') !== 'chat' && brandingWorkspace ? 'branding-work'
    : originalTab
  const focus=Object.fromEntries(searchParams)
  const tab = [...TABS, ...MORE_TABS, ...WORK_TABS, ...SERVICES_TABS, ['retainer-planning'], ['resources'], ['dashboard']].some(([id]) => id === requestedTab) ? requestedTab : 'overview'
  useEffect(()=>{if(tab!=='discussion')setProductEntry(null)},[tab])
  const focusedRecord = parseWorkshopNavigation(searchParams).workRecord
  const allowLeavingCurrentView=()=>{if(navCurrent.current.owner!==navigationOwner)return false;if(navCurrent.current.busy)return false;return !navCurrent.current.dirty||Boolean(globalThis.confirm?.('Leave the current chat draft? Keep working to finish it first.'))}
  const selectTab = (id,resourceGroupId='') => {
    if(id===tab && id!=='marketing-work' && id!=='website-work' && (id!=='resources'||!resourceGroupId||resourceGroupId===searchParams.get('resourceGroupId')))return true
    if(navCurrent.current.owner===navigationOwner && navCurrent.current.busy)return false
    if(navCurrent.current.owner===navigationOwner && navCurrent.current.dirty && !globalThis.confirm?.('Leave the current chat draft? Keep working to finish it first.'))return false
    const next = new URLSearchParams(searchParams)
    next.set('tab', id)
    for(const key of ['channel','designBranch','guideView','brandView','websiteView','websiteSetup','pipelineCard'])next.delete(key)
    if(id==='website-work'){for(const key of ['websiteSetup','websiteInventory','pipelineCard','page','channel','cardKind','cardId'])next.delete(key);next.set('websiteView','structure');next.set('pipelineService','website')}
    if(id==='marketing-work' && ['results','campaigns'].includes(resourceGroupId))next.set('marketingView',resourceGroupId)
    if(id==='marketing-work' && resourceGroupId==='calendar'){
      next.set('pipelineService','marketing')
      next.set('marketingView','calendar')
      next.set('calendarChannel','all')
      next.set('workView','pipeline')
      for(const key of ['page','cardKind','cardId'])next.delete(key)
    }
    if(id==='branding-work')next.set('designBranch',resourceGroupId==='marketing'?'marketing':'guidelines')
    if(id==='resources'&&resourceGroupId)next.set('resourceGroupId',resourceGroupId)
    else if(id!=='resources')next.delete('resourceGroupId')
    setSearchParams(next, { replace: true })
    return true
  }
  const { activeOrganizationId, activeMembership, selectionRequired, loading: organizationLoading, scopeRevision, requestSignal, handleOrganizationAccessError } = useOrganization()
  const includeJourney = activeMembership?.organization?.slug === 'anka-sphere' && activeMembership?.role === 'system_owner'
  const managerSetup = activeMembership?.organization?.slug === 'anka-sphere' && activeMembership?.role !== 'system_owner'
  const [execution]=useExecutionNavigation(user?.id, activeMembership)
  const [briefOwner,setBriefOwner]=useState(null)
  const navigationOwner=[activeOrganizationId,projectId,scopeRevision].join(':')
  const briefKey=JSON.stringify([navigationOwner,user?.id,activeMembership?.id,activeMembership?.role,activeMembership?.status])
  const openBrief=()=>setBriefOwner(briefKey)
  const navCurrent=useRef({owner:navigationOwner,busy:false,dirty:false})
  if(navCurrent.current.owner!==navigationOwner)navCurrent.current={owner:navigationOwner,busy:false,dirty:false}
  const [navigationBusy,setNavigationBusy]=useState({owner:navigationOwner,value:false})
  const reportNavigationBusy=useCallback(value=>{if(navCurrent.current.owner===navigationOwner){navCurrent.current.busy=Boolean(value);setNavigationBusy({owner:navigationOwner,value:Boolean(value)})}},[navigationOwner])
  const reportDraftDirty=useCallback(value=>{if(navCurrent.current.owner===navigationOwner)navCurrent.current.dirty=Boolean(value)},[navigationOwner])
  const currentRequest = useRef(null)
  currentRequest.current = { organizationId: activeOrganizationId, revision: scopeRevision, recordId: projectId }
  const requestGeneration = useRef(0)
  const [loadedWorkspace, setWorkspace] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [failureKind, setFailureKind] = useState('')
  const [loadedAt, setLoadedAt] = useState(null)
  const [deliveryRequest,setDeliveryRequest]=useState(null)
  const recordProjectRequest=useCallback(request=>{const intent=projectDeliveryIntent(request.text);if(intent)setDeliveryRequest({intent,organizationId:request.organizationId,projectId:request.projectId,messageId:request.messageId})},[])
  const [projectChatMode, setProjectChatMode] = useState('private')
  const workspace=loadedWorkspace?.project.id===projectId && loadedWorkspace?.project.organization_id===activeOrganizationId ? loadedWorkspace : null
  const reportStageState=useCallback(value=>{reportNavigationBusy(value.busy);reportDraftDirty(value.dirty)},[reportNavigationBusy,reportDraftDirty])
  const activeProductEntry=productEntry?.owner===briefKey&&productEntry.engagementId===workspace?.engagement?.id?productEntry:null
  const continueProductStructure=output=>{
    if(!workspace?.engagement?.id||!user?.id||!output.conversation_id)return
    const key=directChatRecoveryKey(user.id,activeOrganizationId,'project_team',projectId)
    const draft=readDirectChatDraft(key),attachment=attachmentConversationHint(key)
    if(readDirectChatRecovery(key))return 'Resolve the pending private Chat request before continuing.'
    if((draft&&draft.conversation_id!==output.conversation_id)||(attachment&&attachment!==output.conversation_id))return 'Finish the draft in the other private conversation before continuing.'
    if(selectTab('discussion')===false)return
    setStageSelection(null);setFoundationSelection(null);setProjectChatMode('private')
    setProductEntry({owner:briefKey,engagementId:workspace.engagement.id,conversation:{id:output.conversation_id},selection:{selectionId:crypto.randomUUID(),actorId:user.id,organizationId:activeOrganizationId,projectId,engagementId:workspace.engagement.id,output}})
  }
  const continueFoundation=binding=>{
    if(!workspace?.engagement?.id||!user?.id||selectTab('discussion')===false)return
    setProductEntry(null);setStageSelection(null)
    setFoundationSelection({scopeRevision,selectionId:crypto.randomUUID(),actorId:user.id,organizationId:activeOrganizationId,projectId,engagementId:workspace.engagement.id,binding})
    setProjectChatMode('private')
  }
  const continueStage=value=>{if(selectTab('discussion')===false)return;setProductEntry(null);setFoundationSelection(null);setProjectChatMode('private');setStageSelection({...value,selectionId:crypto.randomUUID(),projectId,organizationId:activeOrganizationId,engagementId:workspace.engagement.id})}
  const openStageOutput=value=>{if(value.scope?.projectId!==projectId||value.scope?.organizationId!==activeOrganizationId||value.scope?.engagementId!==workspace?.engagement?.id)return;if(selectTab('outputs')!==false)setExactOutput(value)}
  const reportChatBusy=useCallback(value=>{if(projectChatMode==='private')reportNavigationBusy(value)},[projectChatMode,reportNavigationBusy])
  const reportChatDirty=useCallback(value=>{if(projectChatMode==='private')reportDraftDirty(value)},[projectChatMode,reportDraftDirty])

  const load = useCallback(async () => {
    if (organizationLoading || selectionRequired || !activeOrganizationId || requestSignal?.aborted) return
    const scope = currentRequest.current
    const generation = ++requestGeneration.current
    const isCurrent = () => generation === requestGeneration.current && !requestSignal?.aborted
      && scope.organizationId === currentRequest.current.organizationId
      && scope.revision === currentRequest.current.revision
      && scope.recordId === currentRequest.current.recordId
    setLoading(true)
    setError('')
    setFailureKind('')
    try {
      const result = await projectEngagementWorkspace.get(projectId, activeOrganizationId, { signal: requestSignal, includeJourney })
      if (isCurrent()) {
        setWorkspace(result)
        setLoadedAt(new Date())
      }
    } catch (cause) {
      if (isCurrent() && cause.name !== 'AbortError' && cause.cause?.name !== 'AbortError') {
        handleOrganizationAccessError(cause, { membershipMismatch: cause.membershipMismatch })
        setError(cause.message || 'Unable to load this workspace.')
        setFailureKind(loadFailureKind(cause))
      }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [activeOrganizationId, handleOrganizationAccessError, organizationLoading, requestSignal, scopeRevision, selectionRequired, projectId, includeJourney])

  useEffect(() => {
    // A read-generation refresh must not unmount service proposals for this project.
    // Organization/actor access transitions are also gated by OrganizationProvider.
    setWorkspace(current => current?.project.id === projectId
      && current?.project.organization_id === activeOrganizationId ? current : null)
    setError('')
    setFailureKind('')
    setLoadedAt(null)
    setLoading(true)
    load()
    return () => { requestGeneration.current += 1 }
  }, [load, activeOrganizationId, projectId])
  useEffect(() => {
    if (!workspace || !focusedRecord) return
    globalThis.document?.getElementById(`work-record-${focusedRecord.kind}-${focusedRecord.id}`)?.focus()
  }, [focusedRecord, tab, workspace])


  if (organizationLoading) return <StateMessage title="Loading organization">Confirming the active organization before loading this project.</StateMessage>

  if (selectionRequired || !activeOrganizationId) return <StateMessage title="Select an organization">Choose an active organization to open a project workspace.</StateMessage>

  if (loading && !workspace) return <StateMessage title="Loading project workspace">Loading canonical project and delivery records.</StateMessage>

  if (!workspace) {
    const title = failureKind === 'denied' ? 'Project access denied' : failureKind === 'missing' ? 'Project not found' : 'Project workspace unavailable'
    const message = failureKind === 'denied'
      ? 'This project is not available to your active organization membership.'
      : failureKind === 'missing'
        ? 'No canonical project was found in the active organization.'
        : error || 'The project workspace could not be loaded.'
    return <StateMessage title={title} error={failureKind !== 'missing'} action={() => navigate('/sphere/portfolio')}>{message}</StateMessage>
  }

  const { project, identity, summary } = workspace
  const architecture = tab === 'discussion' && !error && !loading ? architectureReviewLink(workspace) : null
  const showRetainerPlanning = identity.hasEngagement
    && (project.engagement_type === 'retainer' || workspace.engagement?.engagement_type === 'retainer')
  const tabs = [['dashboard','Overview'],['strategy','Strategy'],['work','Work'],['outputs','Assets'],['overview','Settings']]
  const Navigation = tab === 'discussion' ? 'div' : Fragment
  const selectedPrimaryTab = tab==='discussion'?'project-chat':primaryTab(tab)
  const subTabs = tab === 'services' || tab === 'journey' ? SERVICES_TABS : selectedPrimaryTab === 'work' ? [...WORK_TABS, ...(showRetainerPlanning ? [['retainer-planning', 'Recurring Planning']] : [])] : selectedPrimaryTab === 'services' ? SERVICES_TABS : []
  const isNavigationBusy=navigationBusy.owner===navigationOwner&&navigationBusy.value
  const onTabKeyDown = (event, index) => {
    if(isNavigationBusy)return
    const keys = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }
    if (!(event.key in keys)) return
    event.preventDefault()
    const nextIndex = (keys[event.key] + tabs.length) % tabs.length
    const nextTab = tabs[nextIndex][0]
    if(selectTab(nextTab)===false)return
    globalThis.requestAnimationFrame?.(() => globalThis.document?.getElementById(`project-tab-${nextTab}`)?.focus())
  }
  const settings = <>{tab==='overview'&&<details className="studio-project-settings mt-3 text-sm"><summary className="cursor-pointer text-[var(--anka-muted)]" aria-label="Project settings">Brief, resources and project status</summary><div className="mt-4 space-y-4"><DescriptionDisclosure key={project.id} text={project.description || 'No business brief recorded.'} label="Business brief" /><button type="button" className="workspace-button" disabled={isNavigationBusy} onClick={openBrief}>Open business brief</button>{execution && identity.hasEngagement && workspace.engagement?.id && <Link to={`/sphere/engagements?engagement=${encodeURIComponent(workspace.engagement.id)}&tab=pipeline&project=${encodeURIComponent(projectId)}`} onClick={event=>{if(!allowLeavingCurrentView())event.preventDefault()}} className="rounded-xl border border-[var(--anka-violet)] px-4 py-2 text-sm text-[var(--anka-violet)]">Open Pipeline</Link>}<button type="button" className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('resources')}>Pipeline resources</button><ProjectLifecyclePanel key={`${activeOrganizationId}:${project.id}:${scopeRevision}`} project={project} organizationId={activeOrganizationId} membership={activeMembership} scopeRevision={scopeRevision} requestSignal={requestSignal} onChanged={(result) => { setWorkspace(current => current ? { ...current, project: { ...current.project, archived_at: result.archived_at } } : current); load() }} onDeleted={() => navigate('/sphere/portfolio')} />

        </div></details>}</>
  const websiteSection=tab==='project-chat'?null:websiteView(tab,searchParams)
  const treeWorkspace = Boolean(websiteSection)|| (['work','strategy','project-chat','dashboard','outputs','overview','services','resources','marketing-work'].includes(tab)||(tab==='branding-work'&&(brandingWorkspace||['mood-board','logo-suite'].includes(focus.brandView)||groupFor(focus.brandView))))
  const hasTreeNavigation = treeWorkspace && (tab !== "work" || !["board","list","calendar"].includes(searchParams.get("workView")))
  const panel = <>
    {tab==='overview'&&<section className="workspace-card p-4 space-y-3" aria-label="Project setup">
      <h2 className="font-semibold">Project setup</h2>
      <nav aria-label="Project operations" className="s21-tabs">
        <button type="button" className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('services')}>Services & scope</button>
        {showRetainerPlanning&&<button className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('retainer-planning')}>Recurring planning</button>}
        <button className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('reviews')}>Reviews &amp; recovery</button>
      </nav>
      {execution&&<details className="s21-specialists">
        <summary>Advanced · Specialist tools and history</summary>
        <nav aria-label="Specialist tools" className="s21-tabs mt-3">
          {SPECIALIST_TABS.map(([id,name])=>
            <button className="workspace-button" key={id} disabled={isNavigationBusy} onClick={()=>selectTab(id)}>{name}</button>)}
          <button className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('journey')}>Recorded pipeline</button>
          <button className="workspace-button" disabled={isNavigationBusy} onClick={()=>selectTab('activity')}>History</button>
        </nav>
      </details>}
      <h3>Manager and team access</h3>
      {activeMembership?.organization?.slug==='anka-sphere'&&<p>The owner can manage and activate projects directly or assign a manager. Project roles control which work contributors can see.</p>}
      {activeMembership?.role==='system_owner'&&<MarketingManagerAccess project={project} key={navigationOwner} organizationId={activeOrganizationId}/>}
      {!managerSetup && !project.archived_at && <ProjectManagerAssignment project={project} organizationId={activeOrganizationId} membership={activeMembership} scopeRevision={scopeRevision} requestSignal={requestSignal} onAssigned={load} onAccessError={handleOrganizationAccessError} />}
      <ProjectWorkMembers key={navigationOwner+'-roles'} project={project.id}/>
      {settings}
    </section>}
          {tab==='strategy'&&<ChannelReview key={navigationOwner+searchParams.get('strategyChannel')} initial={searchParams.get('strategyChannel')} project={project.id}/>}
          {tab==='project-chat'&&<ProjectSharedChat unified guided={includeJourney} key={navigationOwner} workspace={workspace} actorId={user.id} signal={requestSignal} onBusy={reportNavigationBusy} onDirty={reportDraftDirty} onRefresh={load} channel="project" selection={{cardKind:searchParams.get('cardKind'),cardId:searchParams.get('cardId')}}/>}
          {tab==='branding-work'&&branch==='marketing'&&<ProjectCreativeLibrary recordsOnly workspace={workspace} actorId={user.id} signal={requestSignal}/>}
          {tab === 'overview' && <><details className="project-advanced"><summary>Project brief, scope & supporting context</summary><Overview workspace={workspace} onOpen={selectTab}/></details></>}
          {tab === 'services' && <ServicesAndScope workspace={workspace} organizationId={activeOrganizationId} membership={activeMembership} scopeRevision={scopeRevision} requestSignal={requestSignal} onChanged={load} onAccessError={handleOrganizationAccessError} onOpen={selectTab} onNavigationBusyChange={reportNavigationBusy} />}
          {includeJourney && ['dashboard','journey'].includes(tab) && <SphereJourney workspace={workspace} onOpen={selectTab}/>}
          {tab === 'journey' && <Journey execution={execution} workspace={workspace} navigate={navigate} />}
          {tab==='overview'&&<details className="workspace-card p-4" open={legacyWebsite==='connectors'||searchParams.get('settingsView')==='connectors'||undefined}><summary>Project connections</summary><WebsiteConnectors key={navigationOwner} workspace={workspace} organizationId={activeOrganizationId} actorId={user?.id} membership={activeMembership} signal={requestSignal} initiallyOpenWordPress={searchParams.get('websiteSetup')==='wordpress'||searchParams.get('connector')==='wordpress'} onLockChange={reportNavigationBusy}/></details>}
          {tab==='website-work'&&websiteSection==='inventory'&&<WebsiteManagement initialId={focus.page} key={navigationOwner+':'+(focus.page||'')} project={workspace.project} workspace={workspace}/>}
          {tab==='marketing-work' && <><ProjectMarketingWorkspace key={navigationOwner+'-marketing'} workspace={workspace} actorId={user.id} signal={requestSignal} scopeRevision={scopeRevision} onSetup={()=>selectTab('services')} onAccessError={handleOrganizationAccessError}/><details className="workspace-card mt-4 p-4" open={Boolean(focus.source)}><summary>Service delivery tools</summary><MarketingServiceDelivery focus={focus.source==='delivery'?focus:undefined} key={navigationOwner+'-delivery'} workspace={workspace}/><ManualSeoWork focus={focus.source==='seo'?focus:undefined} key={navigationOwner+'-seo'} workspace={workspace}/><OrganicSocialWork focus={focus.source==='social'?focus:undefined} key={navigationOwner+'-social'} workspace={workspace}/></details></>}
          {(execution||tab==='resources')&&['website-work','resources'].includes(tab)&&<_ProjectScopedPipelineView key={[navigationOwner,tab,searchParams.get('resourceGroupId')||''].join(':')} workspace={workspace} organizationId={activeOrganizationId} membership={activeMembership} signal={requestSignal} kind={tab==='website-work'?'website':undefined} resources={tab==='resources'} initialGroupId={tab==='resources'?searchParams.get('resourceGroupId')||'':''} onOpenResources={groupId=>selectTab('resources',groupId)} onNavigationBusyChange={reportNavigationBusy}/>}
          {execution && tab==='website-work' && <BrandingLibrary key={navigationOwner} workspace={workspace}/>}
          {execution && tab==='marketing-work' && <details className="workspace-card mt-4 p-4"><summary>Pipeline resources & existing library</summary><_ProjectScopedPipelineView key={navigationOwner+'-marketing-pipeline'} workspace={workspace} organizationId={activeOrganizationId} membership={activeMembership} signal={requestSignal} kind="marketing" onOpenResources={groupId=>selectTab('resources',groupId)} onNavigationBusyChange={reportNavigationBusy}/><BrandingLibrary key={navigationOwner} workspace={workspace}/></details>}
          {tab === 'branding-work' && !brandingWorkspace && <BrandDeliverableCards key={navigationOwner+':'+(focus.brandView||'all')} assetGroup={groupFor(focus.brandView)} logoOnly={focus.brandView==='logo-suite'} workspace={workspace} initialId={focus.deliverable} signal={requestSignal} moodBoardOnly={focus.brandView==='mood-board'} actorId={user?.id} onRefresh={load}/>}
          {tab==='dashboard'&&<><ProjectOverviewSummary workspace={workspace} onOpen={selectTab} busy={isNavigationBusy||Boolean(error)}/><ProjectOverview workspace={workspace} onNavigate={id=>{
            if(id!=='website-work')return selectTab(id)
            if(!allowLeavingCurrentView())return false
            const next=new URLSearchParams(searchParams)
            for(const key of ['websiteSetup','websiteInventory','pipelineCard','page','channel','cardKind','cardId'])next.delete(key)
            next.set('tab','website-work');next.set('pipelineService','website');next.set('websiteView','pages')
            setSearchParams(next);return true
          }}/>
          {tab === 'dashboard' && <details className="project-advanced"><summary>Recorded project statistics</summary><section aria-label="Workspace summary" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <Metric title="Open assignments" value={summary.openProjectTasks + summary.openEngagementWorkItems} note="Project assignments" />
          <Metric title="Active engagement services" value={workspace.activeServices.length} note={workspace.deliveryShape.label} />
          <Metric title="Journey" value={`${summary.completedJourneyStages}/${summary.totalJourneyStages}`} note="Completed stages" />
          <Metric title="Milestones" value={summary.openMilestones} note="Open checkpoints" />
          <Metric title="Review queue" value={summary.reviewQueue} note="Versions in review/revision" />
          <Metric title={includeJourney ? "Manual estimate" : "Progress"} value={summary.progress === null ? 'Not set' : `${summary.progress}%`} note={`Due ${date(project.due_date)}`} />
        </section></details>}
          </>}
          {legacyWorkEnabled && tab === 'work' && execution && <><details className="mt-5"><summary>All project work</summary><fieldset disabled={isNavigationBusy}><WorkViews onOpenPlan={()=>selectTab('services')} onChanged={load} onBusy={reportNavigationBusy} signal={requestSignal} workspace={workspace} navigate={navigate} searchParams={searchParams} setSearchParams={setSearchParams}/></fieldset></details></>}
          {tab === 'discussion' && <div className="studio-chat-layout">
            <div className="studio-conversation">
            <div className={projectChatMode === 'team' ? 'workspace-card p-4' : ''}>
              {projectChatMode === 'team' && <p className="text-xs font-semibold uppercase tracking-wide text-[var(--anka-violet)]">{project.name} · Chat</p>}
              {projectChatMode === 'team' && <><h2 className="mt-1 text-lg font-semibold">Talk with your project team</h2>
              <p className="mt-1 text-sm leading-5 text-[var(--anka-muted)]">Team discussion is shared with this project. AI conversations start private; sharing stays under your control.</p></>}
              {architecture && <section aria-label="Saved website architecture" className="workspace-card my-3 p-3">
                <p><strong>{architecture.title} v{architecture.number} saved</strong> · {architecture.approved ? 'Architecture approved' : 'Awaiting architecture approval'}</p>
                <button className="workspace-button mt-2" disabled={isNavigationBusy} onClick={() => { if (allowLeavingCurrentView()) navigate(architecture.path) }}>
                  {architecture.approved ? 'Open approved architecture' : 'Review architecture in Content Studio'}
                </button>
              </section>}
              <nav aria-label="Project chat views" className="studio-chat-switch"><button type="button" disabled={isNavigationBusy} onClick={()=>{if(allowLeavingCurrentView())setProjectChatMode(projectChatMode==='private'?'team':'private')}}>{projectChatMode==='private'?'Team discussion ↗':'← AI conversations'}</button></nav>
            </div>
            <section hidden={projectChatMode !== 'team'} aria-label="Shared project team discussion">
              <ProjectDiscussionPanel organizationId={activeOrganizationId} projectId={project.id} tasks={workspace.projectTasks} workstreams={workspace.workstreams} scopeRevision={scopeRevision} requestSignal={requestSignal} onAccessError={handleOrganizationAccessError} onApplied={load} />
            </section>
            <section className="project-ai-conversations" hidden={projectChatMode !== 'private'} aria-label="Project AI conversations">
              <ContextConversationPanel directSend contextKind="project_team" initialConversation={activeProductEntry?.conversation} productStructureSelection={activeProductEntry?.selection} onProductStructureSelectionConsumed={id=>setProductEntry(entry=>entry?.selection?.selectionId===id?{...entry,selection:null}:entry)} projectId={project.id} label={`${project.name} · Project AI`} projectJourney={workspace} foundationSelection={foundationSelection?.scopeRevision===scopeRevision&&foundationSelection?.actorId===user?.id&&foundationSelection?.projectId===projectId&&foundationSelection?.organizationId===activeOrganizationId&&foundationSelection?.engagementId===workspace.engagement?.id?foundationSelection:null} onFoundationSelectionConsumed={id=>setFoundationSelection(value=>value?.selectionId===id?null:value)} projectStageSelection={stageSelection?.projectId===projectId&&stageSelection?.organizationId===activeOrganizationId&&stageSelection?.engagementId===workspace.engagement.id?stageSelection:null} onProjectStageSelectionConsumed={id=>setStageSelection(value=>value?.selectionId===id?null:value)} onOpenStageOutput={openStageOutput} onOpenBrief={openBrief} onOpenProjectWork={()=>selectTab('work')} onOpenManualSetup={()=>selectTab('services')} onProjectRequest={recordProjectRequest} onProjectChanged={load} onNavigationBusyChange={reportChatBusy} onDraftDirtyChange={reportChatDirty} />
            </section>
            </div>
          </div>}
          {legacyWorkEnabled && tab === 'project-tasks' && <ProjectTasks workspace={workspace} rows={workspace.projectTasks} workshopLinks={workspace.workshopLinks} navigate={navigate} />}
          {legacyWorkEnabled && tab === 'engagement-work' && <EngagementWork workspace={workspace} rows={workspace.engagementWorkItems} hasEngagement={identity.hasEngagement} workshopLinks={workspace.workshopLinks} navigate={navigate} />}
          {legacyWorkEnabled && tab === 'planning' && <ProjectPlanningPanel workspace={workspace} organizationId={activeOrganizationId} membership={activeMembership} onRefresh={load} />}
          {tab === 'retainer-planning' && showRetainerPlanning && <RetainerPlanningPanel project={project} engagement={workspace.engagement} services={workspace.services} />}
          {tab === 'outputs' && <AssetLibrary key={navigationOwner} workspace={workspace} exactSelection={exactOutput} busy={isNavigationBusy} stale={Boolean(error)} selectTab={selectTab}/>}
          {tab === 'reviews' && <><section className="workspace-card p-4"><h2 className="font-semibold">Delivery & exact-version reviews</h2><p>Review recorded versions and release evidence. A prepared output or completed work item does not establish publication.</p><div className="mt-3 flex flex-wrap gap-2"><button className="workspace-button" onClick={()=>selectTab('outputs')}>Open outputs</button><button className="workspace-button" onClick={()=>selectTab('journey')}>Recorded pipeline</button></div></section><_ProjectReviewEvidencePanel key={workspace.project?.id} deliverables={workspace.deliverables} busy={isNavigationBusy} stale={Boolean(error)} /><details className="studio-delivery-tools"><summary>Work, Workshop results & recovery paths</summary><ProjectDeliveryContextPanel workspace={workspace} compact busy={isNavigationBusy} stale={Boolean(error)} onRefresh={load} onOpen={selectTab}/></details></>}
          {tab === 'activity' && <Activity rows={workspace.activity} />}
  </>
  return (
    <main className={`workspace-page project-workspace studio-project ${tab === 'discussion' ? 'studio-chat-page' : ''}`}>
      <div className={(!hasTreeNavigation && !execution && (tab === 'dashboard' || tab === 'website-work')) ? 'workspace-container review-layout' : 'workspace-container'}>
        <Navigation {...(tab === 'discussion' ? {className: 'project-workspace-navigation'} : {})}>
        <button type="button" onClick={() => {if(allowLeavingCurrentView())navigate('/sphere/portfolio')}} className="text-sm font-medium text-[var(--anka-muted)] hover:text-[var(--anka-ink)]">← Portfolio Workspace</button>
        <header className={hasTreeNavigation ? "mt-2 flex flex-wrap justify-end gap-2" : "studio-project-header mt-3 flex flex-wrap items-start justify-between gap-3"}>
          <div className={hasTreeNavigation ? "s21-project-heading min-w-0 flex-1 [overflow-wrap:anywhere]" : "min-w-0 flex-1 [overflow-wrap:anywhere]"}>
            <div className={`flex flex-wrap items-center gap-2 text-xs ${tab === 'discussion' ? 'sr-only' : ''}`}><Pill>{identity.workType}</Pill><Pill>{label(project.engagement_type)}</Pill>{identity.hasEngagement && <Pill>Engagement connected</Pill>}</div>
            <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-[var(--anka-ink)] sm:text-3xl">{project.name}</h1>
            <p className={`mt-2 text-sm text-[var(--anka-muted)] ${tab === 'discussion' ? 'sr-only' : ''}`}>{[identity.clientName, identity.brandName].filter(Boolean).join(' · ') || (identity.workType === 'Internal Work' ? 'Internal project; no client identity is required.' : 'No client or brand identity is attached.')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">{tab==='discussion'&&<_AssistantFloat inHeader disabled={isNavigationBusy}/>}<button type="button" onClick={load} disabled={loading||isNavigationBusy} className="workspace-button hover:bg-[var(--anka-surface-raised)] disabled:opacity-50">{loading ? 'Refreshing…' : 'Refresh'}</button><Status value={project.status} />{managerSetup
            ? project.status==='planning'&&!project.archived_at&&tab!=='overview'&&<button type="button" className="workspace-button" onClick={()=>selectTab('overview')} disabled={isNavigationBusy}>Manager setup</button>
            : <ProjectDraftActivation project={project} organizationId={activeOrganizationId} membership={activeMembership} scopeRevision={scopeRevision} requestSignal={requestSignal} onActivated={load} onAccessError={handleOrganizationAccessError} />}</div>
        </header>


        {briefOwner===briefKey&&<_ProjectBriefDialog key={briefKey} scope={{organizationId:activeOrganizationId,projectId,actorId:user?.id,signal:requestSignal}} membership={activeMembership} onClose={()=>setBriefOwner(null)} onRead={row=>setWorkspace(current=>current?.project?.id===row.id&&current.project.organization_id===row.organization_id?{...current,project:{...current.project,description:row.description}}:current)}/>}

        {error && <div role="alert" className="mt-5 rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] p-4 text-sm text-[var(--anka-warning)]"><p className="font-medium">Refresh failed; showing previously loaded data.</p><p className="mt-1 text-xs text-[var(--anka-warning)]">{error}{loadedAt ? ` · Loaded ${loadedAt.toLocaleTimeString()}` : ''}</p></div>}


        {!hasTreeNavigation&&<nav role="tablist" aria-label="Project workspace sections" className="project-primary-tabs mt-4 flex gap-1 border-b border-[var(--anka-line)]">
          {tabs.map(([id, title], index) => <button type="button" role="tab" disabled={isNavigationBusy} id={`project-tab-${id}`} aria-selected={selectedPrimaryTab === id} aria-controls="project-workspace-panel" tabIndex={selectedPrimaryTab === id ? 0 : -1} key={id} onClick={() => selectTab(id)} onKeyDown={(event) => onTabKeyDown(event, index)} className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-[var(--anka-focus)] ${selectedPrimaryTab === id ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)] hover:text-[var(--anka-ink)]'}`}>{title}</button>)}
        </nav>}

        {execution && !hasTreeNavigation && subTabs.length > 0 && <nav aria-label={`${selectedPrimaryTab === 'work' ? 'Work' : 'Services'} views`} className="mt-4 flex flex-wrap gap-2">{subTabs.map(([id, title]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => selectTab(id)} className={`rounded-lg border px-3 py-2 text-sm ${tab === id ? 'border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] text-[var(--anka-violet)]' : 'border-[var(--anka-line)] text-[var(--anka-muted)]'}`}>{title}</button>)}</nav>}

        </Navigation>
        <div id="project-workspace-panel" role="tabpanel" aria-label={hasTreeNavigation?"Project workspace":undefined} aria-labelledby={hasTreeNavigation?undefined:`project-tab-${selectedPrimaryTab}`} className="mt-6" tabIndex={0}>
          {treeWorkspace
            ? <SharedProjectWork onRefresh={load} key={navigationOwner} workspace={workspace} onOpenService={selectTab} searchParams={searchParams} setSearchParams={setSearchParams} allowLeaving={allowLeavingCurrentView} section={tab}>{tab==='work'?null:panel}</SharedProjectWork>
            : panel}
          {execution && tab==='work' && <details className="mt-5">
            <summary>Stage briefs and discussion</summary>
            <ProjectStagePlanPanel key={navigationOwner} scope={{organizationId:activeOrganizationId,projectId,engagementId:workspace.engagement?.id}} actorId={user?.id} signal={requestSignal} onStateChange={reportStageState} onAccessError={handleOrganizationAccessError} onOpenBrief={openBrief} onContinueProductStructure={continueProductStructure} onContinueFoundationPositioning={continueFoundation} onContinue={continueStage} onManualSetup={()=>selectTab('services')} onOpenOutput={openStageOutput}/>
          </details>}
        </div>
      </div>
    </main>
  )
}

function Overview({ workspace, onOpen }) {
  const { project, context } = workspace
  return <><section aria-label="Project next steps" className="workspace-card mb-5 p-4"><h2 className="font-semibold">Next steps</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">Review recorded scope, open assigned work, then review versions and delivery. Each action keeps its existing permissions and confirmations.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" className="workspace-button" onClick={()=>onOpen('services')}>Set up services & pipelines</button><button type="button" className="workspace-button" onClick={()=>onOpen('work')}>Open project work</button><button type="button" className="workspace-button" onClick={()=>onOpen('reviews')}>Review outputs ({workspace.summary.reviewQueue})</button></div></section><div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]"><div className="space-y-5"><Panel title="Resources & Connections" description="Existing project-bound reporting resources; current permission is checked before use."><Link to={`/sphere/workspace/projects/${encodeURIComponent(project.id)}?tab=resources`} className="text-sm text-[var(--anka-violet)]">Open Resources & Connections</Link></Panel><Panel title="Project brief" description="The canonical project brief and optional engagement objective remain separate records."><Link to={`/sphere/workspace/projects/${encodeURIComponent(project.id)}/document`} className="mb-4 inline-block text-sm text-[var(--anka-violet)]">Open Living Project Document & version history</Link><TextBlock value={context.brief} empty="No project brief recorded." />{context.objective && <div className="mt-4 border-t border-[var(--anka-line)] pt-4"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Engagement objective</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--anka-ink)]">{context.objective}</p></div>}</Panel><Panel title="Scope and exclusions"><TextBlock value={context.scope} empty="No scope statement recorded." /><div className="mt-4 border-t border-[var(--anka-line)] pt-4"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Explicit exclusions</p><TextBlock value={context.exclusions} empty="No exclusions recorded." /></div></Panel><Panel title="Existing assets" description="Supplied engagement context is shown as recorded; missing upstream artifacts are not inferred."><RecordList rows={workspace.existingAssets} empty={workspace.identity.hasEngagement ? 'No existing assets were supplied.' : 'No engagement extension; supplied engagement assets do not apply.'} render={(item) => <AssetRecord key={item.id} item={item} />} /></Panel><Panel title="Milestones"><RecordList rows={workspace.milestones} empty="No milestones recorded." render={(item) => <Record key={item.id} title={item.name} note={`Target ${date(item.target_date)} · ${item.owner.name}`} status={item.status} attention={item.overdue || item.status === 'at_risk'} />} /></Panel></div><div className="space-y-5"><Panel title="Client and brand context"><Record title={context.client?.company || context.client?.name || (workspace.identity.workType === 'Internal Work' ? 'Internal Work' : 'No canonical client')} note={context.client ? [context.client.industry, context.client.status].filter(Boolean).map(label).join(' · ') || 'Canonical client' : 'No client identity is attached to this project.'} /><Record title={context.brand?.name || 'No brand extension'} note={context.brand?.description || 'Brand context is available only through a valid engagement extension.'} /></Panel><Panel title="Ownership"><Record title={context.projectOwner.name} note={`Project owner · ${date(project.start_date)} to ${date(project.due_date)}`} /><Record title={context.engagementOwner?.name || 'No separate engagement lead'} note={workspace.identity.hasEngagement ? 'Operating engagement lead' : 'The canonical project remains the workspace root.'} /></Panel><Panel title="Active workstreams"><RecordList rows={workspace.workstreams} empty="No workstreams recorded." render={(item) => <Record key={item.id} title={item.name} note={`${label(item.department_id)} · ${item.owner.name}`} status={item.status} />} /></Panel><Panel title="Attention signals"><RecordList rows={workspace.attentionSignals} empty="No current attention signals." render={(item) => <p key={item} className="rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] px-3 py-2 text-sm text-[var(--anka-warning)]">{item}</p>} /></Panel></div></div></>
}

function ServicesAndScope({ workspace, organizationId, membership, scopeRevision, requestSignal, onChanged, onAccessError, onOpen, onNavigationBusyChange }) {
  const { context, deliveryShape, engagement, identity } = workspace
  return <div className="space-y-5">
    <details className="rounded-xl border border-[var(--anka-line)] p-4"><summary className="cursor-pointer text-sm font-medium">Project scope and delivery context</summary><div className="mt-4 grid gap-5 xl:grid-cols-2">
      <Panel title="Project scope" description="The canonical project statement remains the source for scope and exclusions.">
        <TextBlock value={context.scope} empty="No scope statement recorded." />
        <div className="mt-4 border-t border-[var(--anka-line)] pt-4">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--anka-muted)]">Explicit exclusions</p>
          <TextBlock value={context.exclusions} empty="No exclusions recorded." />
        </div>
      </Panel>
      <Panel title="Service context" description="Service selection and the project scope are separate records.">
        <Record title={deliveryShape.label} note={deliveryShape.note} />
        {identity.hasEngagement && <div className="mt-3"><Record title={engagement?.name || 'Operating engagement'} note={context.objective || 'No engagement objective recorded.'} status={engagement?.status} /></div>}
      </Panel>
    </div>
    </details>
    <ProjectDeliverySetup workspace={workspace} organizationId={organizationId} membership={membership} scopeRevision={scopeRevision} requestSignal={requestSignal} onChanged={onChanged} onAccessError={onAccessError} onOpen={onOpen} onNavigationBusyChange={onNavigationBusyChange} />
  </div>
}

function Journey({ workspace, navigate, execution }) {
  if (!workspace.identity.hasEngagement) return <Empty title="No engagement extension" note="This project has no service journey. No engagement data has been fabricated." />
  const pipelineName = workspace.pipelineVersion?.name || workspace.pipelineTemplate?.slug
  return <div className="space-y-5"><Panel title="Delivery and pipeline preview" description="Read-only presentation of the already-instantiated service journey; this does not change active services."><div className="grid gap-3 md:grid-cols-3"><Record title={workspace.deliveryShape.label} note={workspace.deliveryShape.note} /><Record title={pipelineName || 'Direct or unrecorded composition'} note={workspace.pipelineOrigin ? `Template version ${workspace.pipelineVersion?.version_number || 'unknown'} · ${workspace.pipelineOrigin.was_customized ? 'Customized before creation' : 'Original selection'}` : 'No immutable pipeline-template origin is recorded.'} /><Record title={`${workspace.activeServices.length} active service${workspace.activeServices.length === 1 ? '' : 's'}`} note={`${workspace.summary.completedJourneyStages} of ${workspace.summary.totalJourneyStages} stages completed`} /></div></Panel><div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]"><Panel title="Instantiated journey"><RecordList rows={workspace.journey} empty="No journey stages were instantiated." render={(stage, index) => <div key={stage.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] p-4"><div className="flex items-start gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--anka-violet-soft)] text-xs font-semibold text-[var(--anka-violet)]">{index + 1}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{stage.name}</p><Status value={stage.status} /></div><p className="mt-1 text-xs text-[var(--anka-muted)]">{label(stage.accountable_department_id)} · {label(stage.stage_kind)}</p>{stage.blockers.length > 0 && <p className="mt-2 text-xs text-[var(--anka-warning)]">Depends on: {stage.blockers.join(', ')}</p>}</div></div></div>} /></Panel><div className="space-y-5"><Panel title="Activated services"><RecordList rows={workspace.services} empty="No services activated." render={(item) => <Record key={item.id} title={item.service_catalog?.name || 'Service'} note={`${label(item.service_catalog?.department_id)} · ${item.owner.name}`} status={item.status} />} /></Panel><Panel title="Prerequisites"><RecordList rows={workspace.prerequisites} empty="No additional prerequisites recorded." render={(item) => <Record key={item.id} title={label(item.prerequisite_key)} note={`${label(item.satisfaction_method)} · ${item.description || 'No note'}`} status={item.status} />} /></Panel>{execution && workspace.workshopLinks.length > 0 && <Panel title="Department Workshops"><div className="flex flex-wrap gap-2">{workspace.workshopLinks.map((item) => <button type="button" key={item.department} onClick={() => navigate(item.path)} className="rounded-xl border border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] px-3 py-2 text-sm font-medium text-[var(--anka-violet)] hover:bg-[var(--anka-violet-soft)] focus-visible:ring-2 focus-visible:ring-[var(--anka-focus)]">Open {label(item.department)} Workshop</button>)}</div></Panel>}</div></div></div>
}

function recordWorkshopPath(link, item, kind, originTab, origin) {
  if (!link) return null
  const context = parseWorkshopNavigation(new URL(link.path, 'https://anka.invalid').searchParams)
  return appendWorkshopNavigation(new URL(link.path, 'https://anka.invalid').pathname, {
    ...context, origin: origin || context.origin, originTab, workRecord: { kind, id: item.id },
    workshopTab: kind === 'project_task' ? 'tasks' : 'engagement-work',
  })
}

function ProjectTasks({ rows, workshopLinks, navigate, originTab = 'project-tasks', origin, workspace }) {
  return <Panel title="Project Tasks" description="Canonical project-level planning and execution tasks. These are not Engagement Work Items."><RecordList rows={rows} empty="No Project Tasks recorded." render={(item) => <WorkRecord key={item.id} item={item} kind="project_task" context={item.workstreamName} workspace={workspace} workshopPath={recordWorkshopPath(workshopLinks.find(link => link.department === item.department_id), item, 'project_task', originTab, origin)} navigate={navigate} />} /></Panel>
}

function EngagementWork({ rows, hasEngagement, workshopLinks, navigate, originTab = 'engagement-work', origin, workspace }) {
  if (!hasEngagement) return <Empty title="No engagement extension" note="Engagement Work Items do not apply to this project. Project Tasks remain available separately." />
  return <Panel title="Engagement Work Items" description="Delivery work attached to the engagement extension. These are not Project Tasks."><RecordList rows={rows} empty="No Engagement Work Items recorded." render={(item) => <WorkRecord key={item.id} item={item} kind="engagement_work_item" context={label(item.department_id)} workspace={workspace} automation={Boolean(item.automation_flagged_at)} workshopPath={recordWorkshopPath(workshopLinks.find(link => link.department === item.department_id), item, 'engagement_work_item', originTab, origin)} navigate={navigate} />} /></Panel>
}

const WORK_VIEWS = ['pipeline', 'list', 'board', 'calendar']
const MONTH_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function WorkViews({ onOpenPlan, onChanged, onBusy, signal, workspace, navigate, searchParams, setSearchParams }) {
  const view = WORK_VIEWS.includes(searchParams.get('workView')) ? searchParams.get('workView') : 'pipeline'
  const suppliedMonth = searchParams.get('workMonth')
  const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(suppliedMonth || '')
    ? suppliedMonth : new Date().toISOString().slice(0, 7)
  const [year, monthNumber] = monthKey.split('-').map(Number)
  const allRecords = [
    ...workspace.projectTasks.map(item => ({ kind: 'project_task', item, context: item.workstreamName })),
    ...workspace.engagementWorkItems.map(item => ({ kind: 'engagement_work_item', item, context: label(item.department_id) })),
  ]
  const kindFilter = ['project_task', 'engagement_work_item'].includes(searchParams.get('workKind')) ? searchParams.get('workKind') : 'all'
  const requestedStatus = searchParams.get('workStatus') || 'all'
  const query = (searchParams.get('workQuery') || '').trim().toLowerCase()
  const availableStatuses = [...new Set(allRecords.map(({ item }) => item.status || 'unknown'))].sort()
  const statusFilter = availableStatuses.includes(requestedStatus) ? requestedStatus : 'all'
  const returnParams = new URLSearchParams({ tab: 'work' })
  for (const key of ['workView', 'workKind', 'workStatus', 'workQuery', 'workMonth']) {
    if (searchParams.has(key)) returnParams.set(key, searchParams.get(key))
  }
  const origin = `/sphere/workspace/projects/${encodeURIComponent(workspace.project.id)}?${returnParams}`
  const records = allRecords.filter(({ kind, item, context }) =>
    (kindFilter === 'all' || kind === kindFilter)
    && (statusFilter === 'all' || (item.status || 'unknown') === statusFilter)
    && (!query || [item.title, item.description, context, item.owner.name].some(value => String(value || '').toLowerCase().includes(query))))
  const setWorkParam = (key, value) => {
    const next = new URLSearchParams(searchParams)
    next.set(key, value)
    setSearchParams(next, { replace: true })
  }
  const card = ({ kind, item, context }) => <WorkRecord key={`${kind}-${item.id}`} item={item} kind={kind}
    context={context} automation={kind === 'engagement_work_item' && Boolean(item.automation_flagged_at)}
    workshopPath={recordWorkshopPath(workspace.workshopLinks.find(link => link.department === item.department_id), item, kind, 'work', origin)}
    navigate={navigate} workspace={workspace} showKind />
  const monthStart = new Date(Date.UTC(year, monthNumber - 1, 1))
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const calendarDays = Array.from({ length: Math.ceil((monthStart.getUTCDay() + monthEnd) / 7) * 7 }, (_, index) => {
    const day = index - monthStart.getUTCDay() + 1
    return day >= 1 && day <= monthEnd ? `${monthKey}-${String(day).padStart(2, '0')}` : null
  })
  const shiftMonth = offset => {
    const next = new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7)
    setWorkParam('workMonth', next)
  }
  const statuses = [...new Set(records.map(({ item }) => item.status || 'unknown'))].sort()
  return <div className="space-y-5"><_WorkBatchEntry onOpenPlan={onOpenPlan} onChanged={onChanged} onBusy={onBusy} key={workspace.project.id+workspace.engagement?.id} workspace={workspace} signal={signal}/>
    <div className="flex flex-wrap items-center justify-between gap-3 workspace-card p-4">
      <div><h2 className="font-semibold">Project work</h2><p className="mt-1 text-xs text-[var(--anka-muted)]">Showing {records.length} of {allRecords.length} records. Statuses keep their source meaning; calendar dates are task due dates.</p></div>
      <div role="group" aria-label="Work view" className="flex gap-1 rounded-xl border border-[var(--anka-line)] p-1">
        {WORK_VIEWS.map(option => <button type="button" key={option} aria-pressed={view === option} onClick={() => setWorkParam('workView', option)} className={`rounded-lg px-3 py-1.5 text-sm ${view === option ? 'bg-[var(--anka-violet-soft)] text-[var(--anka-violet)]' : 'text-[var(--anka-muted)] hover:text-[var(--anka-ink)]'}`}>{label(option)}</button>)}
      </div>
    </div>
    <div className="grid gap-3 workspace-card p-4 md:grid-cols-[minmax(0,1fr)_220px_220px]">
      <label className="text-xs font-medium text-[var(--anka-muted)]">Search work<input type="search" maxLength={120} value={searchParams.get('workQuery') || ''} onChange={event => setWorkParam('workQuery', event.target.value)} placeholder="Title, owner, or description" className="mt-1 w-full rounded-lg border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] px-3 py-2 text-sm text-[var(--anka-ink)]" /></label>
      <label className="text-xs font-medium text-[var(--anka-muted)]">Record type<select value={kindFilter} onChange={event => setWorkParam('workKind', event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] px-3 py-2 text-sm text-[var(--anka-ink)]"><option value="all">All work</option><option value="project_task">Project Tasks</option><option value="engagement_work_item">Engagement Work Items</option></select></label>
      <label className="text-xs font-medium text-[var(--anka-muted)]">Recorded status<select value={statusFilter} onChange={event => setWorkParam('workStatus', event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] px-3 py-2 text-sm text-[var(--anka-ink)]"><option value="all">All statuses</option>{availableStatuses.map(status => <option key={status} value={status}>{label(status)}</option>)}</select></label>
    </div>
    {view === 'pipeline' && <section aria-label="Recorded work pipeline" className="studio-work-pipeline"><p className="text-sm text-[var(--anka-muted)]">The same filtered work records, grouped by their recorded stage. Independent work remains available; status and dependency checks stay on each original work card.</p>{(workspace.journey||[]).filter(stage=>stage.organization_id===workspace.project.organization_id&&stage.engagement_id===workspace.engagement?.id).map(stage=>{const linked=records.filter(({item})=>item.linked_engagement_stage_instance_id===stage.id);return <section className="workspace-card p-4" key={stage.id}><h3 className="font-semibold">{stage.name}</h3><p className="text-sm text-[var(--anka-muted)]">{label(stage.status)} · {linked.length} matching work records</p><div className="grid gap-3 mt-3 lg:grid-cols-2">{linked.map(card)}</div></section>})}<section className="workspace-card p-4"><h3 className="font-semibold">Work without an accessible stage</h3><p className="text-sm text-[var(--anka-muted)]">These records retain their original scope and dependencies.</p><div className="grid gap-3 mt-3 lg:grid-cols-2">{records.filter(({item})=>!(workspace.journey||[]).some(stage=>stage.organization_id===workspace.project.organization_id&&stage.engagement_id===workspace.engagement?.id&&stage.id===item.linked_engagement_stage_instance_id)).map(card)}</div></section></section>}
    {view === 'list' && <><ProjectTasks workspace={workspace} rows={records.filter(({ kind }) => kind === 'project_task').map(({ item }) => item)} workshopLinks={workspace.workshopLinks} navigate={navigate} originTab="work" origin={origin} /><EngagementWork workspace={workspace} rows={records.filter(({ kind }) => kind === 'engagement_work_item').map(({ item }) => item)} hasEngagement={workspace.identity.hasEngagement} workshopLinks={workspace.workshopLinks} navigate={navigate} originTab="work" origin={origin} /></>}
    {view === 'board' && (records.length
      ? <div className="flex gap-4 overflow-x-auto pb-3">{statuses.map(status => <section key={status} className="w-72 shrink-0 workspace-card p-3"><h3 className="mb-3 text-sm font-semibold">{label(status)} <span className="text-[var(--anka-muted)]">({records.filter(({ item }) => (item.status || 'unknown') === status).length})</span></h3><div className="space-y-3">{records.filter(({ item }) => (item.status || 'unknown') === status).map(card)}</div></section>)}</div>
      : <Empty title="No project work" note="No Project Tasks or Engagement Work Items have been recorded." />)}
    {view === 'calendar' && <div className="space-y-4"><div className="flex items-center justify-between"><h3 className="font-semibold">{monthStart.toLocaleString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3><div className="flex gap-2"><button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-lg border border-[var(--anka-line)] px-3 py-1.5">←</button><button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-lg border border-[var(--anka-line)] px-3 py-1.5">→</button></div></div><div className="overflow-x-auto"><div className="grid min-w-[840px] grid-cols-7 gap-2">{MONTH_DAYS.map(day => <div key={day} className="px-2 text-xs font-semibold text-[var(--anka-muted)]">{day}</div>)}{calendarDays.map((day, index) => <div key={day || `blank-${index}`} aria-label={day || undefined} className="min-h-32 rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] p-2"><p className="mb-2 text-xs text-[var(--anka-muted)]">{day?.slice(-2) || ''}</p>{day && records.filter(({ item }) => item.due_date?.slice(0, 10) === day).map(({ kind, item }) => <div key={`${kind}-${item.id}`} className="mb-1 rounded-lg border border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] p-2 text-xs"><p className="font-medium">{item.title}</p><p className="text-[var(--anka-muted)]">{kind === 'project_task' ? 'Project Task' : 'Engagement Work Item'} · {label(item.status)}</p></div>)}</div>)}</div></div>{records.some(({ item }) => !item.due_date) && <Panel title="No due date" description="These records remain visible until a due date is set."><div className="grid gap-3 md:grid-cols-2">{records.filter(({ item }) => !item.due_date).map(card)}</div></Panel>}</div>}
  </div>
}

export function WorkRecord({ item, kind, context, automation = false, workshopPath, navigate, showKind = false, workspace }) {
  const details = workspace ? projectWorkCard(workspace, kind, item.id, workshopPath) : null
  return <article id={`work-record-${kind}-${item.id}`} tabIndex={-1} aria-label={`${kind === 'project_task' ? 'Project Task' : 'Engagement Work Item'}: ${item.title}`} className={`rounded-xl border p-4 focus:ring-2 focus:ring-[var(--anka-focus)] ${item.overdue || item.status === 'blocked' ? 'border-[var(--anka-warning)] bg-[var(--anka-warning-soft)]' : 'border-[var(--anka-line)] bg-[var(--anka-surface-raised)]'}`}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div>{showKind && <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--anka-violet)]">{kind === 'project_task' ? 'Project Task' : 'Engagement Work Item'}</p>}<h3 className="font-medium text-[var(--anka-ink)]">{item.title}</h3><p className="mt-1 text-xs text-[var(--anka-muted)]">{context}</p></div><Status value={item.status} /></div>
    <dl className="mt-3 grid gap-2 text-xs"><div><dt className="font-medium">Owner</dt><dd>{item.owner.name}</dd></div><div><dt className="font-medium">Due</dt><dd>{date(item.due_date)}</dd></div></dl>
    {item.description && <p className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">{item.description}</p>}
    {details && <section aria-label={`Dependencies for ${item.title}`} className="mt-3 border-t border-[var(--anka-line)] pt-3 text-xs"><h4 className="font-semibold">Dependencies</h4>{details.dependencies.length ? <ul className="mt-2 space-y-2">{details.dependencies.map(row=><li key={row.id} className="break-words">{row.title} · {label(row.status)} · Owner: {row.owner?.name || 'Unassigned'}</li>)}</ul> : !details.unavailable && <p className="mt-1 text-[var(--anka-muted)]">No dependencies recorded in this loaded project view.</p>}{details.unavailable>0 && <p className="mt-2 text-[var(--anka-warning)]">{details.unavailable} prerequisite record(s) unavailable in this project view.</p>}</section>}
    <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">{item.overdue && <Pill attention>Overdue</Pill>}{automation && <Pill attention>Automation flag</Pill>}<Pill>{label(item.priority)}</Pill></div>
    {details ? <div className="mt-3 space-y-2 border-t border-[var(--anka-line)] pt-3"><p className="text-xs text-[var(--anka-muted)]"><strong>Next action: </strong>{details.next.reason}</p><button type="button" onClick={() => navigate(details.next.path)} className="workspace-button w-full whitespace-normal text-left">{details.next.label}</button></div> : workshopPath && <button type="button" onClick={() => navigate(workshopPath)} className="workspace-button mt-3">Open in Workshop</button>}
  </article>
}

function AssetLibrary({workspace, exactSelection, busy, stale, selectTab}) {
  const [source,setSource]=useState(exactSelection?'versions':'all')
  const show=id=>source==='all'||source===id
  return <section className="space-y-4" aria-label="Project assets">
    <header className="s21-strip"><h2>Project assets</h2>
      <nav aria-label="Asset sources" className="s21-tabs">
        {[['all','All sources'],['work','Work library'],['brand','Supplied files'],['versions','Outputs & versions'],['drive','Drive']].map(([id,title])=>
          <button type="button" key={id} className="workspace-button" aria-pressed={source===id} onClick={()=>setSource(id)}>{title}</button>)}
      </nav>
    </header>
    <div hidden={!show('work')} className="workspace-card p-4"><WorkCardAssets project={workspace.project}/></div>
    <div hidden={!show('brand')}><SuppliedBrandAssets project={workspace.project}/></div>
    <div hidden={!show('versions')}><Outputs workspace={workspace} exactSelection={exactSelection} busy={busy} stale={stale}/></div>
    <div hidden={!show('drive')} className="workspace-card p-4"><ProjectDrive project={workspace.project}/></div>
    <div className="workspace-card p-4"><nav aria-label="Asset libraries" className="flex flex-wrap gap-2 mb-3">
            <button className="workspace-button" onClick={()=>selectTab('branding-work')}>Brand guidelines</button>
            <button className="workspace-button" onClick={()=>selectTab('branding-work','marketing')}>Marketing creatives</button>
          </nav><p>Open existing page and campaign assets with their work, versions, keywords and history.</p><div className="mt-3 flex flex-wrap gap-2">{(workspace.pipelineGroups||[]).some(group=>group.kind==='website')&&<button className="workspace-button" onClick={()=>selectTab('website-work')}>Website pages</button>}{(workspace.pipelineGroups||[]).some(group=>group.kind==='marketing')&&<button className="workspace-button" onClick={()=>selectTab('marketing-work')}>Marketing assets</button>}</div></div>
  </section>
}

function Outputs({ workspace, busy, stale, exactSelection }) {
  return <div className="space-y-5"><_ProjectOutputLibrary workspace={workspace} exactSelection={exactSelection} busy={busy} stale={stale}/><Panel title="Recorded source assets" description="Existing engagement assets are shown from their original records; listing them here does not approve or release them."><RecordList rows={workspace.existingAssets} empty={workspace.identity.hasEngagement ? 'No source assets were supplied for this engagement.' : 'No engagement extension; supplied assets do not apply.'} render={(item) => <AssetRecord key={item.id} item={item} />} /></Panel><Panel title="Delivery lifecycle" description="Generation, approval, client release, and completion are separate states."><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Record title="Generation" note="Version records show produced outputs." /><Record title="Approval" note="Review status shows internal or client decisions." /><Record title="Release" note="Client release is shown only from a recorded release timestamp." /><Record title="Completion" note="Deliverable status remains independent of release." /></div></Panel><_ProjectReviewEvidencePanel key={workspace.project?.id} deliverables={workspace.deliverables} busy={busy} stale={stale} /><div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]"><Panel title="Canonical deliverables"><RecordList rows={workspace.deliverables} empty="No deliverables recorded." render={(item) => <div key={item.id} className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">{item.title}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{item.workstreamName} · Due {date(item.due_date)}</p></div><Status value={item.status} /></div><dl className="mt-4 grid gap-2 text-xs sm:grid-cols-3"><LifecycleFact term="Generated" value={item.versions.length ? `${item.versions.length} version${item.versions.length === 1 ? '' : 's'}` : 'No version'} /><LifecycleFact term="Approval" value={item.latestVersion ? label(item.latestVersion.review_status) : 'Not started'} /><LifecycleFact term="Client release" value={item.latestVersion?.client_released_at ? new Date(item.latestVersion.client_released_at).toLocaleString() : 'Not released'} /></dl></div>} /></Panel><div className="space-y-5"><Panel title="Review queue"><RecordList rows={workspace.reviewQueue} empty="No deliverable versions are currently in review or revision." render={(item) => <Record key={item.id} title={`${item.deliverableTitle} · v${item.version_number}`} note={item.change_summary || 'No change summary'} status={item.review_status} />} /></Panel></div></div></div>
}

function Activity({ rows }) {
  return <Panel title="Project and engagement activity" description="Canonical project events and engagement audit events remain labelled by source."><RecordList rows={rows} empty="No activity recorded." render={(item) => <Record key={`${item.source}-${item.id}`} title={label(item.label)} note={`${item.source} · ${item.actor.name} · ${new Date(item.occurred_at).toLocaleString()}`} />} /></Panel>
}

function Panel({ title, description, children }) {
  return <section className="workspace-card p-5"><h2 className="font-semibold">{title}</h2>{description && <p className="mt-1 text-xs leading-5 text-[var(--anka-muted)]">{description}</p>}<div className="mt-4">{children}</div></section>
}

function RecordList({ rows, empty, render }) {
  return rows.length ? <div className="space-y-3">{rows.map(render)}</div> : <p className="text-sm text-[var(--anka-muted)]">{empty}</p>
}

function Record({ title, note, status, attention = false }) {
  return <div className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${attention ? 'border-[var(--anka-warning)] bg-[var(--anka-warning-soft)]' : 'border-[var(--anka-line)] bg-[var(--anka-surface-raised)]'}`}><div><p className="text-sm font-medium text-[var(--anka-ink)]">{title}</p><p className="mt-1 text-xs leading-5 text-[var(--anka-muted)]">{note}</p></div>{status && <Status value={status} />}</div>
}

function TextBlock({ value, empty }) {
  return <p className={`mt-2 whitespace-pre-wrap text-sm leading-6 ${value ? 'text-[var(--anka-ink)]' : 'text-[var(--anka-muted)]'}`}>{value || empty}</p>
}

function AssetRecord({ item }) {
  return <div className="rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface-raised)] p-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-medium text-[var(--anka-ink)]">{item.name}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{label(item.asset_kind)}{item.notes ? ` · ${item.notes}` : ''}</p></div>{item.source_url && <a href={item.source_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[var(--anka-violet)] hover:text-[var(--anka-ink)] focus-visible:ring-2 focus-visible:ring-[var(--anka-focus)]">Open source ↗</a>}</div></div>
}

function LifecycleFact({ term, value }) {
  return <div className="rounded-lg bg-[var(--anka-surface)] p-2"><dt className="text-[var(--anka-muted)]">{term}</dt><dd className="mt-1 text-[var(--anka-ink)]">{value}</dd></div>
}

function Metric({ title, value, note }) {
  return <div className="workspace-card p-4"><p className="text-xs text-[var(--anka-muted)]">{title}</p><p className="mt-2 text-xl font-semibold">{value}</p><p className="mt-1 text-[11px] text-[var(--anka-muted)]">{note}</p></div>
}

function Status({ value }) {
  return <span className="shrink-0 rounded-full border border-[var(--anka-line)] bg-[var(--anka-surface)] px-2 py-1 text-[11px] text-[var(--anka-ink)]">{label(value)}</span>
}

function Pill({ children, attention = false }) {
  return <span className={`rounded-full border px-2 py-1 text-[11px] ${attention ? 'border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] text-[var(--anka-warning)]' : 'border-[var(--anka-violet)] bg-[var(--anka-violet-soft)] text-[var(--anka-violet)]'}`}>{children}</span>
}

function Empty({ title, note }) {
  return <div className="rounded-2xl border border-dashed border-[var(--anka-line)] p-10 text-center"><p className="font-medium text-[var(--anka-ink)]">{title}</p><p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--anka-muted)]">{note}</p></div>
}

function StateMessage({ title, children, error = false, action }) {
  return <main className="flex min-h-full items-center justify-center bg-[var(--anka-canvas)] p-6 text-center text-[var(--anka-muted)]"><div className="max-w-lg"><h1 className={`text-lg font-semibold ${error ? 'text-[var(--anka-danger)]' : 'text-[var(--anka-ink)]'}`}>{title}</h1><p className="mt-2 text-sm leading-6">{children}</p>{action && <button type="button" onClick={action} className="mt-4 workspace-button text-[var(--anka-ink)] hover:bg-[var(--anka-surface-raised)] focus-visible:ring-2 focus-visible:ring-[var(--anka-focus)]">Return to Portfolio</button>}</div></main>
}
