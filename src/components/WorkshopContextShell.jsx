import { Link } from 'react-router-dom'
import { navigationRecoveryMessage } from '../data/workshopNavigation.js'

const label = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase())

export default function WorkshopContextShell({
  navigation,
  validation,
  returnTarget,
  projectName,
  children,
  compact = false,
}) {
  if (navigation.status === 'empty') return children
  if (validation.status === 'loading') return <p role="status" className="workspace-card p-4">Opening the selected project…</p>

  const usable = Boolean(validation.context) && ['ready', 'stale'].includes(validation.status)
  const context = validation.context || navigation
  const projectChatTarget=usable&&validation.status==='ready'&&context.projectId?`/sphere/workspace/projects/${encodeURIComponent(context.projectId)}?tab=discussion`:null
  const projectChatLink=projectChatTarget?<Link to={projectChatTarget} className="workspace-button">Project Chat · progress & results</Link>:null
  const recordLabel = context.workRecord
    ? `${label(context.workRecord.kind)} / ${context.workRecord.id}`
    : 'No work record selected'
  const pointers = [
    context.output && `${label(context.output.kind)} / ${context.output.id}`,
    context.draft && `Draft ${label(context.draft.kind)} / ${context.draft.id}`,
  ].filter(Boolean)

  if (compact && usable) return <div className="design-navigation-shell">
    {(context.workRecord || pointers.length > 0) && <details className="design-navigation-reference">
      <summary>Work reference</summary>
      <p>{projectName || context.projectId || 'Workspace context'} · {recordLabel}</p>
      {pointers.length > 0 && <p>{pointers.join(' / ')}</p>}
      <Link to={returnTarget}>Back to work</Link>
    </details>}
    {validation.status === 'stale' && <p role="status" className="text-[var(--anka-warning)]">{navigationRecoveryMessage(validation.reason)}</p>}
    {projectChatLink}
    {children}
  </div>

  return (
    <div className="space-y-6">
      <aside aria-label="Workshop navigation context" aria-live="polite" className="ux-workshop-context rounded-2xl border p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--anka-info)]">Shared Workshop context</p>
            <p className="mt-1 truncate text-sm font-medium text-[var(--anka-ink)]">{projectName || context.projectId || 'Workspace context'}</p>
            <p className="mt-1 truncate text-xs text-[var(--anka-muted)]">{recordLabel}</p>
            {pointers.length > 0 && <p className="mt-1 truncate text-xs text-[var(--anka-muted)]">{pointers.join(' / ')}</p>}
            {validation.status === 'stale' && <p role="status" className="mt-2 text-sm text-[var(--anka-warning)]">{navigationRecoveryMessage(validation.reason)}</p>}
            {!usable && <p role="alert" className="mt-2 text-sm text-[var(--anka-warning)]">{navigationRecoveryMessage(validation.reason)}</p>}
          </div>
          <Link to={returnTarget} className="workspace-button shrink-0 focus:ring-2 focus:ring-[var(--anka-focus)]">Back to work</Link>
        </div>
      </aside>
      {projectChatLink}
      {usable ? children : (
        <section role="alert" className="rounded-2xl border border-dashed border-amber-500/30 px-6 py-14 text-center">
          <h2 className="font-semibold text-[var(--anka-warning)]">Workshop context not opened</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--anka-warning)]">Return to Workspace or choose currently available work. The active organization was not changed.</p>
        </section>
      )}
    </div>
  )
}
