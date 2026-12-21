import { useOrganization } from '../context/OrganizationContext.jsx'
import { lazy, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Header from './Header'
import Sidebar from './Sidebar'
import AssistantFloat from './AssistantFloat'
import { useAuth } from '../context/AuthContext'
import { useExecutionNavigation } from '../config/executionNavigation.js'
import OrganizationGate from './OrganizationGate'
import './workspaceShell.css'
import './osDeliveryPresentation.css'

import {ownerHome} from '../data/ownerWorkshop.js'
const OwnerWorkshop=lazy(()=>import('../apps/OwnerWorkshop.jsx'))

export default function Layout() {
  const { activeMembership,activeOrganizationId,scopeRevision } = useOrganization()
  const { user } = useAuth()
  const [showExecution] = useExecutionNavigation(user?.id, activeMembership)
  const { pathname,search } = useLocation()
  const owner=ownerHome(activeMembership,activeOrganizationId,pathname,search)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  return (
    <div data-sphere={!owner&&pathname.startsWith('/sphere/') && !pathname.startsWith('/sphere/sales') ? "v21" : undefined} className="anka-shell flex h-screen flex-col overflow-hidden">
      {!owner&&<><a className="shell-skip-link" href="#main-workspace">Skip to workspace</a>
      <Header sidebarCollapsed={sidebarCollapsed} onToggleSidebar={() => setSidebarCollapsed(value => !value)} /></>}
      <OrganizationGate>
        {owner?<OwnerWorkshop key={[user.id,activeOrganizationId,scopeRevision].join('/')} />:<>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar collapsed={sidebarCollapsed} compact={['/sphere/design', '/sphere/content'].includes(pathname)} />
          <main id="main-workspace" className="anka-workspace relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain" tabIndex="-1">
            <Outlet />
          </main>
        </div>
        {showExecution && (!pathname.startsWith('/sphere/')||pathname.startsWith('/sphere/sales')) && <AssistantFloat />}
        </>}
      </OrganizationGate>
    </div>
  )
}
