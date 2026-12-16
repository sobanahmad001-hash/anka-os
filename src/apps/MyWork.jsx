import { assignmentRows, assignmentTab, scheduleRows } from '../config/sphereWork.js'
import _WorkspaceDialog from '../components/WorkspaceDialog.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useOrganization } from '../context/OrganizationContext.jsx'
import { delivery } from '../data/delivery.js'
import { TASK_TRANSITIONS } from '../data/deliveryRepository.js'
import { buildMyWorkPlan, WORK_RECORD_TYPES, workRecordPath } from '../data/workItemExperience.js'

const TABS = [
  ['overview', 'Readiness'],
  ['assignments', 'Assignments'],
  ['calendar', 'Calendar'],
  ['recovery', 'Needs attention'],
  ['handoffs', 'Requests & Handoffs'],
  ['deliverables', 'My Deliverables'],
  ['review', 'Internal Review'],
  ['release', 'Client Release'],
]
const INPUT = 'w-full rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] px-3 py-2 text-sm text-[var(--anka-ink)] focus:border-[var(--anka-focus)]'

const isAbortedRequest = (error, signal) => Boolean(signal?.aborted || error?.name === 'AbortError' || error?.cause?.name === 'AbortError')
const isCurrentOrganizationScope = (request, current) => Boolean(
  request?.organizationId &&
  request.organizationId === current?.organizationId &&
  request.revision === current?.revision &&
  !request.signal?.aborted
)
const isBefore = (value, today) => Boolean(value && new Date(`${value.slice(0, 10)}T00:00:00Z`) < today)
const readinessFor = (rows, isOpen, dateField, today) => {
  const open = rows.filter(isOpen)
  return {
    total: open.length,
    blocked: open.filter(item => item.status === 'blocked').length,
    overdue: open.filter(item => isBefore(item[dateField], today)).length,
  }
}
const buildMyWorkReadiness = (workspace = {}) => {
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
  return {
    projectTasks: readinessFor(workspace.tasks || [], item => !['done', 'cancelled'].includes(item.status), 'due_date', today),
    engagementWorkItems: readinessFor(workspace.workItems || [], item => item.status !== 'done', 'due_date', today),
    requests: readinessFor(workspace.requests || [], item => !['completed', 'declined', 'withdrawn'].includes(item.status), 'required_by', today),
    deliverables: readinessFor(workspace.deliverables || [], item => !['delivered_published', 'withdrawn', 'archived'].includes(item.status), 'due_date', today),
    internalReviews: { total: (workspace.reviewVersions || []).length },
    controlledReleases: { total: (workspace.releaseVersions || []).length },
  }
}

const labelize = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase())
const dateLabel = value => value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(`${value}T00:00:00`)) : 'No deadline'

