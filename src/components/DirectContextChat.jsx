import _AssistantReplyMarkdown from './AssistantReplyMarkdown.jsx'
import {createProjectStagePlanRepository} from '../data/projectStagePlanRepository.js'
import {createProjectFoundationPositioningHandoff} from '../data/projectFoundationPositioningHandoff.js'
import {createProjectPositioningOutputRepository} from '../data/projectPositioningOutputRepository.js'
import {createRepositoryProjectStageChatContextAdapter,selectedProjectStageContext} from '../data/projectStageChatContext.js'
import { readOnlyChatRequest } from '../data/readOnlyChatRequest.js'
import WorkspaceDialog from './WorkspaceDialog.jsx'
import {projectDeliveryContext,projectDeliveryIntent} from '../data/projectDeliveryContext.js'
import {appendWebsiteLayoutRequest} from '../data/websiteChatLayoutContext.js'
import {attachmentChatTitle,attachmentConversationHint,rememberAttachmentConversation,clearAttachmentConversation} from '../data/projectAttachmentReading.js'
import ProjectAttachmentMessage from './ProjectAttachmentMessage.jsx'
import DesignVideoReferencePanel from './DesignVideoReferencePanel.jsx'
import DesignPrivateAttachmentPanel from './DesignPrivateAttachmentPanel.jsx'
import { createPortal } from 'react-dom'
import { modelFor } from '../data/teamWorkshop.js'
import { preferredApprovedModel, openAiModelLabel } from '../data/openaiModelPolicy.js'
import { contextChatSendBlocker, readContextChatSendReadiness } from '../data/contextChatSendReadiness.js'
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react'
const ProjectChatDesignActions = lazy(() => import('./ProjectChatDesignActions.jsx'))
const ProjectPositioningOutputActions = lazy(() => import('./ProjectPositioningOutputActions.jsx'))
const ProjectChatContentActions = lazy(() => import('./ProjectChatContentActions.jsx'))
const ProjectStagePlanPanel = lazy(() => import('./ProjectStagePlanPanel.jsx'))
const ProjectSetupPanel = lazy(() => import('./ProjectSetupPanel.jsx'))
const ProjectContentJourney = lazy(() => import('./ProjectContentJourney.jsx'))
const ProjectWebsiteExecution = lazy(() => import('./ProjectWebsiteExecution.jsx'))
const ProjectAssetConversation = lazy(() => import('./ProjectAssetConversation.jsx'))
import TextAiConsent, { useTextAiConsent } from './TextAiConsent.jsx'
import { textAiConsentKey } from '../data/textAiConsent.js'
import { departmentChat } from '../data/departmentChatRepository.js'
import { integrations } from '../data/integrationRepository.js'
import { contextChatRunner } from '../data/contextChatRunnerRepository.js'
import { clearDirectChatRecovery, directChatRecoveryKey, readDirectChatRecovery, writeDirectChatRecovery } from '../data/directChatRecovery.js'
import { clearDirectChatDraft, readDirectChatDraft, writeDirectChatDraft } from '../data/directChatDraft.js'
import { WorkshopChatHistoryContext } from '../context/WorkshopChatHistoryContext.jsx'
import './directContextChat.css'
import { supabase } from '../lib/supabase.js'
import { createProjectSpreadsheetImportRepository } from '../data/projectSpreadsheetImportRepository.js'
import { PROJECT_IMPORT_RELEASE_READY } from '../data/projectSpreadsheetMappingAssist.js'
import { createSpreadsheetMappingTransport } from '../data/projectSpreadsheetMappingTransport.js'
const PrivateDesignVideoTools = lazy(() => import('./PrivateDesignVideoTools.jsx'))
const ProjectAttachmentPanel = lazy(() => import('./ProjectAttachmentPanel.jsx'))
function VideoWorkbenchReady({ onReady }) { useEffect(onReady, [onReady]); return null }

function checkOriginalDispatch(record, conversation, human, actorId) {
  if (conversation.owner_id !== actorId || human.conversation_id !== record.conversation_id ||
      human.role !== 'user' || (record.message_id && human.id !== record.message_id)) {
    throw Error('The original AI request cannot be checked in this conversation.')
  }
}

