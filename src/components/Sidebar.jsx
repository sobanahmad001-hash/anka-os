import {useExecutionNavigation} from '../config/executionNavigation.js'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useOrganization } from '../context/OrganizationContext'
import { environmentNav, getEnvironmentFromPath, isNavigationItemActive, visibleEnvironmentItems } from '../config/environmentNav'
import { featureFlags } from '../config/featureFlags'

export default function Sidebar({ collapsed = false, compact = false }) {
  const { user, profile } = useAuth()
  const { activeMembership } = useOrganization()
  const location = useLocation()
  const [showExecution]=useExecutionNavigation(user?.id, activeMembership)
  const activeEnvKey = getEnvironmentFromPath(location.pathname)
  const activeEnv = environmentNav.find((environment) => environment.key === activeEnvKey)
    || environmentNav.find((environment) => environment.key === 'sphere')
  const userDepartments = activeMembership?.departmentIds || [activeMembership?.departmentId].filter(Boolean)
  const allDepartments = ['system_owner', 'operations_admin', 'executive'].includes(activeMembership?.role)

  const visibleItems = visibleEnvironmentItems(activeEnv, {
    activeMembership,
    profileRole: profile?.role,
    showExecution,
    aiAssistance: featureFlags.aiAssistance,
    deliveryOnly: activeEnv?.key === 'sphere',
  })

  const departmentBadgeColors = {
    content: 'bg-amber-900/50 text-amber-300',
    design: 'bg-pink-900/50 text-pink-300',
    development: 'bg-blue-900/50 text-blue-300',
    marketing: 'bg-green-900/50 text-green-300',
  }

  return (
    <aside id="workspace-sidebar" aria-label="Workspace sidebar" className={`shell-sidebar ${compact ? 'shell-sidebar-compact' : ''} hidden min-h-0 w-60 shrink-0 flex-col overflow-y-auto border-r ${collapsed ? '' : 'md:flex'}`}>
      <div className="border-b shell-line px-5 py-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/20 bg-violet-500/10 text-violet-300">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="8" />
              <path d="M8.5 9.5 12 7l3.5 2.5v5L12 17l-3.5-2.5z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold shell-ink">{activeEnv.label}</div>
            <div className="mt-0.5 text-[11px] shell-muted">{activeEnv.description}</div>
          </div>
        </div>
        {activeEnv.key === 'sphere' && userDepartments.length > 0 && !allDepartments && (
          <div className="mt-4 flex flex-wrap gap-1">
            {userDepartments.map(userDept => <span key={userDept} className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${departmentBadgeColors[userDept] || 'bg-gray-700 shell-ink'}`}>
              {userDept} department
            </span>)}
          </div>
        )}
        {activeEnv.key === 'sphere' && allDepartments && (
          <div className="mt-4">
            <span className="inline-flex rounded-full border border-violet-500/20 bg-violet-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-violet-300">
              All departments
            </span>
          </div>
        )}
      </div>

       {activeMembership?.role === 'system_owner' && <Link className="mx-4 mt-3 rounded-lg border shell-line p-3 text-sm font-semibold shell-ink" to="/finance">Anka Finance</Link>}
      <nav aria-label="Workspace navigation" className="flex-1 p-3">
        <div className="space-y-1">
          {visibleItems.map((item) => {
            if (item.isHeader) {
              return (
                <div key={`header-${item.label}`} className="px-3 pb-1 pt-5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] shell-muted">
                    {item.label}
                  </p>
                </div>
              )
            }

            const isCurrent = isNavigationItemActive(item, location.pathname)
            return (
              <Link
                key={item.path}
                to={item.path}
                aria-label={compact ? item.label : undefined}
                title={compact ? item.label : undefined}
                aria-current={isCurrent ? 'page' : undefined}
                className={`group flex items-center gap-3 rounded-xl border px-3 py-2.5 text-[13px] font-medium transition-all ${
                    isCurrent
                      ? 'border-violet-500/20 bg-violet-500/10 text-violet-100 '
                      : 'border-transparent shell-muted hover:shell-line hover:bg-white/[0.035] hover:shell-ink'
                  }`}
              >
                <NavIcon path={item.path} />
                <span className="truncate">{item.label}</span>
              </Link>
            )
          })}
        </div>
      </nav>

      <div className="border-t shell-line p-4">
        <p className="text-[11px] leading-5 shell-muted">One system of record for delivery, review, and client visibility.</p>
      </div>
    </aside>
  )
}

function NavIcon({ path }) {
  const common = {
    width: 17,
    height: 17,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className: 'shrink-0 shell-muted transition-colors group-hover:text-violet-300',
  }

  if (path?.includes('workspace') || path?.includes('engagements') || path?.includes('projects')) return <svg {...common}><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg>
  if (path?.includes('internal')) return <svg {...common}><path d="M4 20h16M6 20V8l6-4 6 4v12M9 12h6M9 16h6"/></svg>
  if (path?.includes('my-work')) return <svg {...common}><path d="m5 12 4 4L19 6"/><path d="M19 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h7"/></svg>
  if (path?.includes('events')) return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="m9 16 2 2 4-5"/></svg>
  if (path?.includes('clients')) return <svg {...common}><path d="M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 20v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
  if (path?.includes('portal')) return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/></svg>
  if (path?.includes('reports')) return <svg {...common}><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg>
  if (path?.includes('assistant')) return <svg {...common}><path d="m12 3 1.4 3.6L17 8l-3.6 1.4L12 13l-1.4-3.6L7 8l3.6-1.4zM18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z"/></svg>
  if (path?.includes('settings')) return <svg {...common}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/></svg>
  return <svg {...common}><path d="M4 7h16M4 12h16M4 17h10"/></svg>
}