export default function MyWork({ initialTab = 'overview', title = 'My Work' }) {
  const { user } = useAuth()
  const { activeOrganizationId, selectionRequired, loading: organizationLoading, handleOrganizationAccessError, scopeRevision, requestSignal } = useOrganization()
  const currentScope = useRef(null)
  currentScope.current = { organizationId: activeOrganizationId, revision: scopeRevision }
  const [workspace, setWorkspace] = useState(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const workshopReturn = searchParams.get('workshopReturn') || ''
  const safeWorkshopReturn = /^\/sphere\/(content|design|marketing)(?:\?|$)/.test(workshopReturn) && !workshopReturn.includes('\\') ? workshopReturn : ''
  const requestedTab = assignmentTab(searchParams.get('tab'))
  const activeTab = TABS.some(([id]) => id === requestedTab) ? requestedTab : initialTab
  const setActiveTab = (id) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', id)
    setSearchParams(next)
  }
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState('')
  const [error, setError] = useState('')
  const [versionTarget, setVersionTarget] = useState(null)
  const [versionForm, setVersionForm] = useState({ title: '', changeSummary: '', previewUrl: '', file: null, clientApprovalRequired: false })
  const [reviewTarget, setReviewTarget] = useState(null)
  const [reviewForm, setReviewForm] = useState({ decision: 'approved', rationale: '', quality: true, brief: true, technical: true })
  const [submissionTarget, setSubmissionTarget] = useState(null)
  const [reviewerCandidates, setReviewerCandidates] = useState([])
  const [reviewerId, setReviewerId] = useState('')
  const actionRequests = useRef(new Map())

  function requestIdFor(action, targetId) {
    const key = `${action}:${targetId}`
    if (!actionRequests.current.has(key)) actionRequests.current.set(key, crypto.randomUUID())
    return actionRequests.current.get(key)
  }

  function clearRequestId(action, targetId) {
    actionRequests.current.delete(`${action}:${targetId}`)
  }

  const loadWorkspace = useCallback(async () => {
    if (!user?.id || organizationLoading || selectionRequired || !activeOrganizationId) return
    const requestedScope = { organizationId: activeOrganizationId, revision: scopeRevision, signal: requestSignal }
    setLoading(true)
    setError('')
    try {
      const next = await delivery.getMyWork(user.id, activeOrganizationId, { signal: requestSignal })
      if (isCurrentOrganizationScope(requestedScope, currentScope.current)) setWorkspace(next)
    } catch (loadError) {
      if (!isAbortedRequest(loadError, requestSignal) && isCurrentOrganizationScope(requestedScope, currentScope.current)) {
        handleOrganizationAccessError(loadError, { membershipMismatch: loadError.membershipMismatch })
        setError(loadError.message)
      }
    } finally {
      if (isCurrentOrganizationScope(requestedScope, currentScope.current)) setLoading(false)
    }
  }, [activeOrganizationId, handleOrganizationAccessError, organizationLoading, requestSignal, scopeRevision, selectionRequired, user?.id])

  useEffect(() => {
    setWorkspace(null); setLoading(true); setSaving(''); setError('')
    setVersionTarget(null); setVersionForm({ title: '', changeSummary: '', previewUrl: '', file: null, clientApprovalRequired: false })
    setReviewTarget(null); setReviewForm({ decision: 'approved', rationale: '', quality: true, brief: true, technical: true })
    setSubmissionTarget(null); setReviewerCandidates([]); setReviewerId('')
    actionRequests.current.clear()
    if (user?.id && !organizationLoading && !selectionRequired && activeOrganizationId) loadWorkspace()
  }, [activeOrganizationId, loadWorkspace, organizationLoading, scopeRevision, selectionRequired, user?.id])

  async function mutate(key, action, staleIntent = '') {
    setSaving(key)
    setError('')
    try {
      await action()
      await loadWorkspace()
    } catch (mutationError) {
      handleOrganizationAccessError(mutationError, { membershipMismatch: mutationError.membershipMismatch })
      if (mutationError?.status === 409 && staleIntent) {
        await loadWorkspace()
        setError(`${mutationError.message} Intended ${staleIntent} was not applied; review the refreshed task before retrying.`)
      } else setError(mutationError.message)
    } finally {
      setSaving('')
    }
  }

  function createVersion(event) {
    event.preventDefault()
    if (!versionTarget) return
    mutate(`version-${versionTarget.id}`, async () => {
      const targetId = versionTarget.id
      await delivery.createDeliverableVersion({
        organizationId: activeOrganizationId,
        projectId: versionTarget.project_id,
        deliverableId: versionTarget.id,
        requestId: requestIdFor('create', targetId),
        ...versionForm,
      }, user.id)
      clearRequestId('create', targetId)
      setVersionTarget(null)
      setVersionForm({ title: '', changeSummary: '', previewUrl: '', file: null, clientApprovalRequired: false })
    })
  }

  async function openSubmission(version) {
    setSaving(`candidates-${version.id}`)
    setError('')
    try {
      const candidates = await delivery.listDeliverableReviewerCandidates(activeOrganizationId, version.id)
      setReviewerCandidates(candidates || [])
      setReviewerId(candidates?.[0]?.user_id || '')
      setSubmissionTarget(version)
    } catch (candidateError) {
      handleOrganizationAccessError(candidateError, { membershipMismatch: candidateError.membershipMismatch })
      setError(candidateError.message)
    } finally {
      setSaving('')
    }
  }

  function submitForReview(event) {
    event.preventDefault()
    if (!submissionTarget || !reviewerId) return
    mutate(`submit-${submissionTarget.id}`, async () => {
      const targetId = submissionTarget.id
      await delivery.submitDeliverableVersion({
        organizationId: activeOrganizationId,
        deliverableVersionId: submissionTarget.id,
        expectedStateVersion: submissionTarget.capabilities?.state_version,
        reviewerId,
        requestId: requestIdFor('submit', targetId),
      })
      clearRequestId('submit', targetId)
      setSubmissionTarget(null); setReviewerCandidates([]); setReviewerId('')
    })
  }

  function decideReview(event) {
    event.preventDefault()
    if (!reviewTarget) return
    mutate(`review-${reviewTarget.id}`, async () => {
      const targetId = reviewTarget.id
      await delivery.recordInternalQualityDecision({
        organizationId: activeOrganizationId,
        deliverableVersionId: reviewTarget.id,
        expectedStateVersion: reviewTarget.capabilities?.state_version,
        decision: reviewForm.decision,
        rationale: reviewForm.rationale,
        checklistResult: {
          quality_standard: reviewForm.quality,
          matches_brief: reviewForm.brief,
          technically_ready: reviewForm.technical,
        },
        requestId: requestIdFor('review', targetId),
      }, user.id)
      clearRequestId('review', targetId)
      setReviewTarget(null)
      setReviewForm({ decision: 'approved', rationale: '', quality: true, brief: true, technical: true })
    })
  }

  const readiness = useMemo(() => buildMyWorkReadiness(workspace || {}), [workspace])
  const plan = useMemo(() => buildMyWorkPlan(workspace || {}), [workspace])

  if (organizationLoading) return <QueueState title="Loading My Work" message="Checking your organization access…" busy />
  if (selectionRequired || !activeOrganizationId) return <QueueState title="Choose an organization" message="My Work stays closed until an active organization is selected." />
  if (loading) return <QueueState title="Loading My Work" message="Loading your active-organization personal queues…" busy />
  if (error && !workspace) return <QueueState title="My Work could not be loaded" message={error} retry={loadWorkspace} />

  return (
    <div className="workspace-page workspace-container">
      <header className="border-b border-[var(--anka-line)] pb-5">
        <p className="workspace-eyebrow">Personal operating queue</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
          <div>{safeWorkshopReturn && <Link to={safeWorkshopReturn}>Return to Workshop</Link>}<h1 className="workspace-title">{activeTab === 'calendar' ? 'Calendar' : activeTab === 'recovery' ? 'Needs attention' : initialTab === 'calendar' ? 'My Work' : title}</h1><p className="mt-1 text-sm text-[var(--anka-muted)]">Personal readiness and supported actions across assignments, handoffs, exact-version review, and controlled release.</p></div>
          <div className="flex flex-wrap gap-3"><Metric label="Open assignments" value={readiness.projectTasks.total + readiness.engagementWorkItems.total} /><Metric label="Awaiting review" value={readiness.internalReviews.total} /><Metric label="Ready to release" value={readiness.controlledReleases.total} /></div>
        </div>
      </header>

      {error && <div role="status" className="mt-4 rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] px-4 py-3 text-sm text-[var(--anka-warning)]">The queue could not refresh. The last loaded organization-scoped results remain visible. {error}</div>}

      <nav aria-label="My work views" className="flex gap-1 overflow-x-auto border-b border-[var(--anka-line)] pt-4">
        {TABS.map(([id, label]) => <button type="button" key={id} aria-pressed={activeTab === id} onClick={() => setActiveTab(id)} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm ${activeTab === id ? 'border-[var(--anka-violet)] text-[var(--anka-ink)]' : 'border-transparent text-[var(--anka-muted)] hover:text-[var(--anka-ink)]'}`}>{label}</button>)}
      </nav>

      <main className="py-6">
        {activeTab === 'overview' && <ReadinessOverview readiness={readiness} plan={plan} />}
        {activeTab === 'assignments' && <AssignmentQueue rows={assignmentRows(workspace?.tasks, workspace?.workItems)} saving={saving} onTransition={(task, status) => mutate(`task-${task.id}`, () => delivery.transitionTask(task.id, status, task.completion_evidence || '', task.row_version, activeOrganizationId), `Project Task status ${labelize(status)}`)} />}

        {['calendar','recovery'].includes(activeTab) && <Schedule workspace={workspace || {}} recovery={activeTab === 'recovery'}
          month={searchParams.get('month')} onMonth={value => {
            const next = new URLSearchParams(searchParams)
            next.set('month',value)
            setSearchParams(next)
          }} onOpen={setActiveTab} />}
        {activeTab === 'handoffs' && <RequestQueue requests={workspace?.requests || []} />}
        {activeTab === 'deliverables' && <DeliverableQueue deliverables={workspace?.deliverables || []} saving={saving} onCreateVersion={item => { setVersionTarget(item); setVersionForm({ title: item.title, changeSummary: '', previewUrl: '', file: null, clientApprovalRequired: false }) }} onSubmitReview={openSubmission} />}
        {activeTab === 'review' && <ReviewQueue versions={workspace?.reviewVersions || []} onReview={setReviewTarget} />}
        {activeTab === 'release' && <ReleaseQueue versions={workspace?.releaseVersions || []} saving={saving} onConfirm={version => mutate(`confirm-${version.id}`, async () => { await delivery.confirmDeliverableProjectManager({ organizationId: activeOrganizationId, deliverableVersionId: version.id, expectedStateVersion: version.capabilities?.state_version, requestId: requestIdFor('confirm', version.id) }); clearRequestId('confirm', version.id) })} onRelease={version => mutate(`release-${version.id}`, async () => { await delivery.releaseDeliverableVersion({ organizationId: activeOrganizationId, deliverableVersionId: version.id, expectedStateVersion: version.capabilities?.state_version, clientApprovalRequired: version.client_approval_required, requestId: requestIdFor('release', version.id) }, user.id); clearRequestId('release', version.id) })} />}
      </main>

      {versionTarget && <Modal busy={Boolean(saving)} title={`Create a new version · ${versionTarget.title}`} onClose={() => setVersionTarget(null)}><form onSubmit={createVersion} className="space-y-4"><Field label="Version title"><input required className={INPUT} value={versionForm.title} onChange={event => setVersionForm({ ...versionForm, title: event.target.value })} /></Field><Field label="Change summary"><textarea className={INPUT} rows="3" value={versionForm.changeSummary} onChange={event => setVersionForm({ ...versionForm, changeSummary: event.target.value })} /></Field><Field label="Preview URL (optional)"><input type="url" className={INPUT} value={versionForm.previewUrl} onChange={event => setVersionForm({ ...versionForm, previewUrl: event.target.value })} /></Field><Field label="File (optional)"><input type="file" className={INPUT} onChange={event => setVersionForm({ ...versionForm, file: event.target.files?.[0] || null })} /></Field><label className="flex items-start gap-3 rounded-xl border border-[var(--anka-line)] p-3 text-sm"><input type="checkbox" className="mt-1" checked={versionForm.clientApprovalRequired} onChange={event => setVersionForm({ ...versionForm, clientApprovalRequired: event.target.checked })} /><span><span className="block font-medium">Require formal client approval before closure</span><span className="mt-1 block text-xs text-[var(--anka-muted)]">You can release this version first. Its first release locks this choice.</span></span></label><button disabled={Boolean(saving)} className="w-full rounded-xl workspace-button workspace-button-primary px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Save version</button></form></Modal>}

      {submissionTarget && <Modal busy={Boolean(saving)} title={`Assign reviewer · version ${submissionTarget.version_number}`} onClose={() => setSubmissionTarget(null)}><form onSubmit={submitForReview} className="space-y-4"><p className="text-sm text-[var(--anka-muted)]">Submission requires one eligible named reviewer. The version cannot be claimed from an open queue.</p><Field label="Internal reviewer"><select required className={INPUT} value={reviewerId} onChange={event => setReviewerId(event.target.value)}><option value="">Select a reviewer</option>{reviewerCandidates.map(candidate => <option key={candidate.user_id} value={candidate.user_id}>{candidate.full_name} · {labelize(candidate.role)}</option>)}</select></Field>{!reviewerCandidates.length && <p className="rounded-xl border border-[var(--anka-warning)] bg-[var(--anka-warning-soft)] p-3 text-sm text-[var(--anka-warning)]">No eligible non-self reviewer is currently available.</p>}<button disabled={Boolean(saving) || !reviewerId} className="w-full rounded-xl workspace-action-warning px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Assign and submit</button></form></Modal>}

      {reviewTarget && <Modal busy={Boolean(saving)} title={`Internal quality review · ${reviewTarget.title}`} onClose={() => setReviewTarget(null)}><form onSubmit={decideReview} className="space-y-4"><div className="space-y-2">{[['quality', 'Meets Anka Sphere quality standard'], ['brief', 'Matches the approved brief'], ['technical', 'Technically ready to share']].map(([key, label]) => <label key={key} className="flex items-center gap-3 rounded-xl border border-[var(--anka-line)] p-3 text-sm"><input type="checkbox" checked={reviewForm[key]} onChange={event => setReviewForm({ ...reviewForm, [key]: event.target.checked })} />{label}</label>)}</div><Field label="Decision"><select className={INPUT} value={reviewForm.decision} onChange={event => setReviewForm({ ...reviewForm, decision: event.target.value })}><option value="approved">Approve for client-ready stage</option><option value="changes_required">Changes required</option></select></Field><Field label="Review rationale"><textarea required className={INPUT} rows="4" value={reviewForm.rationale} onChange={event => setReviewForm({ ...reviewForm, rationale: event.target.value })} /></Field><button disabled={Boolean(saving) || (reviewForm.decision === 'approved' && (!reviewForm.quality || !reviewForm.brief || !reviewForm.technical))} className="w-full rounded-xl workspace-button workspace-button-primary px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Record human decision</button></form></Modal>}
    </div>
  )
}

function AssignmentQueue({ rows, saving, onTransition }) {
  return <Section title="Assignments" description="Your assigned work, ordered by deadline.">
    {rows.length ? rows.map(({kind, item}) =>
      <Card key={kind + ':' + item.id} title={<Link className="hover:text-[var(--anka-violet)]" to={workRecordPath(kind, item.id)}>{item.title}</Link>}
        context={item.projects?.name || 'Project'} status={item.status} meta={item.due_date ? 'Due ' + dateLabel(item.due_date) : 'No deadline'}>
        {item.description && <p className="mt-3 text-sm text-[var(--anka-muted)]">{item.description}</p>}
        {kind === WORK_RECORD_TYPES.PROJECT_TASK && <div className="mt-3 flex flex-wrap gap-2">
          {(TASK_TRANSITIONS[item.status] || []).map(status =>
            <button key={status} disabled={saving === 'task-' + item.id} onClick={() => onTransition(item, status)} className="workspace-button">Move to {labelize(status)}</button>)}
        </div>}
      </Card>) : <Empty text="No assignments." />}
  </Section>
}

function ReadinessOverview({ readiness, plan }) {
  const rows = [
    ['Assignments', Object.fromEntries(['total','blocked','overdue'].map(key =>
      [key, readiness.projectTasks[key] + readiness.engagementWorkItems[key]])), 'All assigned project work.'],
    ['Requests & handoffs', readiness.requests, 'Owned by you or requested by you.'],
    ['My deliverables', readiness.deliverables, 'Deliverables using the existing owner field.'],
  ]
  return <div className="w-full space-y-6"><section><div className="mb-4"><h2 className="text-lg font-semibold">What to do next</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">{plan.scope}. Next-up range: {plan.range}. Later and undated work remain visible.</p></div><div className="grid gap-3 lg:grid-cols-3"><NextActionGroup title="Overdue" rows={plan.overdue} tone="red" empty="Nothing overdue." /><NextActionGroup title={`Due in ${plan.horizonDays} days`} rows={plan.next} tone="purple" empty="Nothing due in this range." /><NextActionGroup title="Blocked" rows={plan.blocked} tone="amber" empty="Nothing blocked." /></div><div className="mt-3 workspace-card px-4 py-3 text-sm text-[var(--anka-muted)]">Beyond the next-up range: <span className="font-semibold text-[var(--anka-ink)]">{plan.later.length}</span> later-dated · <span className="font-semibold text-[var(--anka-ink)]">{plan.undated.length}</span> undated</div></section><section><div className="mb-4"><h2 className="text-lg font-semibold">Personal readiness</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">Each work system remains separately counted.</p></div><div className="grid gap-3 md:grid-cols-2">{rows.map(([title, item, note]) => <div key={title} className="workspace-card p-4"><div className="flex items-center justify-between gap-3"><p className="font-medium">{title}</p><span className="text-2xl font-semibold">{item.total}</span></div><p className="mt-2 text-xs text-[var(--anka-muted)]">{item.blocked || 0} blocked · {item.overdue || 0} overdue</p><p className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">{note}</p></div>)}</div><div className="mt-3 grid gap-3 md:grid-cols-2"><div className="workspace-card p-4"><p className="font-medium">Exact-version internal review</p><p className="mt-2 text-2xl font-semibold">{readiness.internalReviews.total}</p></div><div className="workspace-card p-4"><p className="font-medium">Controlled client release</p><p className="mt-2 text-2xl font-semibold">{readiness.controlledReleases.total}</p></div></div></section></div>
}

function NextActionGroup({ title, rows, tone, empty }) { const palette = tone === 'red' ? 'border-[var(--anka-danger)]' : tone === 'amber' ? 'border-[var(--anka-warning)]' : 'border-[var(--anka-violet)]'; return <section className={`rounded-2xl border ${palette} bg-[var(--anka-surface)] p-4`}><div className="flex items-center justify-between"><h3 className="font-semibold">{title}</h3><span className="rounded-full bg-[var(--anka-surface-raised)] px-2 py-0.5 text-xs">{rows.length}</span></div><div className="mt-3 space-y-2">{rows.length ? rows.slice(0, 5).map(item => <Link key={`${item.kind}-${item.id}`} to={item.path} className="block rounded-xl bg-[var(--anka-surface)] px-3 py-2 hover:bg-[var(--anka-surface-raised)]"><p className="truncate text-sm font-medium">{item.title}</p><p className="mt-1 text-[11px] text-[var(--anka-muted)]">{item.projectName} · {item.dueDate ? `Due ${dateLabel(item.dueDate)}` : 'No deadline'}</p></Link>) : <p className="py-4 text-center text-sm text-[var(--anka-muted)]">{empty}</p>}</div></section> }

function RequestQueue({ requests }) {
  return <Section title="Requests and handoffs" description="Incoming work and requests you created remain linked to the project.">{requests.length ? requests.map(item => <Card key={item.id} title={item.title} context={item.projects?.name || 'Project'} status={item.status} meta={`${labelize(item.request_type)} · Due ${dateLabel(item.required_by)}`}><p className="mt-3 text-sm text-[var(--anka-muted)]">{item.requested_output}</p></Card>) : <Empty text="No requests assigned or created by you." />}</Section>
}

function DeliverableQueue({ deliverables, saving, onCreateVersion, onSubmitReview }) {
  return <Section title="My deliverables" description="Save a version, then assign a reviewer before submitting it. Each saved version keeps its original contents.">{deliverables.length ? deliverables.map(item => <Card key={item.id} title={item.title} context={`${item.projects?.name || 'Project'} · ${item.workstreams?.name || 'Workstream'}`} status={item.status} meta={`Due ${dateLabel(item.due_date)}`}><div className="mt-3 space-y-2">{(item.deliverable_versions || []).sort((a, b) => b.version_number - a.version_number).map(version => <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--anka-surface)] px-3 py-2 text-xs"><span>Version {version.version_number} · {labelize(version.review_status)}</span>{version.capabilities?.can_submit && <button disabled={saving === `submit-${version.id}` || saving === `candidates-${version.id}`} onClick={() => onSubmitReview(version)} className="rounded-lg workspace-action-warning px-3 py-1.5 font-semibold disabled:opacity-50">Choose reviewer and submit</button>}</div>)}</div><button onClick={() => onCreateVersion(item)} className="mt-3 rounded-lg border border-[var(--anka-violet)] px-3 py-1.5 text-xs text-[var(--anka-violet)] hover:bg-[var(--anka-violet-soft)]">+ New version</button></Card>) : <Empty text="No deliverables assigned to you." />}</Section>
}

function ReviewQueue({ versions, onReview }) {
  return <Section title="Internal quality review" description="The reviewer assigned to this version can approve it or request changes.">{versions.length ? versions.map(version => <Card key={version.id} title={version.title} context={`${version.projects?.name || 'Project'} · ${version.deliverables?.title || 'Deliverable'}`} status={version.review_status} meta={`Version ${version.version_number}`}><p className="mt-3 text-sm text-[var(--anka-muted)]">{version.change_summary || 'No change summary provided.'}</p>{version.capabilities?.can_review ? <button onClick={() => onReview(version)} className="mt-3 rounded-lg workspace-button workspace-button-primary px-3 py-1.5 text-xs font-semibold">Open assigned review</button> : <p className="mt-3 text-xs text-[var(--anka-muted)]">Assigned to another eligible reviewer.</p>}</Card>) : <Empty text="Nothing is waiting for internal review." />}</Section>
}

function ReleaseQueue({ versions, saving, onConfirm, onRelease }) {
  return <Section title="Approved client-ready versions" description="Specialist review, exact-project PM confirmation, and release are separate server-governed decisions.">{versions.length ? versions.map(version => <Card key={version.id} title={version.title} context={`${version.projects?.name || 'Project'} · ${version.deliverables?.title || 'Deliverable'}`} status={version.review_status} meta={`Version ${version.version_number}`}>{version.capabilities?.can_confirm_pm && <button disabled={saving === `confirm-${version.id}`} onClick={() => onConfirm(version)} className="mt-3 rounded-lg border border-[var(--anka-warning)] px-3 py-1.5 text-xs font-semibold text-[var(--anka-warning)] disabled:opacity-40">Confirm project readiness</button>}{version.capabilities?.can_release ? <button disabled={saving === `release-${version.id}`} onClick={() => onRelease(version)} className="mt-3 rounded-lg workspace-action-success px-3 py-1.5 text-xs font-semibold disabled:opacity-40">Release to client portal</button> : <p className="mt-3 text-xs text-[var(--anka-muted)]">Release requires leadership authority.</p>}</Card>) : <Empty text="No approved versions are waiting for client release." />}</Section>
}

function Section({ title, description, children }) { return <section className="w-full"><div className="mb-4"><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 text-sm text-[var(--anka-muted)]">{description}</p></div><div className="space-y-3">{children}</div></section> }
function Card({ title, context, status, meta, children }) { return <article className="workspace-card p-4"><div className="flex flex-wrap justify-between gap-3"><div><p className="font-medium">{title}</p><p className="mt-1 text-xs text-[var(--anka-muted)]">{context} · {meta}</p></div><span className="h-fit rounded-full bg-[var(--anka-surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[var(--anka-ink)]">{labelize(status)}</span></div>{children}</article> }
function Empty({ text }) { return <div className="rounded-2xl border border-dashed border-[var(--anka-line)] py-16 text-center text-sm text-[var(--anka-muted)]">{text}</div> }
function Metric({ label, value }) { return <div className="min-w-24 rounded-xl border border-[var(--anka-line)] bg-[var(--anka-surface)] px-3 py-2"><p className="text-lg font-semibold">{value}</p><p className="text-[10px] uppercase tracking-wider text-[var(--anka-muted)]">{label}</p></div> }
function Field({ label, children }) { return <label><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--anka-muted)]">{label}</span>{children}</label> }
function Modal({ title, onClose, children, wide = false, busy = false }) { return <_WorkspaceDialog title={title} onClose={onClose} wide={wide} busy={busy}>{children}</_WorkspaceDialog> }
function QueueState({ title, message, busy, retry }) { return <div className="flex min-h-full items-center justify-center bg-[var(--anka-canvas)] px-4 py-16 text-[var(--anka-ink)]"><div className="w-full max-w-lg workspace-card p-8 text-center">{busy && <div className="mx-auto mb-5 h-8 w-8 animate-spin rounded-full border-b-2 border-[var(--anka-violet)]" />}<p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--anka-violet)]">Personal operating queue</p><h1 className="mt-2 text-xl font-semibold">{title}</h1><p className="mt-3 text-sm leading-6 text-[var(--anka-muted)]">{message}</p>{retry && <button type="button" onClick={retry} className="mt-6 rounded-xl workspace-button workspace-button-primary px-4 py-2 text-sm font-semibold">Try again</button>}</div></div> }

function Schedule({workspace, recovery, month, onMonth, onOpen}) {
  const today = new Date().toISOString().slice(0,10)
  const selected = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : today.slice(0,7)
  const rows = scheduleRows(workspace,today)
  const visible = rows.filter(row => recovery ? row.reason : row.day.startsWith(selected + '-'))
  const groups = new Map()
  for (const row of visible) {
    if (!groups.has(row.day)) groups.set(row.day,[])
    groups.get(row.day).push(row)
  }
  return <section className="s21-schedule space-y-4" aria-label={recovery ? 'Recovery' : 'Cross-project calendar'}>
    <header className="s21-strip">
      <div><h2>{recovery ? 'Blocked, overdue or returned' : 'Upcoming work across projects'}</h2>
        <p>Open assignments, requests and deliverables in your queues · {visible.length} shown · {rows.filter(r => !r.day).length} without a date</p>
      </div>
      {recovery ? <button className="workspace-button" onClick={()=>onOpen('review')}>Internal review</button> :
        <label>Month <input type="month" value={selected} onChange={e => onMonth(e.target.value)}/></label>}
    </header>
    {!visible.length && <p role="status">{recovery ? 'No current exceptions in these queues.' : 'No open work due this month.'}</p>}
    {[...groups].map(([day,items])=><section key={day} className="s21-table">
      <h3>{dateLabel(day)}</h3>
      {items.map(({item,kind,reason}) => {
        const queue = ['handoffs','deliverables'].includes(kind)
        return <article className="s21-row" key={kind+':'+item.id}>
          <div><strong>{item.title}</strong><small>{item.projects?.name || 'Project'} · {labelize(kind)}</small></div>
          <span className="s21-tag" data-attention={Boolean(reason)}>{reason && reason !== item.status?.replaceAll('_',' ') ? labelize(reason)+' · ' : ''}{labelize(item.status)}</span>
          {queue ? <button className="workspace-button" onClick={()=>onOpen(kind)}>{kind==='handoffs'?'Open requests':'My deliverables'}</button> :
            <Link className="s21-action" to={workRecordPath(kind,item.id)}>Open work</Link>}
        </article>
      })}
    </section>)}
    <button className="workspace-button" onClick={()=>onOpen('assignments')}>All assignments</button>
  </section>
}