function directSendBlocker(value, options) {
  if (value?.prospective_allowance_status && (!value.paid_execution_enabled || !value.spend_tracking_configured)) {
    return contextChatSendBlocker({...value,spend_readiness_status:undefined,prospective_allowance_status:undefined},options)
  }
  return contextChatSendBlocker(value,options)
}
const ProjectChatAllowance = lazy(() => import('./ProjectChatAllowance.jsx'))
export default function DirectContextChat({ systemOwner, contextKind, departmentId, projectId, label, organizationId, user, signal, onAccessError, initialConversation, onConversationListChange, onNavigationBusyChange, onDraftDirtyChange, designWorkspace, conversationLayout = false, onProjectRequest, onProjectChanged, projectJourney, onOpenProjectWork, onOpenBrief, onOpenManualSetup, projectStageSelection, onProjectStageSelectionConsumed, foundationSelection, onFoundationSelectionConsumed, productStructureSelection, onProductStructureSelectionConsumed, onOpenStageOutput }) {
  const workshopHistory = useContext(WorkshopChatHistoryContext)
  const hasExternalHistory = Boolean(workshopHistory?.render || workshopHistory?.externalHistory)
  const actorId = user.id
  const projectChat = contextKind === 'project_team' && Boolean(projectId)
  const [positioningRequest,setPositioningRequest]=useState(null),[positioningActivity,setPositioningActivity]=useState({busy:false,dirty:false})
  const reportPositioningActivity=useCallback(value=>setPositioningActivity(value),[])
  const consumePositioningRequest=useCallback(id=>setPositioningRequest(value=>value?.id===id?null:value),[])
  const projectToolsRef = useRef(null)
  const [setupBusy,setSetupBusy]=useState(false),setupLock=useRef(false)
  const [journeyActivity,setJourneyActivity]=useState({dirty:false,busy:false}),journeyLock=useRef(false)
  const [assetRelationsOpen,setAssetRelationsOpen]=useState(false),[assetRelationsLocked,setAssetRelationsLocked]=useState(false)
  const [websiteActivity,setWebsiteActivity]=useState({dirty:false,busy:false})
  const reportWebsiteActivity=useCallback(value=>{journeyLock.website=Boolean(value.dirty||value.busy);journeyLock.current=Boolean(journeyLock.content||journeyLock.asset||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setWebsiteActivity(value)},[])
  const reportJourneyActivity=useCallback(value=>{journeyLock.content=Boolean(value.dirty||value.busy);journeyLock.current=Boolean(journeyLock.content||journeyLock.asset||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setJourneyActivity(value)},[])
  const reportAssetRelationsLock=useCallback(value=>{journeyLock.asset=Boolean(value);journeyLock.current=Boolean(journeyLock.asset||journeyLock.content||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setAssetRelationsLocked(Boolean(value))},[])
  const [contentActionRequest,setContentActionRequest]=useState(null)
  const [designActionPrompt,setDesignActionPrompt]=useState(null)
  const [designActionRequest,setDesignActionRequest]=useState(null),[designActionActivity,setDesignActionActivity]=useState({busy:false,dirty:false})
  const continueDesign=useCallback(receipt=>setDesignActionRequest({id:crypto.randomUUID(),receipt}),[])
  const consumeDesignActionRequest=useCallback(id=>setDesignActionRequest(value=>value?.id===id?null:value),[])
  const reportDesignActionActivity=useCallback(value=>{journeyLock.designAction=Boolean(value.busy||value.dirty);journeyLock.current=Boolean(journeyLock.content||journeyLock.asset||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setDesignActionActivity(value)},[])
  const [contentActionActivity,setContentActionActivity]=useState({busy:false,dirty:false})
  const reportContentActionActivity=useCallback(value=>{journeyLock.contentAction=Boolean(value.busy||value.dirty);journeyLock.current=Boolean(journeyLock.content||journeyLock.asset||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setContentActionActivity(value)},[])
  const consumeContentActionRequest=useCallback(id=>setContentActionRequest(value=>value?.id===id?null:value),[])
  const [stageActivity,setStageActivity]=useState({busy:false,dirty:false})
  const journeyLocked=positioningActivity.busy||positioningActivity.dirty||designActionActivity.busy||designActionActivity.dirty||contentActionActivity.busy||contentActionActivity.dirty||stageActivity.busy||stageActivity.dirty||journeyActivity.dirty||journeyActivity.busy||assetRelationsLocked||websiteActivity.dirty||websiteActivity.busy
  const reportSetupBusy=useCallback(value=>{setupLock.current=Boolean(value);setSetupBusy(Boolean(value))},[])
  const reportStageActivity=useCallback(value=>{journeyLock.stage=Boolean(value.busy||value.dirty);journeyLock.current=Boolean(journeyLock.stage||journeyLock.content||journeyLock.asset||journeyLock.website||journeyLock.stage||journeyLock.contentAction||journeyLock.designAction);setStageActivity(value)},[])
  const [workDetailsOpen,setWorkDetailsOpen]=useState(false)
  const [websiteActionRequest,setWebsiteActionRequest]=useState(null),[websiteToolsOpen,setWebsiteToolsOpen]=useState(false)
  const reviewDesignBuild=useCallback(receipt=>{setWebsiteActionRequest({id:crypto.randomUUID(),receipt});setWebsiteToolsOpen(true);setWorkDetailsOpen(true)},[])
  const consumeWebsiteActionRequest=useCallback(id=>setWebsiteActionRequest(value=>value?.id===id?null:value),[])
  const deliveryContext=useMemo(()=>projectChat && projectJourney ? projectDeliveryContext(projectJourney) : null,[projectChat,projectJourney])
  const currentStage=deliveryContext?.stages.find(stage=>['in_progress','active'].includes(stage.status))
  const nextWork=deliveryContext?.records.find(row=>!row.closed)
  const [setupOpen,setSetupOpen]=useState(false),[setupRestored,setSetupRestored]=useState(null)
  const [importOpen, setImportOpen] = useState(false)
  const [attachmentRecoveryRequired,setAttachmentRecoveryRequired]=useState(false)
  const [importOpened,setImportOpened]=useState(false),[attachmentReading,setAttachmentReading]=useState(null),[attachmentAnswer,setAttachmentAnswer]=useState('')
  const registerAttachmentReading=useCallback(value=>setAttachmentReading(value),[])
  const returnFromAttachment=useCallback(()=>{setImportOpen(false);globalThis.requestAnimationFrame?.(()=>{const messages=rootRef.current?.querySelector('.direct-chat-messages');if(messages)messages.scrollTop=messages.scrollHeight;rootRef.current?.querySelector('textarea[aria-label="Attachment clarification"],textarea[aria-label="Message"]')?.focus()})},[])
  useEffect(()=>{if(importOpen||!attachmentReading)return;const frame=globalThis.requestAnimationFrame?.(()=>{const stream=rootRef.current?.querySelector?.('.direct-chat-messages');if(stream)stream.scrollTop=stream.scrollHeight;rootRef.current?.querySelector?.('textarea[aria-label="Attachment clarification"]')?.focus()});return()=>{if(frame)globalThis.cancelAnimationFrame?.(frame)}},[attachmentReading,importOpen])
  const [designAttachmentIds, setDesignAttachmentIds] = useState([])
  const [projectDocumentIds, setProjectDocumentIds] = useState([])
  const scope = useMemo(() => ({ context_kind: contextKind, ...(departmentId ? { department_id: departmentId } : {}), ...(projectId ? { project_id: projectId } : {}) }), [contextKind, departmentId, projectId])
  const requestScope = useMemo(() => ({ organizationId, signal }), [organizationId, signal])
  const recoveryKey = directChatRecoveryKey(actorId, organizationId, contextKind, projectId, departmentId)
  const initial = useRef({ conversation: initialConversation, recovery: readDirectChatRecovery(recoveryKey), draft: readDirectChatDraft(recoveryKey) }).current
  const initialAttachmentHint=useRef(attachmentConversationHint(recoveryKey)).current
  const restoredDraft = !initial.conversation || initial.conversation.id === initial.draft?.conversation_id ? initial.draft : null
  const [newId, setNewId] = useState(() => initial.recovery?.conversation_id || restoredDraft?.new_conversation_id || initialAttachmentHint || crypto.randomUUID())
  const [selected, setSelected] = useState(null)
  const [rows, setRows] = useState([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState(restoredDraft?.text || '')
  const [models, setModels] = useState([])
  const [modelChoice, setModelId] = useState('')
  const sphereChat = projectChat || (contextKind === 'department_private' && ['content','design','marketing'].includes(departmentId))
  const sphereOptions = sphereChat ? models.filter(m => m.provider === 'openai').map(m => ({ id:m.id, label:m.model_id })) : []
  const automatic = sphereOptions.some(m => m.label === 'gpt-6.3-astra') ? modelFor(sphereOptions, draft, Boolean(designAttachmentIds.length || attachmentReading)) : ''
  const modelId = modelChoice || automatic || preferredApprovedModel(models, ['department_private', 'project_team'].includes(contextKind) ? 'substantive' : 'routine')?.id || ''
  const [readiness, setReadiness] = useState(null)
  const [readinessState, setReadinessState] = useState('loading')
  const [readinessAttempt, setReadinessAttempt] = useState(0)
  const [canonical, setCanonical] = useState(false)
  const [pending, setPending] = useState(initial.recovery)
  const [observedRequest,setObservedRequest]=useState(null)
  const savedPrefix=recoveryKey+':saved-check:'
  const [savedChecks,setSavedChecks]=useState(()=>projectChat?Object.keys(sessionStorage)
    .filter(key=>key.startsWith(savedPrefix)).map(readDirectChatRecovery).filter(Boolean):[])
  const savedConversationHint=useRef(savedChecks.at(-1)?.conversation_id).current
  const [busy, setBusy] = useState(false)
  const [timedOutRecovery, setTimedOutRecovery] = useState(null)
  const recoveryWaitExpired = Boolean(pending && timedOutRecovery === JSON.stringify(pending))
  const [notice, setNotice] = useState(initial.recovery ? 'Checking the previous send. Your draft stays in this browser tab during recovery.' : '')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [historyOpen, setHistoryOpen] = useState(() => projectChat ? false : designWorkspace || conversationLayout ? false : globalThis.matchMedia?.('(min-width: 901px)').matches ?? true)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [outputId, setOutputId] = useState('')
  const [rename, setRename] = useState('')
  const [sharing, setSharing] = useState(null)
  const [recipients, setRecipients] = useState([])
  const [shareOpen, setShareOpen] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)
  const [videoOpened, setVideoOpened] = useState(false)
  const [videoBusy, setVideoBusy] = useState(false)
  const [videoDirty, setVideoDirty] = useState(false)
  const videoLock = useRef(false), videoPane = useRef(null), videoButton = useRef(null), activePrivateConversation = useRef(null), videoVisible = useRef(false)
  activePrivateConversation.current = selected
  videoVisible.current = videoOpen
  const compactConversation = Boolean(designWorkspace || conversationLayout || projectChat)
  const privateDesign = contextKind === 'department_private' && departmentId === 'design'
  const [hasOlder, setHasOlder] = useState(false)
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const rootRef = useRef(null)
  const transcriptRef = useRef(null)
  const followLatest = useRef(true)
  const latestMessageId = messages.at(-1)?.id
  useLayoutEffect(() => {
    followLatest.current = true
  }, [selected?.id])
  useLayoutEffect(() => {
    const stream = transcriptRef.current
    if (!projectChat || !stream || !latestMessageId) return
    function showLatest() {
      if (!followLatest.current || !stream.clientHeight) return
      const latest = stream.querySelectorAll('article.direct-chat-message')
      const article = latest[latest.length - 1]
      const body = article?.querySelector('.assistant-reply-markdown') || article?.querySelector('p') || article
      if (!body) return
      const range = stream.getBoundingClientRect()
      const text = body.getBoundingClientRect()
      if (text.bottom > range.bottom || text.top < range.top) {
        stream.scrollTop += Math.min(text.bottom - range.bottom + 4, text.top - range.top)
      }
    }
    showLatest()
    // Recovery, the composer and lazy review panels can resize after a reply arrives.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(showLatest) : null
    observer?.observe(stream)
    if (stream.firstElementChild) observer?.observe(stream.firstElementChild)
    return () => observer?.disconnect()
  }, [projectChat, latestMessageId, selected?.id])
  function pauseFollowing() { followLatest.current = false }
  function trackTranscriptScroll(event) {
    const stream = event.currentTarget
    if (stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 4) followLatest.current = true
  }
  const drawerRef = useRef(null), historyButtonRef = useRef(null), replyButtonRef = useRef(null)
  const [mobileDrawer, setMobileDrawer] = useState(() => globalThis.matchMedia?.('(max-width: 900px)').matches ?? false)
  const drawerOpen = mobileDrawer && Boolean(historyOpen || outputId)
  const alive = useRef(true)
  const lock = useRef(false)
  const revision = useRef(0)
  const briefSend = useRef(null)
  const pendingRef = useRef(initial.recovery)
  const [websiteSendContext,setWebsiteSendContext]=useState(null)
  useEffect(()=>{setWebsiteSendContext(null)},[recoveryKey,selected?.id,newId])
  const initialRestoreTarget=initial.recovery?.conversation_id || initial.conversation?.id || restoredDraft?.conversation_id || initialAttachmentHint || savedConversationHint
  const [stageRestorePending,setStageRestorePending]=useState(Boolean(initialRestoreTarget))
  const stageEvent=useRef({id:null,pending:null})
  const [selectedStage,setSelectedStage]=useState(null)
  const stageScope={organizationId,projectId,engagementId:projectJourney?.engagement?.id}
  const stageScopeRef=useRef('');stageScopeRef.current=[organizationId,projectId,projectJourney?.engagement?.id].join(':')
  const stageStorageKey=recoveryKey+':stage:'+ (selected?.id||newId)
  const [foundationReview,setFoundationReview]=useState(null),[foundationRange,setFoundationRange]=useState({start:0,end:0}),[foundationHandoff,setFoundationHandoff]=useState(null)
  const foundationScope={organization_id:organizationId,project_id:projectId,engagement_id:projectJourney?.engagement?.id,actor_id:actorId,conversation_id:selected?.id||newId}
  const foundationScopeRef=useRef('');foundationScopeRef.current=JSON.stringify(foundationScope)
  const foundationDraftRef=useRef(draft);foundationDraftRef.current=draft
  const foundationSeen=useRef(null)
  const foundationEvent=useRef(null)
  const foundationStorageKey=recoveryKey+':foundation-positioning:'+(selected?.id||newId)
  const [productReview,setProductReview]=useState(null),[productAttested,setProductAttested]=useState(false),[productHandoff,setProductHandoff]=useState(null)
  const productSeen=useRef(null),productStorageKey=recoveryKey+':positioning-product-structure:'+(selected?.id||newId)
  useEffect(()=>{setProductReview(null);setProductAttested(false);try{setProductHandoff(JSON.parse(sessionStorage.getItem(productStorageKey))||null)}catch{setError('Saved product-structure disclosure is unavailable. Your draft is kept.')}},[productStorageKey])
  async function chooseProductStructure(output){
    if(!current()||lock.current||pendingRef.current||setupLock.current||videoLock.current||positioningActivity.busy||positioningActivity.dirty)return
    await exclusive(async()=>{
      if(!projectChat||!owner||selected?.state!=='active'||selectedStage||foundationHandoff||productHandoff)throw Error('Use the original owned conversation without another staged context. Your draft is kept.')
      const target=foundationScopeRef.current,token=revision.current
      const reviewed=await createProjectPositioningOutputRepository(supabase).continuation(foundationScope,output,{signal})
      if(!current()||target!==foundationScopeRef.current||token!==revision.current)return
      setProductAttested(false);setProductReview(reviewed);setWorkDetailsOpen(false)
    })
  }
  async function addProductStructure(){
    if(!productReview||!productAttested||lock.current||pendingRef.current||!current())return
    await exclusive(async()=>{
      const target=foundationScopeRef.current,token=revision.current,existing=foundationDraftRef.current
      const staged=await createProjectPositioningOutputRepository(supabase).stageProductStructure(productReview,existing,foundationScope,{signal})
      if(!current()||target!==foundationScopeRef.current||token!==revision.current||pendingRef.current)return
      if(existing!==foundationDraftRef.current)throw Error('Your draft changed during disclosure. Review again; the latest draft is kept.')
      sessionStorage.setItem(productStorageKey,JSON.stringify(staged.handoff));writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:selected?.id||null,text:staged.text,attempt:attempt.current})
      setDraft(staged.text);setProductHandoff(staged.handoff);setProductReview(null);setNotice('Exact saved positioning wording added for product and service structure. Review normal Send; nothing was sent automatically.')
    })
  }
  useEffect(()=>{
    const value=productStructureSelection
    if(!value?.selectionId||productSeen.current===value.selectionId||stageRestorePending||busy||setupBusy||videoBusy)return
    productSeen.current=value.selectionId
    if(pendingRef.current||positioningActivity.busy||positioningActivity.dirty){setError('Check the original pending request before continuing. Your draft is kept.');onProductStructureSelectionConsumed?.(value.selectionId);return}
    if(value.actorId!==actorId||value.organizationId!==organizationId||value.projectId!==projectId||value.engagementId!==projectJourney?.engagement?.id||value.output?.conversation_id!==(selected?.id||newId)){setError('Continue in the exact original positioning conversation. Your draft is kept.');onProductStructureSelectionConsumed?.(value.selectionId);return}
    chooseProductStructure(value.output).finally(()=>onProductStructureSelectionConsumed?.(value.selectionId))
  // An external handoff never switches or sends into another conversation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[productStructureSelection?.selectionId,stageRestorePending,busy,setupBusy,videoBusy,selected?.id,newId,organizationId,projectId,actorId,projectJourney?.engagement?.id])
  useEffect(()=>{setFoundationReview(null);try{const saved=JSON.parse(sessionStorage.getItem(foundationStorageKey));setFoundationHandoff(saved||null)}catch{setFoundationHandoff(null);setError('Saved foundation reference is unavailable. Your draft is kept; review the checkpoint again.')}},[foundationStorageKey])
  async function chooseFoundationPositioning(binding){
    if(!current()||lock.current||pendingRef.current||setupLock.current||videoLock.current)return
    await exclusive(async()=>{
      if(!projectChat||!owner||selected?.state&&selected.state!=='active')throw Error('Use your own active private Project Chat for this handoff.')
      if(selectedStage)throw Error('Remove mapped stage context before reviewing an unconfigured foundation handoff. Your draft is kept.')
      if(foundationHandoff)throw Error('A reviewed foundation passage is already staged in this draft.')
      const target=foundationScopeRef.current,token=revision.current
      const reviewed=await createProjectFoundationPositioningHandoff(supabase).review(foundationScope,binding,{signal})
      if(!current()||foundationScopeRef.current!==target||revision.current!==token)return
      setFoundationRange({start:0,end:0});setFoundationReview(reviewed);setWorkDetailsOpen(false)
    })
  }
  async function addFoundationPassage(){
    if(!foundationReview||lock.current||pendingRef.current||!current())return
    await exclusive(async()=>{
      const target=foundationScopeRef.current,token=revision.current,existing=foundationDraftRef.current
      const staged=await createProjectFoundationPositioningHandoff(supabase).stage(foundationReview,foundationRange,existing,foundationScope,{pending:Boolean(pendingRef.current),signal})
      if(!current()||foundationScopeRef.current!==target||revision.current!==token||pendingRef.current)return
      if(foundationDraftRef.current!==existing)throw Error('Your draft changed during review. Select the passage again; the latest draft is kept.')
      sessionStorage.setItem(foundationStorageKey,JSON.stringify(staged.handoff))
      writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:selected?.id||null,text:staged.text,attempt:attempt.current})
      setDraft(staged.text);setFoundationHandoff(staged.handoff);setFoundationReview(null)
      setNotice('Selected checkpoint text added to your existing message. Review it, then use normal Send. No message or AI request was sent.')
    })
  }
  function removeFoundationPassage(){
    if(!foundationHandoff||busy||pendingRef.current)return
    const section=foundationHandoff.composer_section
    if(!draft.includes(section)){setError('The foundation passage was edited. Restore its exact text before removing this reference; your draft is kept.');return}
    const next=draft.replace(draft.includes('\n\n'+section)?'\n\n'+section:section,'')
    try{writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:selected?.id||null,text:next,attempt:attempt.current});sessionStorage.removeItem(foundationStorageKey)}catch{setError('Draft recovery storage is unavailable. Your draft is kept.');return}
    setFoundationHandoff(null);setDraft(next);setNotice('Staged foundation passage removed. Your other draft text is kept.')
  }
  useEffect(()=>{
    const value=foundationSelection
    if(!value?.selectionId||foundationSeen.current===value.selectionId)return
    if(foundationEvent.current?.id!==value.selectionId)foundationEvent.current={id:value.selectionId,target:stageRestorePending?initialRestoreTarget:(selected?.id||newId),revision:revision.current}
    if(stageRestorePending||busy||setupBusy||videoBusy)return
    foundationSeen.current=value.selectionId
    if(foundationEvent.current.target!==(selected?.id||newId)||foundationEvent.current.revision!==revision.current){setError('The conversation changed before the foundation handoff could open. Your draft is kept.');onFoundationSelectionConsumed?.(value.selectionId);return}
    if(pendingRef.current){setError('Check recovery for the original Chat request before continuing positioning. Your draft is kept.');onFoundationSelectionConsumed?.(value.selectionId);return}
    if(value.organizationId!==organizationId||value.projectId!==projectId||value.engagementId!==projectJourney?.engagement?.id||value.actorId!==actorId){setError('The foundation handoff belongs to another exact project scope. Your draft is kept.');onFoundationSelectionConsumed?.(value.selectionId);return}
    chooseFoundationPositioning(value.binding).finally(()=>onFoundationSelectionConsumed?.(value.selectionId))
  // The external entry is consumed only in its original restored conversation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[foundationSelection?.selectionId,stageRestorePending,busy,setupBusy,videoBusy,selected?.id,newId,organizationId,projectId,projectJourney?.engagement?.id,actorId])
  useEffect(()=>{if(!projectChat)return;try{const saved=JSON.parse(sessionStorage.getItem(stageStorageKey));if(saved){selectedProjectStageContext(saved.context,{organization_id:organizationId,project_id:projectId,engagement_id:projectJourney?.engagement?.id});setSelectedStage(saved)}else setSelectedStage(null)}catch{setSelectedStage(null);setError('Saved stage context is unavailable. Select the stage again before using it.')}},[stageStorageKey,projectChat,organizationId,projectId,projectJourney?.engagement?.id])
  async function chooseProjectStage(value){
   if(lock.current||pendingRef.current||setupLock.current||journeyLock.current||videoLock.current||!current())return
   const context=value.item?.context||value.stage?.context
   if(!context){setError('Map this stage and load an exact page, cycle or foundation before continuing in Chat.');return}
   await exclusive(async()=>{
    const token=revision.current,scopeToken=stageScopeRef.current,adapter=createRepositoryProjectStageChatContextAdapter(createProjectStagePlanRepository(supabase))
    const checked=await adapter.beforeSend({text:draft.trim()||'Inspect selected stage context.',selected:context,scope:stageScope,versionIds:[]},{signal})
    if(!current()||revision.current!==token||stageScopeRef.current!==scopeToken)return
    const next={context:checked.stage.context,inspection:checked.stage,stageTitle:value.stage.title,trackTitle:value.track.title,itemTitle:value.item?.title||'',availableOutputs:(value.item?.outputs||value.stage.outputs||[]).slice(0,20),versionIds:[]}
    sessionStorage.setItem(stageStorageKey,JSON.stringify(next));setSelectedStage(next);setWorkDetailsOpen(false);setNotice('Stage selected. Your existing message is unchanged.');globalThis.requestAnimationFrame?.(()=>rootRef.current?.querySelector('textarea[aria-label="Message"]')?.focus())
   })
  }
  useEffect(()=>{
    const id=projectStageSelection?.selectionId
    if(id && stageEvent.current.id!==id){
      stageEvent.current={id,pending:{value:projectStageSelection,scope:stageScopeRef.current,revision:revision.current,target:stageRestorePending?initialRestoreTarget:(selected?.id||newId)}}
    }
    const event=stageEvent.current.pending
    if(!event)return
    if(event.scope!==stageScopeRef.current || event.revision!==revision.current){stageEvent.current.pending=null;onProjectStageSelectionConsumed?.(event.value.selectionId);return}
    if(stageRestorePending || busy || pending || setupBusy || videoBusy || journeyActivity.busy)return
    stageEvent.current.pending=null
    if(event.target!==(selected?.id||newId)){onProjectStageSelectionConsumed?.(event.value.selectionId);setError('The conversation changed before the stage could be selected. Select the stage again.');return}
    chooseProjectStage(event.value).finally(()=>onProjectStageSelectionConsumed?.(event.value.selectionId))
  // A selection is consumed once in its original scope/conversation, after restoration.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[projectStageSelection?.selectionId,stageRestorePending,busy,pending,setupBusy,videoBusy,journeyActivity.busy,selected?.id,newId,organizationId,projectId,projectJourney?.engagement?.id])
  const websitePromptSeen=useRef('')
  const attempt = useRef(restoredDraft?.attempt && restoredDraft.attempt.client_request_id === initial.recovery?.client_request_id && restoredDraft.attempt.conversation_id === initial.recovery?.conversation_id ? restoredDraft.attempt : null)
  const drafts = useRef(new Map())
  const historyClose = useRef(null)
  const outputClose = useRef(null)
  const current = () => alive.current && !signal.aborted
  const owner = !selected || selected.owner_id === actorId
  const reportVideoBusy = useCallback(value => { videoLock.current = Boolean(value); setVideoBusy(Boolean(value)) }, [])
  const checkPrivateVideoContext = useCallback(async exactId => {
    if (!alive.current || signal.aborted || contextKind !== 'department_private' || departmentId !== 'design' || activePrivateConversation.current?.id !== exactId || lock.current || pendingRef.current) throw new Error('Private video context changed')
    const result = await departmentChat.getContextConversation({ conversation_id: exactId }, { organizationId, signal })
    const row = result.conversation
    if (!alive.current || signal.aborted || activePrivateConversation.current?.id !== exactId || lock.current || pendingRef.current || row?.id !== exactId || row.owner_id !== actorId || row.organization_id !== organizationId || row.context_kind !== 'department_private' || row.department_id !== 'design' || row.project_id || row.engagement_id || row.state !== 'active') throw new Error('Private video context is unavailable')
  }, [signal, contextKind, departmentId, organizationId, actorId])
  const focusVideoPane = useCallback(() => {
    if (!videoOpen) return
    videoPane.current?.querySelector?.('button')?.focus?.({ preventScroll: true })
    videoPane.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
  }, [videoOpen])

  const ownedConversationId = projectChat && selected?.state === 'active' && selected.owner_id === actorId ? selected.id : null
  const allowanceProjectId = projectChat && !selected ? projectId : undefined
  const model = models.find(row => row.id === modelId)
  const ready = readiness?.model_configuration_id === modelId && readiness?.paid_execution_enabled === true
    && !directSendBlocker(readiness,{attempted:false})
  const usageOnly = projectChat && readiness?.model_configuration_id===modelId
    && readiness.conversation_id===ownedConversationId && readiness.project_id===allowanceProjectId
    && readiness.project_chat_spend_policy==='usage_only'
  const usageNotice = 'Usage tracking only. Costs are calculated from provider tokens and verified rates, not final invoices. No cumulative Project Chat spending limit. Unresolved charges remain recorded.'
  const canCanonical = model?.provider === 'openai' && contextKind === 'project_team'
  useEffect(()=>{
    const suggestion=designActionPrompt||designWorkspace?.draftSuggestion
    if(!suggestion?.id){setWebsiteSendContext(null);return}
    if(websitePromptSeen.current===suggestion.id||busy||pending||signal?.aborted||(suggestion.conversationId||null)!==(selected?.id||null))return
    websitePromptSeen.current=suggestion.id;setWebsiteSendContext(suggestion.layoutContext||null)
    if(typeof suggestion.text!=='string'||suggestion.text.length>8000){setError('Website layout request is too long.');return}
    setDraft(previous=>{const text=previous?previous+'\n\n'+suggestion.text:suggestion.text;if(text.length>8000){setError('Keep your existing message or shorten it before adding a Website request.');return previous}try{writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:selected?.id||null,text,attempt:attempt.current})}catch{setError('Draft recovery is unavailable. Keep this page open.')}return text})
  },[designActionPrompt,designWorkspace?.draftSuggestion,busy,pending,signal,recoveryKey,newId,selected?.id])
  const attachmentScopeKey=[actorId,organizationId,projectId,selected?.id||newId].join(':')
  useEffect(() => { setSetupOpen(false);setSetupRestored(null);setProjectDocumentIds([]); setImportOpen(false);setImportOpened(false);setAttachmentReading(null);setAttachmentAnswer('');setAttachmentRecoveryRequired(Boolean(globalThis.sessionStorage?.getItem(`anka:import-mapping:${organizationId}:${projectId}:${selected?.id||newId}:${actorId}`))) }, [attachmentScopeKey])
  const ensureProjectDocumentConversation = async () => {
    if (!owner || contextKind !== 'project_team' || !current()) throw new Error('An owned Project Chat is required')
    if(!selected){
      if(pendingRef.current)throw Error('Recover the original Chat save before uploading a document')
      const token=revision.current,target=newId,text='I am adding a private document reference to this Project Chat. Uploading does not request an AI reply.',client_request_id=crypto.randomUUID()
      remember({conversation_id:target,client_request_id});attempt.current={text,isNew:true,conversation_id:target,client_request_id,project_document_ids:[]}
      writeDirectChatDraft(recoveryKey,{new_conversation_id:target,conversation_id:null,text:draft,attempt:attempt.current})
      const saved=await departmentChat.startContextConversation({...scope,conversation_id:target,client_request_id,message:text},requestScope)
      if(!current()||token!==revision.current||mappingState.current.organizationId!==organizationId||mappingState.current.projectId!==projectId||mappingState.current.actorId!==actorId||(mappingState.current.selected?.id||mappingState.current.newId)!==target||!validConversation(saved.conversation)||saved.conversation.id!==target||saved.conversation.owner_id!==actorId||saved.conversation.state!=='active')throw Error('Document Chat identity changed')
      apply({conversation:saved.conversation,messages:[saved.message]});clearPending();writeDirectChatDraft(recoveryKey,{new_conversation_id:target,conversation_id:target,text:draft,attempt:null});onConversationListChange?.();return saved.conversation
    }
    const latest = await read(selected.id)
    if (!current() || !validConversation(latest.conversation) || latest.conversation.id !== selected.id || latest.conversation.owner_id !== actorId || latest.conversation.state !== 'active') throw new Error('Project Chat access changed')
    return latest.conversation
  }
  const importScope=useMemo(()=>contextKind==='project_team'&&projectId?{organizationId,projectId,conversationId:selected?.id||newId,actorId}:null,[contextKind,organizationId,projectId,selected?.id,newId,actorId])
  const importRepository=useMemo(()=>PROJECT_IMPORT_RELEASE_READY&&importScope&&selected?.owner_id===actorId?createProjectSpreadsheetImportRepository(supabase,importScope):null,[importScope,selected?.owner_id,actorId])
  const consent = useTextAiConsent(textAiConsentKey({ userId: actorId, organizationId, contextKind, departmentId, projectId,
    conversationId: selected?.id || newId, connectionId: model?.connectionId, provider: model?.provider,
    canonical: canonical && canCanonical, recipients: sharing?.recipients.map(row => row.recipient_id) || [] }))

  const validConversation = useCallback(row => Boolean(row && row.context_kind === contextKind
    && (!row.organization_id || row.organization_id === organizationId)
    && (row.project_id || '') === (projectId || '') && (row.department_id || '') === (departmentId || '')
    && !row.engagement_id && (contextKind === 'project_team' || row.owner_id === actorId)), [contextKind, organizationId, projectId, departmentId, actorId])
  const read = useCallback(async (id, requestId) => {
    let result = await readOnlyChatRequest(readSignal => departmentChat.getContextConversation({ conversation_id: id }, { ...requestScope, signal: readSignal }), requestScope)
    if (!validConversation(result.conversation) || result.conversation.id !== id) throw new Error('Conversation context changed')
    // Recovery must find the exact request even if a shared conversation grew while away.
    let all = result.messages || []
    while (requestId && !all.some(row => row.client_request_id === requestId) && result.has_older && all.length) {
      const cursor = all[0].sequence
      result = await readOnlyChatRequest(readSignal => departmentChat.getContextConversation({ conversation_id: id, before_sequence: cursor }, { ...requestScope, signal: readSignal }), requestScope)
      if (!validConversation(result.conversation) || result.conversation.id !== id) throw new Error('Conversation context changed')
      if (!result.messages?.length || result.messages[0].sequence >= cursor) throw new Error('History recovery cursor did not advance')
      all = [...result.messages, ...all]
    }
    const sharing = contextKind === 'project_team' && result.conversation.owner_id === actorId
      ? await readOnlyChatRequest(readSignal => departmentChat.getProjectContextSharing({ conversation_id: id }, { ...requestScope, signal: readSignal }), requestScope) : null
    return { ...result, messages: all, sharing }
  }, [requestScope, validConversation, contextKind, actorId])
  const mappingState=useRef(null)
  const mappingActive=useRef(false)
  mappingState.current={modelId,ready,selected,organizationId,projectId,actorId,busy,pending,newId}
  const mappingTransport=useMemo(()=>PROJECT_IMPORT_RELEASE_READY&&importScope&&owner?createSpreadsheetMappingTransport({chat:departmentChat,runner:contextChatRunner,scope:importScope,storage:globalThis.sessionStorage,startConversation:!selected,
    consent:()=>consent.confirm(),checkCurrent:async({requiresExisting=false}={})=>{
      // Consent can rerender without changing authority; compare the exact live scope after the read.
      const snapshot=mappingState.current
      const inScope=value=>alive.current&&!signal.aborted&&value?.ready&&(!value.busy||mappingActive.current)&&!value.pending&&!pendingRef.current&&value.organizationId===importScope.organizationId&&value.projectId===importScope.projectId&&value.actorId===importScope.actorId&&(value.selected?value.selected.id===importScope.conversationId&&value.selected.owner_id===importScope.actorId&&(!value.selected.state||value.selected.state==='active'):value.newId===importScope.conversationId)
      if(!inScope(snapshot))throw Error('Owned idle Project Chat and approved model required')
      let latest
      try{latest=await read(importScope.conversationId)}catch(reason){if(snapshot.selected||requiresExisting||reason.status!==404)throw reason}
      if(latest&&(latest.conversation.owner_id!==importScope.actorId||latest.conversation.state!=='active'||latest.sharing?.recipients?.length))throw Error('Mapping samples require an unshared active private source conversation')
      if(!inScope(mappingState.current)||mappingState.current.modelId!==snapshot.modelId)throw Error('Mapping context changed during access check')
      return snapshot.modelId
    }}):null,[importScope,owner,selected,read,consent,signal])
  async function mappingAction(kind,disclosure){
    if(!mappingTransport||lock.current||pendingRef.current||!current())throw Error('Finish the current Chat operation before mapping')
    mappingActive.current=true;lock.current=true;setBusy(true)
    const token=revision.current,expectedModel=mappingState.current.modelId
    const active=()=>current()&&token===revision.current&&mappingState.current.organizationId===importScope.organizationId&&mappingState.current.projectId===importScope.projectId&&mappingState.current.actorId===importScope.actorId&&mappingState.current.modelId===expectedModel&&(mappingState.current.selected?mappingState.current.selected.id===importScope.conversationId&&mappingState.current.selected.owner_id===importScope.actorId:mappingState.current.newId===importScope.conversationId)
    try{rememberAttachmentConversation(recoveryKey,importScope.conversationId);if(!selected){writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:null,text:draft,attempt:null})}const answer=await mappingTransport[kind](disclosure);if(!active())throw Error('Attachment reading context changed');if(answer){const latest=await read(importScope.conversationId);if(!active()||latest.conversation.owner_id!==actorId||latest.conversation.state!=='active')throw Error('Attachment reading context changed');apply(latest);writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:latest.conversation.id,text:draft,attempt:null});onConversationListChange?.()}setAttachmentRecoveryRequired(false);clearAttachmentConversation(recoveryKey);return answer}catch(reason){if(current()){setError(reason.message);setAttachmentRecoveryRequired(Boolean(globalThis.sessionStorage?.getItem(`anka:import-mapping:${organizationId}:${projectId}:${importScope.conversationId}:${actorId}`)))}throw reason}finally{mappingActive.current=false;lock.current=false;if(current())setBusy(false)}
  }
  const apply = useCallback(result => {
    setSelected(result.conversation); setRename(attachmentChatTitle(result.conversation,result.messages||[]))
    setMessages(result.messages || []); setHasOlder(Boolean(result.has_older))
    setSharing(result.sharing || null)
    setRows(previous => [result.conversation, ...previous.filter(row => row.id !== result.conversation.id)])
  }, [])
  function remember(value) {
    writeDirectChatRecovery(recoveryKey, value)
    pendingRef.current = value; setPending(value)
  }
  function clearPending() {
    clearDirectChatDraft(recoveryKey); clearDirectChatRecovery(recoveryKey)
    pendingRef.current = null; setPending(null); attempt.current = null
  }
  function report(reason) {
    if (!current()) return
    onAccessError?.(reason)
    setError(reason.message || 'Chat request failed')
  }
  async function exclusive(action, recoveryRecord = null) {
    if (lock.current || videoLock.current || setupLock.current || journeyLock.current || !current()) return
    lock.current = true; setBusy(true); setError('')
    try { await action() } catch (reason) {
      if (reason.code === 'CHAT_READ_TIMEOUT' && recoveryRecord && current() && JSON.stringify(pendingRef.current) === JSON.stringify(recoveryRecord)) setTimedOutRecovery(JSON.stringify(recoveryRecord))
      report(reason)
    }
    finally { lock.current = false; if (current()) setBusy(false) }
  }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (!historyOpen || (projectChat && !mobileDrawer)) return
    const previous = projectChat ? historyButtonRef.current : document.activeElement
    if (projectChat) drawerRef.current?.querySelector?.('input, button')?.focus()
    else historyClose.current?.focus()
    return () => previous?.focus?.()
  }, [historyOpen, projectChat, mobileDrawer])
  useEffect(() => {
    if (!outputId) return
    const previous = document.activeElement
    outputClose.current?.focus()
    return () => previous?.focus?.()
  }, [outputId])
  useEffect(() => { onDraftDirtyChange?.(Boolean(draft.trim()) || videoDirty || journeyActivity.dirty || websiteActivity.dirty || stageActivity.dirty || contentActionActivity.dirty); return () => onDraftDirtyChange?.(false) }, [draft,videoDirty,journeyActivity.dirty,websiteActivity.dirty,stageActivity.dirty,contentActionActivity.dirty,onDraftDirtyChange])
  useEffect(() => {
    onNavigationBusyChange?.(busy || (Boolean(pending) && !recoveryWaitExpired) || videoBusy || attachmentRecoveryRequired || setupBusy || journeyLocked)
    return () => onNavigationBusyChange?.(false)
  }, [busy, pending, recoveryWaitExpired, videoBusy, attachmentRecoveryRequired, setupBusy, journeyLocked, onNavigationBusyChange])
  useEffect(() => {
    let active = true
    if (!hasExternalHistory) departmentChat.listContextConversations(scope, requestScope).then(result => {
      if (!active || signal.aborted) return
      setRows(result.slice(0, 50).filter(validConversation)); setOffset(Math.min(result.length, 50)); setHasMore(result.length > 50)
    }).catch(reason => { if (active && !signal.aborted) setError(reason.message) })
      .finally(() => { if (active && !signal.aborted) setHistoryLoading(false) })
    else setHistoryLoading(false)
    integrations.listModelAllowlist(organizationId, { signal }).then(result => {
      if (!active || signal.aborted) return
      const options = (result.connections || []).filter(connection => connection.organization_level && connection.status === 'verified')
        .flatMap(connection => (connection.context_model_configurations || []).map(item => ({ id: item.id, model_id: item.model_id, label: openAiModelLabel(item.model_id),
          provider: connection.provider, connectionId: connection.id, connectionName: connection.display_name || connection.provider })))
      setModels(options); setModelId(previous => options.some(row => row.id === previous) ? previous : '')
    }).catch(reason => { if (active && !signal.aborted) setError(reason.message) })
    return () => { active = false }
  }, [scope, requestScope, organizationId, signal, validConversation, hasExternalHistory, contextKind])
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const stop = () => { active = false; controller.abort() }
    signal.addEventListener('abort', stop, { once: true })
    setReadiness(null); setReadinessState('loading')
    const timer = setTimeout(() => {
      if (!active || signal.aborted) return
      active = false; controller.abort()
      setReadiness(null); setReadinessState('failed')
    }, 15_000)
    if (signal.aborted) stop()
    else Promise.resolve().then(() => departmentChat.getContextChatReadiness(
      { model_configuration_id: modelId, ...(ownedConversationId ? {conversation_id:ownedConversationId} : allowanceProjectId ? {project_id:allowanceProjectId} : {}) }, { ...requestScope, signal: controller.signal },
    )).then(result => {
      if (!active || signal.aborted) return
      clearTimeout(timer)
      if (!result || typeof result.paid_execution_enabled !== 'boolean' || typeof result.spend_tracking_configured !== 'boolean' || typeof result.model_status !== 'string') {
        setReadinessState('failed'); return
      }
      setReadiness({ ...result, model_configuration_id: modelId, conversation_id: ownedConversationId, project_id: allowanceProjectId }); setReadinessState('resolved')
    }).catch(() => {
      if (!active || signal.aborted) return
      clearTimeout(timer); setReadiness(null); setReadinessState('failed')
    })
    return () => { clearTimeout(timer); signal.removeEventListener('abort', stop); stop() }
  }, [modelId, ownedConversationId, allowanceProjectId, requestScope, signal, readinessAttempt])
  const retryReadiness = () => {
    if (!current() || readinessState === 'loading') return
    setReadiness(null); setReadinessState('loading'); setReadinessAttempt(value => value + 1)
  }
  useEffect(() => {
    let active = true
    const target = initial.recovery?.conversation_id || initial.conversation?.id || restoredDraft?.conversation_id || initialAttachmentHint || savedConversationHint
    if (!target) return
    lock.current = true; setBusy(true)
    ;(async () => {
      const result = await read(target, initial.recovery?.client_request_id)
      if (!active || signal.aborted) return
      apply(result)
      const human = result.messages.find(row => row.client_request_id === initial.recovery?.client_request_id && row.author_id === actorId)
      if (!initial.recovery || !human) return
      if (initial.recovery.dispatch_request_id) {
        checkOriginalDispatch(initial.recovery, result.conversation, human, actorId)
        const recovered = await readOnlyChatRequest(readSignal => contextChatRunner.recover(human.id, { ...requestScope, signal: readSignal }), requestScope)
        if (!active || signal.aborted) return
        if (recovered.status !== 'completed') throw new Error('Reply outcome is uncertain. Check recovery again; no new AI request was sent.')
        await designWorkspace?.applyBriefReceipt?.(null, recovered.design_brief)
        if(recovered.design_brief?.status === 'pending') throw new Error('Brief update is pending. Check recovery; no second reply will be requested.')
        const latest = await read(target)
        if (!active || signal.aborted) return
        apply(latest)
      }
      const attachmentDraft=attempt.current?.isNew&&Array.isArray(attempt.current.project_document_ids)&&attempt.current.text==='I am adding a private document reference to this Project Chat. Uploading does not request an AI reply.'?restoredDraft?.text||'':null
      clearDirectChatRecovery(recoveryKey); pendingRef.current = null; setPending(null); attempt.current = null; setDraft(attachmentDraft??''); clearDirectChatDraft(recoveryKey);if(attachmentDraft!==null)writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:target,text:attachmentDraft,attempt:null})
      setNotice('Previous send recovered from saved messages. No new AI request was sent.')
    })().catch(reason => {
      if (active && !signal.aborted) { if (reason.code === 'CHAT_READ_TIMEOUT' && initial.recovery && JSON.stringify(pendingRef.current) === JSON.stringify(initial.recovery)) setTimedOutRecovery(JSON.stringify(initial.recovery)); if (showRecoveryOutcome(reason)) return; onAccessError?.(reason); setError(reason.message); setNotice('Check recovery before sending again. Your scoped draft remains available in this browser tab for one hour.') }
    }).finally(() => { if (active && !signal.aborted) { lock.current = false; setBusy(false); setStageRestorePending(false) } })
    return () => { active = false }
  }, [initial, read, apply, actorId, requestScope, signal, recoveryKey, onAccessError, restoredDraft?.conversation_id])

  useEffect(() => {
    const root = rootRef.current
    if (!globalThis.innerHeight || !root?.getBoundingClientRect) return
    const fit = () => { if (videoVisible.current) return; root.style.setProperty('--direct-chat-height', `${Math.max(360, Math.min(760, innerHeight - root.getBoundingClientRect().top - 16))}px`) }
    fit(); globalThis.addEventListener('resize', fit)
    const observer = globalThis.ResizeObserver ? new ResizeObserver(fit) : null
    observer?.observe(root.parentElement)
    return () => { globalThis.removeEventListener('resize', fit); observer?.disconnect() }
  }, [])
  useEffect(() => {
    const media = globalThis.matchMedia?.('(max-width: 900px)')
    if (!media) return
    const update = () => { setMobileDrawer(media.matches); if (projectChat) setHistoryOpen(!media.matches) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [projectChat])
  useEffect(() => {
    if (!drawerOpen) return
    const trigger = outputId ? replyButtonRef.current : historyButtonRef.current
    drawerRef.current?.querySelector('button')?.focus()
    return () => { if (trigger?.isConnected) trigger.focus() }
  }, [drawerOpen, outputId])
  function drawerKeyDown(event) {
    if (!mobileDrawer) return
    if (event.key === 'Escape') { event.preventDefault(); setHistoryOpen(false); setOutputId(''); return }
    if (event.key !== 'Tab') return
    const nodes = [...drawerRef.current.querySelectorAll('button:not(:disabled), input, select, textarea, [tabindex="0"]')]
    const first = nodes[0], last = nodes.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  async function openConversation(row) {
    if (lock.current || videoLock.current || setupLock.current || journeyLock.current || pendingRef.current||attachmentRecoveryRequired) return
    if (videoDirty) { setError('Clear the unsent video prompt before opening another chat.'); return }
    await exclusive(async () => {
      const token = ++revision.current
      drafts.current.set(selected?.id || newId, draft)
      setVideoOpen(false); setVideoOpened(false)
      setMessages([]); setSelected(null); setDraft('');setWebsiteSendContext(null); setNewId(crypto.randomUUID()); setOutputId(''); setSharing(null); setShareOpen(false); setCanonical(false)
      const result = await read(row.id)
      if (!current() || token !== revision.current) return
      apply(result); const text = drafts.current.get(row.id) || ''; setDraft(text); writeDirectChatDraft(recoveryKey, { new_conversation_id: newId, conversation_id: row.id, text, attempt: null }); if (globalThis.matchMedia?.('(max-width: 900px)').matches) setHistoryOpen(false)
    })
  }
  function newChat() {
    if (lock.current || videoLock.current || setupLock.current || journeyLock.current || pendingRef.current||attachmentRecoveryRequired) return
    if (videoDirty) { setError('Clear the unsent video prompt before starting a new chat.'); return }
    clearDirectChatDraft(recoveryKey)
    drafts.current.set(selected?.id || newId, draft)
    setVideoOpen(false); setVideoOpened(false)
    revision.current++; setNewId(crypto.randomUUID()); setSelected(null); setMessages([]); setDraft('');setWebsiteSendContext(null)
    setOutputId(''); setCanonical(false); setSharing(null); setShareOpen(false); if (!projectChat || mobileDrawer) setHistoryOpen(false); setNotice(''); setError('')
  }
  async function ensurePrivateAttachmentConversation() {
    if (!privateDesign || !current()) throw new Error('Private Design context changed')
    const token = revision.current, target = selected?.id || newId
    if (selected) {
      const result = await read(target)
      if (!current() || token !== revision.current || result.conversation.owner_id !== actorId || result.conversation.state !== 'active') throw new Error('Private Design context changed')
      return result.conversation
    }
    const row = await departmentChat.createContextConversation({ ...scope, upload_conversation_id: target }, requestScope)
    if (!current() || token !== revision.current || !validConversation(row) || row.id !== target) throw new Error('Private upload conversation changed')
    apply({ conversation: row, messages: [] })
    writeDirectChatDraft(recoveryKey, { new_conversation_id: target, conversation_id: target, text: draft, attempt: null })
    onConversationListChange?.()
    return row
  }
  async function send(event, { humanOnly = false } = {}) {
    followLatest.current = true
    event.preventDefault()
    if(positioningActivity.busy||positioningActivity.dirty)return
    if (!draft.trim() || draft.trim().length > 8000 || attachmentRecoveryRequired || pendingRef.current || selected?.state && selected.state !== 'active') return
    await exclusive(async () => {
      const text = websiteSendContext?appendWebsiteLayoutRequest(draft.trim(),websiteSendContext):draft.trim(), target = selected?.id || newId, token = revision.current
      let stageWire=null
      if(selectedStage){
        if(!projectChat||!owner)throw Error('Stage context is available only in your own project conversation. Your draft is kept.')
        if(projectDocumentIds.length||designAttachmentIds.length)throw Error('Choose stage context or attached references for this message. Remove stage context to keep attachments, or use Attach to deselect references. Your draft and files are kept.')
        const scopeToken=stageScopeRef.current,versionIds=[...(selectedStage.versionIds||[])]
        const adapter=createRepositoryProjectStageChatContextAdapter(createProjectStagePlanRepository(supabase))
        const checked=await adapter.beforeSend({text,selected:selectedStage.context,scope:stageScope,versionIds},{signal})
        if(!current()||token!==revision.current||stageScopeRef.current!==scopeToken)return
        stageWire={selection:checked.stage.context,output_version_ids:versionIds}
      }
      if(text.length>8000)throw Error('The message plus Website context exceeds the limit; shorten it without truncation.')
      const ai = owner && !humanOnly
      const sameSend=()=>current()&&token===revision.current&&(!ai||mappingState.current.modelId===modelId)
      if(ai){
        setNotice('')
        if(!model)throw Error('Choose an approved AI model. Your draft is kept. No message or AI request was sent.')
        let fresh
        try{fresh=await readContextChatSendReadiness((input,options)=>departmentChat.getContextChatReadiness(input,{...requestScope,...options}),model.id,{signal,conversationId:ownedConversationId,projectId:allowanceProjectId})}
        catch{if(!sameSend())return;setReadiness(null);setReadinessState('failed');throw Error('AI availability could not be verified. Retry AI availability. Your draft is kept. No message or AI request was sent.')}
        if(!sameSend())return
        setReadiness({...fresh,model_configuration_id:modelId,conversation_id:ownedConversationId,project_id:allowanceProjectId});setReadinessState('resolved')
        const blocker=directSendBlocker(fresh)
        if(blocker)throw Error(blocker)
      }
      // Recheck current access and sharing before opening the unchanged disclosure.
      if (selected) {
        const checkSharing = owner && contextKind === 'project_team'
        let latest
        try {
          latest = checkSharing
            ? await readOnlyChatRequest(readSignal => departmentChat.getContextConversation(
              { conversation_id: target, send_access_only: true }, { ...requestScope, signal: readSignal }), requestScope)
            : await read(target)
        } catch (reason) {
          if (!sameSend()) return
          if (reason.code === 'CHAT_READ_TIMEOUT') throw new Error('The conversation access check timed out before sending. Your draft is kept. Use Send to try again.')
          throw reason
        }
        if (!sameSend()) return
        if (!validConversation(latest.conversation) || latest.conversation.id !== target) throw new Error('Conversation context changed')
        if (latest.conversation.state !== 'active' || latest.conversation.owner_id !== selected.owner_id) throw new Error('Conversation access changed')
        if (checkSharing) {
          if (!Array.isArray(latest.recipients) || latest.recipients.some(row => !row?.recipient_id)) throw new Error('Sharing could not be verified. Your draft is kept.')
          const latestSharing = { ...sharing, recipients: latest.recipients }
          const ids = value => (value?.recipients || []).map(row => row.recipient_id).sort().join(',')
          setSharing(latestSharing)
          if (ids(latestSharing) !== ids(sharing)) throw new Error('Sharing has changed. Review Share, then send again to confirm the new scope.')
        }
      }
      const briefSnapshot = ai && designWorkspace?.captureBriefForSend ? designWorkspace.captureBriefForSend() : null
      if (ai && !await consent.confirm()) return
      if (!sameSend()) return
      if(foundationHandoff){
        if(selectedStage||!projectChat||!owner)throw Error('The foundation handoff cannot use a mapped or foreign conversation context. Your draft is kept.')
        const foundationTarget=foundationScopeRef.current
        await createProjectFoundationPositioningHandoff(supabase).beforeSend({text,handoff:foundationHandoff,scope:foundationScope},{signal})
        if(!sameSend()||foundationScopeRef.current!==foundationTarget)return
      }
      if(productHandoff){
        if(selectedStage||!projectChat||!owner||positioningActivity.busy||positioningActivity.dirty)throw Error('Review the original positioning continuation before sending. Your draft is kept.')
        const productTarget=foundationScopeRef.current
        await createProjectPositioningOutputRepository(supabase).beforeSend({text,handoff:productHandoff,scope:foundationScope},{signal})
        if(!sameSend()||productTarget!==foundationScopeRef.current)return
      }
      const metadata = { conversation_id: target, client_request_id: crypto.randomUUID(), ...(ai ? { dispatch_request_id: crypto.randomUUID() } : {}) }
      remember({ conversation_id: target, client_request_id: metadata.client_request_id })
      attempt.current = { text, isNew: !selected, conversation_id: target, client_request_id: metadata.client_request_id, ...(stageWire?{project_stage_context:stageWire}:{}), ...(!stageWire&&privateDesign ? { design_attachment_ids: [...designAttachmentIds] } : {}), ...(!stageWire&&contextKind === 'project_team' && owner && selected ? { project_document_ids: [...projectDocumentIds] } : {}) }
      writeDirectChatDraft(recoveryKey, { new_conversation_id: newId, conversation_id: selected?.id || null, text: draft, attempt: attempt.current })
      let saved
      if (!selected) {
        const result = await departmentChat.startContextConversation({ ...scope, ...metadata, message: text, ...(stageWire?{project_stage_context:stageWire}:{}) }, requestScope)
        if (!sameSend()) return
        if (!validConversation(result.conversation) || result.conversation.id !== target || result.conversation.owner_id !== actorId) throw new Error('Conversation identity mismatch')
        apply({ conversation: result.conversation, messages: [result.message] }); saved = result.message
      } else saved = await departmentChat.appendContextHumanMessage({ conversation_id: target, client_request_id: metadata.client_request_id, message: text, ...(stageWire?{project_stage_context:stageWire}:{}), ...(!stageWire&&privateDesign ? { design_attachment_ids: designAttachmentIds } : {}), ...(!stageWire&&contextKind === 'project_team' && owner ? { project_document_ids: projectDocumentIds } : {}) }, requestScope)
      if (!sameSend()) return
      if(projectChat)onProjectRequest?.({organizationId,projectId,messageId:saved.id,conversationId:target,text})
      briefSend.current = briefSnapshot ? { snapshot: briefSnapshot, conversationId: target, messageId: saved.id } : null
      remember({ ...metadata, message_id: saved.id })
      setMessages(previous => previous.some(row => row.id === saved.id) ? previous : [...previous, saved])
      onConversationListChange?.()
      if (ai) {
        const include = canonical && canCanonical
        setCanonical(false)
        const result = await contextChatRunner.run({ message_id: saved.id, model_configuration_id: modelId,
          dispatch_request_id: metadata.dispatch_request_id, include_canonical_context: include, ...(briefSnapshot ? { design_brief: briefSnapshot.binding } : {}) }, requestScope)
        if (!sameSend()) return
        if (result.status !== 'completed') throw new Error('Reply outcome is uncertain. Check recovery; a second AI request will not be sent.')
        await designWorkspace?.applyBriefReceipt?.(briefSnapshot, result.design_brief)
        if(result.design_brief?.status === 'pending') throw new Error('Brief update is pending. Check recovery; no second reply will be requested.')
      }
      const latest = await read(target)
      if (!sameSend()) return
      apply(latest); clearPending(); setDraft('');setWebsiteSendContext(null);setFoundationHandoff(null);sessionStorage.removeItem(foundationStorageKey);setProductHandoff(null);sessionStorage.removeItem(productStorageKey); drafts.current.delete(target)
      setNotice(ai ? 'Reply saved.' : 'Message saved without an AI reply.')
    })
  }
  function showRecoveryOutcome(reason) {
    if (reason?.outcome === 'no_submission_recorded' && reason.mustNotSubmit === true) {
      if(projectChat)setObservedRequest(pendingRef.current?.dispatch_request_id || null)
      const held = ['prior_cycle_reconciliation_required','unmeasured_cost_reconciliation_required'].includes(reason.spendReadinessStatus)
      let guidance = ''
      if (held) {
        const sources = reason.reconciliationSources
        guidance = usageOnly ? ' Earlier charges remain unresolved. New Project Chat text uses usage tracking only; the original request remains check-only.' : projectChat ? ' Earlier charges remain unresolved and may exceed estimates. Check current spending controls in Chat settings. An eligible owner can review a separate allowance for future messages.' : ' Ask an authorized administrator to verify the provider charges.'
        if (Array.isArray(sources) && sources.includes('design_media')) {
          guidance += ' The read-only Design media spending view is under Connections & administration → Models, usage & advanced configuration.'
          if (sources.some(source => source !== 'design_media')) guidance += ' That view covers only the media portion.'
        }
      }
      setNotice(reason.message + guidance)
    } else if (reason?.outcome === 'not_settled') {
      setObservedRequest(null)
      setNotice('Your message is saved. Its AI outcome is still unknown. Check recovery again later.')
    } else {
      return false
    }
    setError('')
    return true
  }
  const canComposeSeparately = projectChat && ownedConversationId && pending?.conversation_id===ownedConversationId &&
    pending.message_id && observedRequest && observedRequest===pending.dispatch_request_id && ready &&
    readiness?.conversation_id===ownedConversationId && (usageOnly || readiness.prospective_allowance_status==='available')
  function startSeparateMessage() {
    if(!canComposeSeparately || lock.current || !current())return
    const original=pendingRef.current
    try {
      writeDirectChatRecovery(savedPrefix+original.dispatch_request_id,original)
      setSavedChecks(previous=>[...previous.filter(row=>row.dispatch_request_id!==original.dispatch_request_id),original])
      clearPending()
      setObservedRequest(null);setDraft('');setWebsiteSendContext(null);setCanonical(false);setProjectDocumentIds([])
      setNotice('Write a new message. The earlier saved message remains available for Check recovery.')
    } catch(reason) { report(reason) }
  }
  async function checkSavedMessage(record) {
    await exclusive(async()=>{
      if(record.conversation_id!==ownedConversationId)return
      const token=revision.current
      const latest=await read(record.conversation_id,record.client_request_id)
      if(!current() || token!==revision.current)return
      const human=latest.messages.find(row=>row.client_request_id===record.client_request_id && row.author_id===actorId)
      if(!human)throw Error('The original saved message is unavailable in this conversation.')
      checkOriginalDispatch(record,latest.conversation,human,actorId)
      const result=await readOnlyChatRequest(readSignal => contextChatRunner.recover(human.id, { ...requestScope, signal: readSignal }), requestScope)
      if(!current() || token!==revision.current)return
      if(result.status!=='completed' || result.message?.role!=='assistant' || result.message.conversation_id!==record.conversation_id || result.message.in_reply_to_message_id!==human.id)throw Error('The original reply is still uncertain. Check again later.')
      const updated=await read(record.conversation_id,record.client_request_id)
      if(!current() || token!==revision.current)return
      apply(updated)
      clearDirectChatRecovery(savedPrefix+record.dispatch_request_id)
      setSavedChecks(previous=>previous.filter(row=>row.dispatch_request_id!==record.dispatch_request_id))
      setNotice('Earlier reply recovered from the original message.')
    })
  }

  async function recover() {
    await exclusive(async () => {
      const record = pendingRef.current
      if (!record) return
      const attachmentDraft=attempt.current?.isNew&&Array.isArray(attempt.current.project_document_ids)&&attempt.current.text==='I am adding a private document reference to this Project Chat. Uploading does not request an AI reply.'?draft:null
      const token = revision.current
      let latest
      try { latest = await read(record.conversation_id, record.client_request_id) }
      catch (reason) { if (reason.status !== 404) throw reason }
      if (!current() || token !== revision.current) return
      let human = latest?.messages.find(row => row.client_request_id === record.client_request_id && row.author_id === actorId)
      if (!human && attempt.current && !(projectChat && record.dispatch_request_id)) {
        // Only retry persistence, with the identical in-memory body and UUIDs.
        const input = { conversation_id: record.conversation_id, client_request_id: record.client_request_id, message: attempt.current.text, ...(attempt.current.project_stage_context ? {project_stage_context:attempt.current.project_stage_context}:{}), ...(attempt.current.design_attachment_ids ? { design_attachment_ids: attempt.current.design_attachment_ids } : {}), ...(attempt.current.project_document_ids ? { project_document_ids: attempt.current.project_document_ids } : {}) }
        const saved = attempt.current.isNew
          ? await departmentChat.startContextConversation({ ...scope, ...input }, requestScope)
          : { message: await departmentChat.appendContextHumanMessage(input, requestScope) }
        human = saved.message
        if (!current() || token !== revision.current) return
        latest = await read(record.conversation_id, record.client_request_id)
      }
      if (!current() || token !== revision.current) return
      if (!human) throw new Error('The original message is not visible yet. Check again. The original draft is kept in this tab when available; no replacement AI request was sent.')
      apply(latest)
      if (record.dispatch_request_id) {
        checkOriginalDispatch(record, latest.conversation, human, actorId)
        let result
        try { result = await readOnlyChatRequest(readSignal => contextChatRunner.recover(human.id, { ...requestScope, signal: readSignal }), requestScope) }
        catch (reason) {
          if (!current() || token !== revision.current || showRecoveryOutcome(reason)) return
          throw reason
        }
        if (!current() || token !== revision.current) return
        if (result.status !== 'completed') throw new Error('Reply not settled. No second AI request was sent. Check again later.')
        const sentBrief = briefSend.current
        await designWorkspace?.applyBriefReceipt?.(sentBrief?.messageId === human.id && sentBrief?.conversationId === record.conversation_id ? sentBrief.snapshot : null, result.design_brief)
        if(result.design_brief?.status === 'pending') throw new Error('Brief update is pending. Check recovery; no second reply will be requested.')
        latest = await read(record.conversation_id)
        if (!current() || token !== revision.current) return
        apply(latest)
      }
      clearPending(); setDraft(attachmentDraft??'');if(attachmentDraft!==null)writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:record.conversation_id,text:attachmentDraft,attempt:null}); setNotice('Send recovered. No new AI request was sent.'); onConversationListChange?.()
    }, pendingRef.current)
  }
  async function loadSharing() {
    await exclusive(async () => {
      const result = await departmentChat.getProjectContextSharing({ conversation_id: selected.id }, requestScope)
      if (!current()) return
      setSharing(result); setRecipients(result.recipients.map(row => row.recipient_id)); setShareOpen(true)
    })
  }
  const closeProjectTools = () => { if (projectToolsRef.current) projectToolsRef.current.open = false }
  const output = messages.find(row => row.id === outputId && row.role === 'assistant' && row.status === 'completed')
  const reportDesignConversation=designWorkspace?.onConversationChange
  useEffect(()=>{reportDesignConversation?.(selected,checkPrivateVideoContext)},[selected,checkPrivateVideoContext,reportDesignConversation])
  const reportWebsiteMessages=designWorkspace?.onConversationMessages
  useEffect(()=>{reportWebsiteMessages?.(selected,messages)},[selected,messages,reportWebsiteMessages])
  const latestHuman=messages.findLast(message=>message.role==='user')
  const suggestedAction=latestHuman?.author_id===actorId ? projectDeliveryIntent(latestHuman.body) : null
  const activeRecovery=<div className="direct-chat-notice direct-chat-recovery" aria-label="Message recovery">
    <p role={error?'alert':'status'}>{error || 'The reply needs a status check.'}</p>
    <button type="button" disabled={busy||setupBusy||journeyLocked||videoBusy} onClick={recover}>Check recovery</button>
    {canComposeSeparately&&<button type="button" disabled={busy||setupBusy||journeyLocked||videoBusy} onClick={startSeparateMessage}>Write a separate new message</button>}
  </div>
  const savedMessageRecovery=message=>savedChecks.filter(row=>row.conversation_id===ownedConversationId && row.message_id===message.id && row.dispatch_request_id!==pending?.dispatch_request_id).map(row=><div className="direct-chat-notice direct-chat-recovery" key={row.dispatch_request_id}><p>Earlier reply unresolved.</p><button type="button" disabled={busy} onClick={()=>checkSavedMessage(row)}>Check earlier saved reply</button></div>)
  const newChatControl = <button type="button" className="workshop-new-chat" aria-label="New chat" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending)||attachmentRecoveryRequired||setupBusy} onClick={newChat}>+ New chat</button>
  const modelControl=owner && (models.length===1&&modelId===models[0].id?<p aria-label="Approved model">{models[0].label}</p>:<label><span className={compactConversation ? 'sr-only' : undefined}>Model</span><select aria-label="Approved model" value={modelId} disabled={busy || setupBusy || journeyLocked || videoBusy || !models.length} onChange={event => { setModelId(event.target.value); setCanonical(false) }}>{!modelId && <option value="">{models.length ? 'Choose a model' : 'Unavailable'}</option>}{models.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>)
  return <>{privateDesign && designWorkspace?.attachmentTarget && createPortal(<DesignVideoReferencePanel conversationKey={selected?.id || newId} conversationId={selected?.id || null} requestScope={requestScope} uploadOpen={designWorkspace.attachmentsOpen} busy={busy || Boolean(pending)} ensureConversation={async()=>{if(!selected?.id)throw Error('Choose a saved Design chat');const latest=await read(selected.id);if(!current()||latest.conversation.owner_id!==actorId||latest.conversation.state!=='active')throw Error('Design chat access changed');return latest.conversation}} run={exclusive}/>,designWorkspace.attachmentTarget)}{privateDesign && designWorkspace?.attachmentTarget && createPortal(<DesignPrivateAttachmentPanel conversationKey={selected?.id || newId} conversationId={selected?.id || null} requestScope={requestScope} busy={busy || Boolean(pending)} uploadOpen={designWorkspace.attachmentsOpen} onUseImage={designWorkspace.onUseImage} ensureConversation={ensurePrivateAttachmentConversation} run={exclusive} selectedIds={designAttachmentIds} onSelection={setDesignAttachmentIds} />, designWorkspace.attachmentTarget)}{compactConversation && workshopHistory?.newChatTarget && createPortal(newChatControl,workshopHistory.newChatTarget)}<section ref={rootRef} inert={importOpen && contextKind === 'project_team' && projectId ? true : undefined} className={`direct-chat ${projectChat ? 'direct-project-chat' : ''} ${historyOpen ? 'history-open' : ''} ${output ? 'output-open' : ''}`} aria-label={label} onKeyDown={event => {
    if (event.key === 'Escape' && !consent.dialog) { if (projectChat) { closeProjectTools(); historyButtonRef.current?.focus() }; setHistoryOpen(false); setOutputId(''); setShareOpen(false); setDetailsOpen(false) }
  }}>
    <header className="direct-chat-header" inert={drawerOpen ? true : undefined}><div><h2>{compactConversation ? attachmentChatTitle(selected,messages) : label}</h2><p>{!compactConversation && <>{attachmentChatTitle(selected,messages)} · </>} {contextKind === 'department_private' ? 'Only you' : sharing?.recipients.length ? 'Shared with selected teammates' : 'Private unless explicitly shared'}</p></div>
      <div className="direct-chat-actions">{privateDesign && !designWorkspace && <button ref={videoButton} type="button" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending) || !selected || !owner || selected.state !== 'active'} title={!selected ? "Send a message to save this private chat before opening video tools." : undefined} aria-expanded={videoOpen} onClick={() => { if (lock.current || videoLock.current || setupLock.current || journeyLock.current || pendingRef.current) return; setVideoOpen(!videoOpen); setVideoOpened(true) }}>Video tools</button>}{(!compactConversation || projectChat) && <button type="button" ref={historyButtonRef} aria-expanded={historyOpen} onClick={() => { setOutputId(''); setHistoryOpen(!historyOpen) }}>{projectChat ? 'History' : 'History'}</button>}{!historyOpen && !(compactConversation && workshopHistory?.newChatTarget) && newChatControl}{projectChat ? <details ref={projectToolsRef} className="direct-project-tools"><summary aria-label="Chat tools">···</summary><div className="direct-project-tools-list" aria-label="Project chat tools">{projectChat&&<button type="button" disabled={busy||videoBusy||setupBusy||journeyLocked||Boolean(pending)||!owner} aria-expanded={setupOpen} onClick={()=>setSetupOpen(x=>!x)}>Set up project</button>}{onOpenManualSetup&&<button type="button" disabled={busy||setupBusy||journeyLocked} onClick={()=>{closeProjectTools();onOpenManualSetup()}}>Manual project setup</button>}{selected?.id&&projectJourney&&<button type="button" aria-expanded={assetRelationsOpen} disabled={busy||Boolean(pending)||setupBusy||journeyLocked||videoBusy} onClick={()=>{if(lock.current||journeyLock.current||setupLock.current||pendingRef.current)return;closeProjectTools();setAssetRelationsOpen(true);setWorkDetailsOpen(true)}}>Asset links</button>}
          <button type="button" aria-expanded={detailsOpen} onClick={() => { closeProjectTools(); setShareOpen(false); setDetailsOpen(!detailsOpen) }}>Chat settings</button>
          {selected && owner && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={() => { closeProjectTools(); setDetailsOpen(false); loadSharing() }}>Share chat</button>}
        </div></details> : <button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>Details</button>}

        {!projectChat && selected && owner && contextKind === 'project_team' && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={loadSharing}>Share</button>}</div>

    </header>{projectChat&&deliveryContext&&<div className="studio-pipeline-bar"><button type="button" disabled={busy||setupBusy||videoBusy} onClick={()=>setWorkDetailsOpen(true)} aria-label="Open pipeline and work details"><span>Pipeline</span><strong>{currentStage?.name || nextWork?.title || 'Review project plan'}</strong><span aria-hidden="true">↗</span></button></div>}{conversationLayout && <div className="content-conversation-toolbar" aria-label={`${departmentId ? departmentId[0].toUpperCase() + departmentId.slice(1) : 'Private'} conversation tools`}>{modelControl}<span>Text conversation</span></div>}{designWorkspace && <div className="design-conversation-top-toolbar" aria-label="Design conversation tools">{designWorkspace.toolbar}{designWorkspace.mode === 'chat' && (designWorkspace.toolbarTarget ? createPortal(modelControl,designWorkspace.toolbarTarget) : modelControl)}</div>}
    {!projectChat && <>    {error && <p role="alert" className="direct-chat-error">{error}</p>}

    {notice && <p role="status" className="direct-chat-notice">{notice}</p>}
    {attachmentRecoveryRequired&&<p role="status" className="direct-chat-notice">An attachment reading needs recovery. Reopen Attach files and recover the original reading before another AI request. No request is repeated automatically.</p>}
    {pending && <div className="direct-chat-notice direct-chat-recovery"><p>Check this send before sending again. Recovery never requests another AI reply.</p><button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={recover}>Check recovery</button></div>}
    {canComposeSeparately && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={startSeparateMessage}>Write a separate new message</button>}
    {savedChecks.filter(row=>row.conversation_id===ownedConversationId && row.dispatch_request_id!==pending?.dispatch_request_id).map(row=>
      <div key={row.dispatch_request_id} className="direct-chat-notice"><p>Earlier saved message · {messages.find(message=>message.id===row.message_id)?.body?.slice(0,100) || 'Reply unresolved'}</p>
        <button type="button" disabled={busy} onClick={()=>checkSavedMessage(row)}>Check earlier saved reply</button></div>)}
</>}
    {projectChat && !usageOnly && owner && (!selected || ownedConversationId) && systemOwner && model && readiness?.spend_readiness_status==='prior_cycle_reconciliation_required' && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} aria-expanded={detailsOpen} onClick={()=>setDetailsOpen(true)}>Review Project Chat allowance</button>}
    {detailsOpen && <aside className="direct-chat-details" aria-label="Chat details">{usageOnly && <p>{usageNotice}</p>}
      {projectChat && <><div className="direct-project-settings-heading"><h3>Chat settings</h3><button type="button" onClick={() => { setDetailsOpen(false); historyButtonRef.current?.focus() }}>Close settings</button></div>{modelControl}<p>This conversation belongs to the current project. Extra project and organization data is shared only when you select it below.</p></>}
      {designWorkspace && <p>Sending includes the current editable brief for an unapproved draft update. Referenced files are not automatically sent. Media generation remains separate.</p>}
      <p>{privateDesign && designWorkspace ? 'Use Attach beside your message to upload and explicitly select sources. ' : contextKind === 'project_team' ? 'Use Attach files for spreadsheet import or selected document references. Originals stay owner-only; chat answers follow existing sharing. ' : 'Attachments are unavailable in this chat. '}Drafts stay only in this browser tab for up to one hour, including refresh; successful Send clears the draft. Closing this tab ends local draft recovery.</p>
      {projectChat && !usageOnly && owner && (!selected || ownedConversationId) && systemOwner && model && <Suspense fallback={null}><ProjectChatAllowance key={JSON.stringify([projectId,ownedConversationId,modelId])}
        organizationId={organizationId} projectId={projectId} actorId={actorId} modelId={modelId} signal={signal}
        projectLabel={projectJourney?.project?.name || label} modelLabel={model.label} readiness={readiness?.model_configuration_id===modelId && readiness.conversation_id===ownedConversationId && readiness.project_id===allowanceProjectId ? readiness : null}
        checkReadiness={()=>readContextChatSendReadiness((input,options)=>departmentChat.getContextChatReadiness(input,{...requestScope,...options}),modelId,{signal,conversationId:ownedConversationId,projectId:allowanceProjectId})}
        refresh={()=>setReadinessAttempt(n=>n+1)}/></Suspense>}      <p>AI replies are organization-billed. The service rechecks model approval, exact pricing, spend tracking and access before dispatch.</p>
      <p>{readinessState === 'failed' ? 'AI availability could not be checked. Retry AI availability before requesting a reply.' : !readiness ? 'Checking AI availability...' : ready ? 'AI configuration ready.' : directSendBlocker(readiness,{attempted:false})}</p>
      {readiness?.paid_execution_enabled === false && <p>AI execution is currently off.</p>}
      {readiness?.spend_tracking_configured === false && !['prior_cycle_reconciliation_required','unmeasured_cost_reconciliation_required'].includes(readiness.spend_readiness_status) && <p>Organization spend tracking is not configured.</p>}
      {readiness?.spend_guard_mode === 'provider_managed' && <p>Your provider-side spend limit is managed externally. Anka cannot verify or enforce it; each request is still priced and recorded.</p>}
      {contextKind === 'project_team' && <p>Shared collaborators can reply as humans. Only the owner can request AI. Teammate-authored messages are not sent to a provider; a request that would include one is blocked.</p>}
      {owner && canCanonical && <label><input type="checkbox" checked={canonical} disabled={busy || setupBusy || journeyLocked || videoBusy || !ready} onChange={event => setCanonical(event.target.checked)} />For this reply, also send OpenAI the current organization name and this project’s name, description, status, health, scope, and exclusions, plus a bounded sample of accessible project names, status and health, task and work-item titles, status, deadlines and assignee display names, sampled progress counts, and review-state counts. Record IDs, emails, contact details, descriptions of tasks or work items, files, transcripts, private memory, and teammate messages are excluded. The sample may be incomplete.</label>}
      {selected && owner && <form onSubmit={event => { event.preventDefault(); exclusive(async () => {
        const updated = await departmentChat.renameContextConversation({ conversation_id: selected.id, title: rename.trim() }, requestScope)
        if (!current()) return
        setSelected(updated); setRows(previous => previous.map(row => row.id === updated.id ? updated : row)); onConversationListChange?.()
      }) }}><label>Rename chat<input aria-label="Rename chat" maxLength={160} value={rename} onChange={event => setRename(event.target.value)} /></label><button disabled={busy || setupBusy || journeyLocked || videoBusy || !rename.trim()}>Save name</button></form>}
    </aside>}
    {shareOpen && sharing && <aside className="direct-chat-details" aria-label="Share chat"><h3>Share this project conversation</h3><p>Only selected active internal teammates can see all current and future messages and reply. Sharing does not grant AI use, approval, or project record changes. Revoking stops later reads and replies; it cannot recall copies already seen.</p>
      {sharing.candidates.map(row => <label key={row.id}><input type="checkbox" disabled={busy || setupBusy || journeyLocked || videoBusy} checked={recipients.includes(row.id)} onChange={event => setRecipients(previous => event.target.checked ? [...previous, row.id] : previous.filter(id => id !== row.id))} />{row.full_name || row.id}</label>)}
      <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={() => exclusive(async () => {
        await departmentChat.setProjectContextSharing({ conversation_id: selected.id, recipient_ids: recipients }, requestScope)
        if (!current()) return
        const result = await departmentChat.getProjectContextSharing({ conversation_id: selected.id }, requestScope)
        if (current()) { setSharing(result); setShareOpen(false) }
      })}>Save sharing</button><button type="button" onClick={() => setShareOpen(false)}>Close sharing</button></aside>}
    <div className="direct-chat-layout">
      {historyOpen && <aside ref={historyOpen && (mobileDrawer || projectChat) ? drawerRef : undefined} className="direct-chat-history" role={mobileDrawer ? 'dialog' : undefined} aria-modal={mobileDrawer ? true : undefined} aria-label="Chat history" onKeyDown={drawerKeyDown}>{mobileDrawer && <button ref={historyClose} type="button" onClick={() => setHistoryOpen(false)}>Close history</button>}<button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending)||attachmentRecoveryRequired||setupBusy} onClick={newChat}>New chat</button>{workshopHistory?.render ? workshopHistory.render(item => { if (!lock.current && !videoLock.current && !pendingRef.current) workshopHistory.onOpen(item); if (mobileDrawer) setHistoryOpen(false) }) : <><label>Search loaded chats<input aria-label="Search loaded chats" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {rows.filter(row => attachmentChatTitle(row,messages).toLowerCase().includes(search.toLowerCase())).map(row => <button type="button" key={row.id} disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending)} aria-pressed={selected?.id === row.id} onClick={() => openConversation(row)}>{attachmentChatTitle(row,messages)}</button>)}
        {historyLoading ? <p role="status">Loading history…</p> : !rows.length && <p>No saved chats yet.</p>}{hasMore && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={() => exclusive(async () => {
          const result = await departmentChat.listContextConversations({ ...scope, offset }, requestScope)
          if (!current()) return
          setRows(previous => [...previous, ...result.slice(0, 50).filter(validConversation).filter(row => !previous.some(item => item.id === row.id))]); setOffset(offset + Math.min(result.length, 50)); setHasMore(result.length > 50)
        })}>Load older chats</button>}</>}</aside>}
      <div className="direct-chat-main" inert={drawerOpen ? true : undefined}><div ref={transcriptRef} tabIndex={projectChat ? 0 : undefined} onScroll={projectChat ? trackTranscriptScroll : undefined}
        onWheel={projectChat ? pauseFollowing : undefined} onTouchMove={projectChat ? pauseFollowing : undefined}
        onPointerDown={projectChat ? e => { if (e.target === e.currentTarget) pauseFollowing() } : undefined}
        onKeyDown={projectChat ? e => { if (['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(e.key)) pauseFollowing() } : undefined} className="direct-chat-messages" aria-label="Chat messages" aria-busy={busy}><div className="direct-chat-message-stream">
        {!messages.length && <div className="direct-chat-empty"><h3>What would you like to work on?</h3><p>{projectChat?'Describe your goals. We can work through scope, services and timing together.':'Start with a message. This chat is saved when you send.'}</p>{designWorkspace?.starters}</div>}
        {hasOlder && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy} onClick={() => exclusive(async () => {
          const result = await departmentChat.getContextConversation({ conversation_id: selected.id, before_sequence: messages[0].sequence }, requestScope)
          if (!current()) return
          if (!validConversation(result.conversation) || result.conversation.id !== selected.id) throw new Error('Conversation context changed')
          setMessages(previous => [...result.messages, ...previous]); setHasOlder(result.has_older)
        })}>Load older messages</button>}
        {projectChat&&owner&&selected?.state==='active'&&projectJourney?.engagement&&<Suspense fallback={<p role="status">Opening positioning review…</p>}><ProjectPositioningOutputActions key={JSON.stringify(foundationScope)} client={supabase} scope={foundationScope} conversation={selected} messages={messages} request={positioningRequest} onRequestHandled={consumePositioningRequest} signal={signal} disabled={busy||Boolean(pending)||setupBusy||videoBusy||journeyActivity.busy||journeyActivity.dirty||stageActivity.busy||stageActivity.dirty||Boolean(foundationReview||productReview||foundationHandoff||productHandoff)} onStateChange={reportPositioningActivity} onContinueProductStructure={chooseProductStructure}/></Suspense>}
        {productHandoff&&<div role="status"><p>Exact positioning version staged for product and service structure. Normal Send rechecks its current version and binding.</p><button type="button" disabled={busy||Boolean(pending)} onClick={()=>{if(!draft.includes(productHandoff.composer_section)){setError('The disclosed positioning passage was edited. Restore it before removing this reference. Your draft is kept.');return}const section=productHandoff.composer_section,next=draft.replace(draft.includes('\n\n'+section)?'\n\n'+section:section,'');try{writeDirectChatDraft(recoveryKey,{new_conversation_id:newId,conversation_id:selected?.id||null,text:next,attempt:attempt.current});sessionStorage.removeItem(productStorageKey)}catch{setError('Draft recovery is unavailable. Your draft is kept.');return}setDraft(next);setProductHandoff(null)}}>Remove product and service continuation</button></div>}
        {foundationHandoff&&<div role="status"><p>A selected Business brief passage is staged for positioning. Normal Send will recheck its exact binding.</p><button type="button" disabled={busy||Boolean(pending)} onClick={removeFoundationPassage}>Remove staged foundation passage</button></div>}
        {messages.map(message => <article key={message.id} id={`chat-message-${message.id}`} className={`direct-chat-message ${message.role}`}><strong>{message.role === 'assistant' ? 'Anka AI' : message.author_id === actorId ? 'You' : 'Teammate'}</strong>{projectChat&&owner&&selected?.state==='active'&&projectJourney?.engagement&&message.status==='completed'&&<button type="button" aria-label={'Review positioning wording from message '+message.sequence} disabled={busy||Boolean(pending)||journeyLocked||setupBusy} onClick={()=>setPositioningRequest({id:crypto.randomUUID(),sourceMessageId:message.id})}>Review positioning wording</button>}<ProjectAttachmentMessage formatAssistant={projectChat} onSetupReview={value=>{setSetupRestored(value);setSetupOpen(true)}} message={message} messages={messages} canReview={disclosure=>attachmentReading?.sourceSha===disclosure.source.sha256} onReview={()=>{setImportOpened(true);setImportOpen(true)}}/>{message.role === 'assistant' && message.status === 'completed' && <button type="button" onClick={event => { replyButtonRef.current = event.currentTarget; if (mobileDrawer) setHistoryOpen(false); setOutputId(message.id) }}>Open reply</button>}{projectChat&&owner&&selected?.state==='active'&&projectJourney?.engagement&&message.role==='user'&&message.author_id===actorId&&<button type="button" disabled={busy||Boolean(pending)||setupBusy||journeyLocked} onClick={()=>setContentActionRequest({id:crypto.randomUUID(),sourceMessageId:message.id})}>Prepare Content</button>}{projectChat&&savedMessageRecovery(message)}{projectChat&&projectJourney&&suggestedAction&&!pending&&message.role==='assistant'&&message.status==='completed'&&message.in_reply_to_message_id===latestHuman?.id&&<div className="studio-contextual-action"><button type="button" disabled={busy||setupBusy||journeyLocked} onClick={()=>suggestedAction==='planning'?setSetupOpen(true):setWorkDetailsOpen(true)}>{suggestedAction==='planning'?'Review project setup':'Continue in pipeline & work'} <span aria-hidden="true">↗</span></button></div>}</article>)}
      {projectChat&&owner&&selected?.state==='active'&&projectJourney?.engagement&&<Suspense fallback={<p role="status">Reading saved Content actions…</p>}><ProjectChatContentActions key={[actorId,organizationId,projectId,projectJourney.engagement.id,selected.id].join(':')} workspace={projectJourney} conversationId={selected.id} actorId={actorId} messages={messages} request={contentActionRequest} onRequestHandled={consumeContentActionRequest} selection={selectedStage?.context||null} signal={signal} disabled={designActionActivity.busy||designActionActivity.dirty||busy||Boolean(pending)||setupBusy||journeyActivity.busy||journeyActivity.dirty||stageActivity.busy||stageActivity.dirty||websiteActivity.busy||websiteActivity.dirty||assetRelationsLocked} onStateChange={reportContentActionActivity} onChanged={onProjectChanged} onContinueDesign={continueDesign}/></Suspense>}{projectChat&&owner&&selected?.state==='active'&&projectJourney?.engagement&&<Suspense fallback={<p role="status">Reading saved Design actions…</p>}><ProjectChatDesignActions key={['design',actorId,organizationId,projectId,projectJourney.engagement.id,selected.id].join(':')} workspace={projectJourney} conversationId={selected.id} actorId={actorId} messages={messages} request={designActionRequest} onRequestHandled={consumeDesignActionRequest} signal={signal} disabled={busy||Boolean(pending)||setupBusy||contentActionActivity.busy||contentActionActivity.dirty||journeyActivity.busy||journeyActivity.dirty||stageActivity.busy||stageActivity.dirty||websiteActivity.busy||websiteActivity.dirty||assetRelationsLocked} onStateChange={reportDesignActionActivity} onChanged={onProjectChanged} onPrompt={setDesignActionPrompt} onReviewBuild={reviewDesignBuild}/></Suspense>}{projectChat&&savedChecks.filter(row=>row.conversation_id===ownedConversationId&&!messages.some(message=>message.id===row.message_id)&&row.dispatch_request_id!==pending?.dispatch_request_id).map(row=><div className="direct-chat-notice direct-chat-recovery" key={row.dispatch_request_id}><p>Earlier reply unresolved.</p><button type="button" disabled={busy} onClick={()=>checkSavedMessage(row)}>Check earlier saved reply</button></div>)}
        {projectChat && !pending && !error && notice && <p role="status" className="direct-chat-notice">{notice}</p>}
      {projectChat&&attachmentRecoveryRequired&&<p role="status" className="direct-chat-notice">Reopen Attach to check the original reading.</p>}
      {selected?.id===designWorkspace?.generatedConversationId&&selected?.owner_id===user?.id?designWorkspace?.generatedMedia:null}</div></div>{designWorkspace?.media}{designWorkspace?.composerAttachments}{projectChat&&attachmentReading?.questions?.length>0&&<form aria-label="Attachment clarification" className="direct-chat-attachment-clarification" onSubmit={async event=>{event.preventDefault();if(!attachmentAnswer.trim()||busy||pendingRef.current||!current())return;try{await attachmentReading.clarify(attachmentAnswer.trim());if(current())setAttachmentAnswer('')}catch(reason){if(current())setError(reason.message)}}}><p>Clarify {attachmentReading.sourceName}</p><label>Answer the attachment questions<textarea aria-label="Attachment clarification" maxLength={1200} value={attachmentAnswer} disabled={busy||Boolean(pending)} onChange={event=>setAttachmentAnswer(event.target.value)}/></label><button type="submit" disabled={busy||Boolean(pending)||!attachmentAnswer.trim()}>Send attachment clarification</button></form>}{projectChat && (pending || error) && <div className="direct-chat-composer-feedback">
        {pending && activeRecovery}
        {!pending && error && <p role="alert" className="direct-chat-error">{error}</p>}
      </div>}<form hidden={Boolean(designWorkspace && designWorkspace.mode!=='chat')} className="direct-chat-composer" onSubmit={send} aria-label="Chat composer">{selectedStage&&<details className="stage-chat-context"><summary>{selectedStage.trackTitle} · {selectedStage.stageTitle}{selectedStage.itemTitle?' · '+selectedStage.itemTitle:''}</summary><p>Selected stage metadata only. Your message stays unchanged; no source bodies or attachment consent are included.</p><p>Send asks for a contextual reply. It does not execute work, approve an output or publish anything.</p>{(projectDocumentIds.length>0||designAttachmentIds.length>0)&&<div role="status"><p>Choose stage context or attached references for this message. Your draft and files are kept.</p><button type="button" disabled={busy||Boolean(pending)} onClick={()=>{setImportOpened(true);setImportOpen(true)}}>Review attached references</button></div>}<dl><dt>Stage</dt><dd>{selectedStage.context.phase}</dd><dt>Saved plan</dt><dd>{selectedStage.context.plan_id}</dd><dt>Selected item</dt><dd>{selectedStage.context.partition.kind} · {selectedStage.context.partition.id}</dd></dl>{selectedStage.availableOutputs?.length>0&&<fieldset disabled={busy||Boolean(pending)}><legend>Include exact output references</legend>{selectedStage.availableOutputs.map(output=><label key={output.versionId}><input type="checkbox" checked={selectedStage.versionIds?.includes(output.versionId)||false} onChange={event=>{const ids=selectedStage.versionIds||[];const next={...selectedStage,versionIds:event.target.checked?[...ids,output.versionId]:ids.filter(id=>id!==output.versionId)};try{sessionStorage.setItem(stageStorageKey,JSON.stringify(next));setSelectedStage(next)}catch{setError('Stage selection could not be saved. Keep this page open.')}}}/>{output.title} · {output.versionLabel}</label>)}</fieldset>}<button type="button" disabled={busy||Boolean(pending)} onClick={()=>{sessionStorage.removeItem(stageStorageKey);setSelectedStage(null)}}>Remove stage context</button></details>}{websiteSendContext&&<details className="website-layout-chat-context"><summary>Selected Website layout context will be included</summary><p>Your normal Send and AI consent checks still apply. This proposes a layout; it does not save or publish a Website.</p><pre>{websiteSendContext.instructions}</pre><button type="button" onClick={()=>setWebsiteSendContext(null)}>Remove Website layout context</button></details>}<label className="direct-chat-draft-label"><span className="sr-only">Message</span><textarea aria-label="Message" placeholder={projectChat?'Ask about this project, or describe what you need…':'Ask or explore an idea…'} value={draft} maxLength={8000} disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending)} onChange={event => { if (pendingRef.current) return; const text = event.target.value; setDraft(text); try { writeDirectChatDraft(recoveryKey, { new_conversation_id: newId, conversation_id: selected?.id || null, text, attempt: attempt.current }) } catch { setError('Draft recovery is unavailable in this tab. Keep this page open until your message is saved.') } }} /></label>
        <div className="direct-chat-toolbar">{designWorkspace?.attachControl}{projectChat && <button type="button" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending) || !owner || Boolean(selected && selected.state !== 'active')} onClick={() => { closeProjectTools(); setImportOpened(true);setImportOpen(true) }} aria-label="Attach files">Attach</button>}{!compactConversation && <label>Work type<select aria-label="Work type" value="text" disabled><option value="text">Text</option></select></label>}
          {!compactConversation && modelControl}
          <button type="submit" className="direct-chat-send" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending) || attachmentRecoveryRequired || !draft.trim() || Boolean(selected && selected.state !== 'active')}>{busy ? 'Working…' : owner ? 'Send' : 'Save message'}</button></div>{owner&&!ready&&<button className="direct-chat-save-note" type="button" disabled={busy || setupBusy || journeyLocked || videoBusy || Boolean(pending) || attachmentRecoveryRequired || !draft.trim() || Boolean(selected && selected.state !== 'active')} onClick={event=>send(event,{humanOnly:true})}>Save message without AI</button>}
        <p>{owner ? readinessState === 'failed' ? 'AI availability could not be checked. Retry the check, or explicitly save without AI.' : !readiness ? 'Checking AI availability. Send will check again before requesting a reply.' : ready ? projectChat ? usageOnly ? 'Usage tracked' : 'Organization-billed AI reply' : `${model?.provider} · Organization-billed replies` : directSendBlocker(readiness,{attempted:false}) : 'Shared chat · Human replies only'} · {privateDesign && designWorkspace ? `${designAttachmentIds.length} selected reference(s)` : contextKind === 'project_team' ? projectDocumentIds.length ? `${projectDocumentIds.length} attached` : '' : 'Attachments unavailable'}</p>{owner && readinessState !== 'loading' && !ready && <button type="button" disabled={busy||Boolean(pending)} onClick={retryReadiness}>Retry AI availability</button>}
      </form></div>
      {output && <aside ref={outputId && mobileDrawer ? drawerRef : undefined} className="direct-chat-output" role={mobileDrawer ? 'dialog' : undefined} aria-modal={mobileDrawer ? true : undefined} onKeyDown={drawerKeyDown} aria-label="Saved reply output" data-source-message-id={output.id}><div><h3>Saved reply</h3><button ref={outputClose} type="button" onClick={() => setOutputId('')}>Close output</button></div>{projectChat&&output.role==='assistant'&&output.status==='completed'?<_AssistantReplyMarkdown text={output.body}/>:<p>{output.body}</p>}<small>Saved conversation reply · Read-only preview</small></aside>}
    </div>
  </section>
{projectChat&&workDetailsOpen&&<WorkspaceDialog wide className="stage-plan-dialog" title="Project plan" busyMessage={stageActivity.dirty&&!stageActivity.busy?'Review or discard your stage mapping edits before closing.':undefined} busy={journeyLocked||busy||setupBusy||videoBusy} onClose={()=>setWorkDetailsOpen(false)}>
      <Suspense fallback={<p role="status">Reading project plan…</p>}><ProjectStagePlanPanel scope={stageScope} actorId={actorId} signal={signal} busy={designActionActivity.busy||designActionActivity.dirty||busy||Boolean(pending)||setupBusy||videoBusy||journeyActivity.dirty||journeyActivity.busy||websiteActivity.dirty||websiteActivity.busy||assetRelationsLocked} onStateChange={reportStageActivity} onAccessError={onAccessError} onOpenBrief={onOpenBrief&&(()=>{setWorkDetailsOpen(false);onOpenBrief()})} onContinue={chooseProjectStage} onContinueFoundationPositioning={chooseFoundationPositioning} onContinueProductStructure={chooseProductStructure} onBootstrapSetup={()=>{setWorkDetailsOpen(false);setSetupOpen(true)}} onManualSetup={onOpenManualSetup} onOpenWork={onOpenProjectWork} onOpenOutput={onOpenStageOutput}/></Suspense><details className="stage-legacy-tools" open={websiteToolsOpen||undefined}><summary>Existing execution tools</summary>{onOpenProjectWork&&<button type="button" className="workspace-button" disabled={journeyLocked||busy} onClick={()=>{if(onOpenProjectWork()!==false)setWorkDetailsOpen(false)}}>Open project pipeline & work</button>}
      {projectChat&&projectJourney&&selected?.id&&assetRelationsOpen&&<Suspense fallback={<p role="status">Opening conversation asset context…</p>}><ProjectAssetConversation key={selected.id} workspace={projectJourney} organizationId={organizationId} projectId={projectId} actorId={actorId} conversationId={selected.id} owner={owner} signal={signal} externallyBusy={designActionActivity.busy||designActionActivity.dirty||busy||Boolean(pending)||setupBusy||videoBusy||journeyActivity.busy||journeyActivity.dirty||websiteActivity.busy||websiteActivity.dirty} onLockChange={reportAssetRelationsLock} onClose={()=>setAssetRelationsOpen(false)}/></Suspense>}{projectChat&&projectJourney&&selected?.id&&<Suspense fallback={<p role="status">Opening Content journey…</p>}><ProjectContentJourney key={selected.id} workspace={projectJourney} conversationId={selected.id} actorId={actorId} owner={owner} messages={messages} onStateChange={reportJourneyActivity} busy={designActionActivity.busy||designActionActivity.dirty||busy||Boolean(pending)||setupBusy||videoBusy||assetRelationsLocked||websiteActivity.busy||websiteActivity.dirty} onChanged={onProjectChanged}/><ProjectWebsiteExecution messages={messages} request={websiteActionRequest} onRequestHandled={consumeWebsiteActionRequest} key={"website:"+selected.id} workspace={projectJourney} conversationId={selected.id} actorId={actorId} owner={owner} onStateChange={reportWebsiteActivity} onChanged={onProjectChanged} busy={designActionActivity.busy||designActionActivity.dirty||busy||Boolean(pending)||setupBusy||videoBusy||assetRelationsLocked||journeyActivity.dirty||journeyActivity.busy}/></Suspense>}
    </details></WorkspaceDialog>}
      {projectChat&&setupOpen&&<WorkspaceDialog wide title="Review project setup" busy={setupBusy} onClose={()=>setSetupOpen(false)}><Suspense fallback={<p role="status">Opening project setup…</p>}><ProjectSetupPanel key={attachmentScopeKey} organizationId={organizationId} projectId={projectId} engagementId={projectJourney?.engagement?.id} actorId={actorId} signal={signal} initialMode="chat" onChanged={onProjectChanged} onNavigationBusyChange={reportSetupBusy} restoredProposal={setupRestored} onAccessError={onAccessError} onAssist={ready&&mappingTransport?disclosure=>mappingAction('request',disclosure):null} onRecover={mappingTransport?disclosure=>mappingAction('recover',disclosure):null}/></Suspense></WorkspaceDialog>}
      {importOpened && contextKind === 'project_team' && projectId && <div hidden={!importOpen}><Suspense fallback={<p role="status">Opening local spreadsheet inspector…</p>}><ProjectAttachmentPanel documentProps={{ conversationKey: selected?.id || newId, conversationId: owner ? selected?.id : null, requestScope, busy: busy || Boolean(pending),canReturnToChat:!busy,recoveryPending:Boolean(pending), ensureConversation: ensureProjectDocumentConversation, run: exclusive, selectedIds: projectDocumentIds, onSelection: setProjectDocumentIds,onReadyForChat:()=>{if(!current())return;setDraft(old=>old.trim()?old:'Explain what the selected document contains and ask about any real ambiguities. Treat it as a Chat reference; do not create or change project records.');setNotice(mappingState.current?.ready?'Document selected. Review your message and press Send to request its reading; no AI call was made by upload.':'Document selected privately. AI reading is unavailable until an approved model is ready; upload made no AI call.');returnFromAttachment()} }} key={attachmentScopeKey} projectId={projectId} projectLabel={label} repository={importRepository} recoveryScope={importScope} onMappingAssist={ready&&mappingTransport?disclosure=>mappingAction('request',disclosure):null} onMappingRecover={mappingTransport?disclosure=>mappingAction('recover',disclosure):null} onClose={returnFromAttachment} onReturnToChat={returnFromAttachment} onReadingState={registerAttachmentReading} /></Suspense></div>}
    {productReview&&<WorkspaceDialog title="Disclose saved positioning for product and service structure" busy={busy} onClose={()=>setProductReview(null)}><p>Review this exact saved positioning version. Its wording will be added only to this original conversation's normal user-authored message.</p><pre aria-label="Saved positioning continuation wording">{productReview.wording}</pre><label><input type="checkbox" aria-label="Disclose exact positioning version" checked={productAttested} onChange={e=>setProductAttested(e.target.checked)}/>I reviewed this exact version and choose to disclose it as reference material for product and service structure.</label><button type="button" disabled={busy||Boolean(pending)||!productAttested} onClick={addProductStructure}>Add product and service continuation to message</button><button type="button" disabled={busy} onClick={()=>setProductReview(null)}>Keep draft without continuation</button></WorkspaceDialog>}
    {foundationReview&&<WorkspaceDialog title="Review foundation passage for positioning" busy={busy} onClose={()=>setFoundationReview(null)}><p>Select the exact checkpoint text you want to disclose in this private Project Chat. Only your selected passage is added to the normal message. It is reference material, not completed work. Normal conversation sharing and Send disclosures still apply.</p><label>Business brief checkpoint text<textarea aria-label="Foundation checkpoint text" readOnly value={foundationReview.brief_text} onSelect={event=>setFoundationRange({start:event.target.selectionStart,end:event.target.selectionEnd})}/></label><p>Selected passage</p><pre aria-label="Selected foundation passage">{foundationReview.brief_text.slice(foundationRange.start,foundationRange.end)}</pre><button type="button" disabled={busy||Boolean(pending)||foundationRange.end<=foundationRange.start} onClick={addFoundationPassage}>Add selected passage to message</button><button type="button" disabled={busy} onClick={()=>setFoundationReview(null)}>Keep draft without this handoff</button></WorkspaceDialog>}
    {consent.dialog && <TextAiConsent {...consent.dialog} provider={model?.provider} model={`${model?.connectionName} · ${model?.label}`} scope={`${contextKind} conversation`} canonical={canonical && canCanonical} />}
    {privateDesign && videoOpened && selected && owner && <section ref={videoPane} hidden={!videoOpen} className="direct-chat-video workspace-card p-4 mt-3" aria-label="Private video workbench">
      <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Private video · {selected.title}</h3><button type="button" disabled={videoBusy} onClick={() => { if (videoLock.current) return; setVideoOpen(false); videoButton.current?.focus() }}>Back to chat</button></div>
      <p className="mt-2 text-xs text-[var(--anka-muted)]">Generate is a separate explicit action. Eligibility, verified pricing, spend, consent and private job recovery still apply. A project copy remains a separate authorized draft.</p>
      <Suspense fallback={<p role="status">Loading private video tools…</p>}><VideoWorkbenchReady onReady={focusVideoPane} /><PrivateDesignVideoTools key={selected.id} conversationId={selected.id} beforeGenerate={checkPrivateVideoContext} onNavigationBusyChange={reportVideoBusy} onDraftDirtyChange={setVideoDirty} /></Suspense>
    </section>}
  </>
}
