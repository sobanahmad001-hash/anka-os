import MyHR,{hrUrl} from './components/MyHR.jsx'
import SalesPeopleEntry from './components/SalesPeopleEntry.jsx'
import ManagerWorkspaceSwitch from './components/ManagerWorkspaceSwitch.jsx'
import Inquiry from './apps/SalesInquiry.jsx'
import {bridgePath} from './data/automaticBoardReturn.js'
import LivingProjectReference from './apps/LivingProjectReference.jsx'
import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Layout from './components/Layout'
import { featureFlags } from './config/featureFlags'

const Finance = lazy(() => import('./apps/finance/Finance.jsx'))
const SalesOnlyWorkspace = lazy(() => import('./apps/SalesOnlyWorkspace'))
const TeamWorkspace = lazy(() => import('./apps/TeamWorkspace.jsx'))
const SalesWorkspace = lazy(() => import('./apps/SalesWorkspace'))
const Login = lazy(() => import('./pages/Login'))
const HybridConsent = lazy(() => import('./pages/HybridConsent'))
const AuthCallback = lazy(() => import('./pages/AuthCallback'))
const AuthRecovery = lazy(() => import('./pages/AuthRecovery'))
const Settings = lazy(() => import('./apps/Settings'))
const WorkspaceHome = lazy(() => import('./apps/WorkspaceHome'))
const AgencyCommandCenter = lazy(() => import('./apps/AgencyCommandCenter'))
const UserManagement = lazy(() => import('./apps/UserManagement'))
const OperatingSpine = lazy(() => import('./apps/OperatingSpine'))
const PortfolioWorkspace = lazy(() => import('./apps/PortfolioWorkspace'))
const ProjectEngagementWorkspace = lazy(() => import('./apps/ProjectEngagementWorkspace'))
const ClientWorkspace = lazy(() => import('./apps/ClientWorkspace'))
const InternalWorkspace = lazy(() => import('./apps/InternalWorkspace'))
const DesignWorkshop = lazy(() => import('./apps/DesignWorkshop'))
const DesignSystems = lazy(() => import('./apps/DesignSystems'))
const MarketingStudio = lazy(() => import('./apps/MarketingStudio'))
const TechnicalSeoTracking = lazy(() => import('./apps/TechnicalSeoTracking'))
const ContentStudio = lazy(() => import('./apps/ContentStudio'))
const FigmaHandoff = lazy(() => import('./apps/FigmaHandoff'))
const ArtifactDetail = lazy(() => import('./apps/ArtifactDetail'))
const DepartmentWorkshop = lazy(() => import('./apps/DepartmentWorkshop'))
const MyWork = lazy(() => import('./apps/MyWork'))
const WorkItemDetail = lazy(() => import('./apps/WorkItemDetail'))
const AnkaSpherePortal = lazy(() => import('./apps/AnkaSpherePortal'))
const AnkaAssistant = lazy(() => import('./apps/AnkaAssistant'))
const LivingProductDocument = lazy(() => import('./apps/LivingProductDocument'))
const ReportsAndRecords = lazy(() => import('./apps/ReportsAndRecords'))
const ExternalEvents = lazy(() => import('./apps/ExternalEvents'))

function RouteFallback() {
  return (
    <div className="flex h-full min-h-48 items-center justify-center bg-slate-950 text-sm text-slate-400">
      Loading workspace…
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user, loading, signOut } = useAuth()
  const { pathname } = useLocation()
  
  if (loading) {
    return <div className="flex items-center justify-center h-screen">Loading...</div>
  }
  
  if (user?.app_metadata?.workspace_scope === 'finance') {
    return pathname === '/finance' ? <Finance key={user.id} /> : <Navigate to="/finance" replace />
  }
  if (pathname === '/finance') {
    return user ? <Finance key={user.id} /> : <Navigate to="/login?returnTo=/finance" replace />
  }
  if (user?.app_metadata?.workspace_scope === 'design') {
    if (pathname !== '/sphere/design') return <Navigate to="/sphere/design" replace />
    return <TeamWorkspace key={user.id} switcher={<ManagerWorkspaceSwitch user={user}/>}/>
  }
  if (user?.app_metadata?.workspace_scope === 'sales') {
    if (pathname !== '/sphere/sales') return <Navigate to="/sphere/sales" replace />
    return <main><header className="flex items-center justify-between p-4"><strong>Anka Sales</strong><MyHR><SalesPeopleEntry origin={hrUrl}/></MyHR><ManagerWorkspaceSwitch user={user}/><button onClick={signOut}>Sign out</button></header><SalesOnlyWorkspace /></main>
  }

  if (!user && pathname === '/sphere/sales') return <Navigate to="/login?returnTo=/sphere/sales" replace />
  const pluginLogin=window.parent!==window && window.location.pathname+window.location.search===bridgePath
  return user ? children : <Navigate to={pluginLogin?'/login?returnTo='+encodeURIComponent(bridgePath):'/login'} replace />
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route path="/finance" element={<ProtectedRoute />} />
      <Route path="/inquiry" element={<Inquiry />} />
      <Route path="/login" element={<Login />} />
      <Route path="/oauth/consent" element={<HybridConsent />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/recover" element={<AuthRecovery />} />
      
      <Route 
        path="/" 
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        {/* Default redirect */}
        <Route index element={<Navigate to="/sphere/workspace" replace />} />

        <Route path="sphere/sales" element={<SalesWorkspace />} />
        {/* ADMIN */}
        <Route path="admin" element={<AgencyCommandCenter />} />
        <Route path="admin/living-product-document" element={<LivingProductDocument />} />
        <Route path="users" element={<UserManagement />} />
        <Route path="settings" element={<Settings />} />

        {/* ANKA SPHERE */}
        <Route path="sphere/workspace" element={<WorkspaceHome />} />
        <Route path="sphere/portfolio" element={<PortfolioWorkspace />} />
        <Route path="sphere/workspace/projects/:projectId" element={<ProjectEngagementWorkspace />} />
        <Route path="sphere/workspace/projects/:projectId/document" element={<LivingProjectReference />} />
        <Route path="sphere/internal" element={<InternalWorkspace />} />
        <Route path="sphere/engagements" element={<OperatingSpine initialView="engagements" />} />
        <Route path="sphere/projects" element={<Navigate to="/sphere/portfolio" replace />} />
        <Route path="sphere/my-work" element={<MyWork />} />
        <Route path="sphere/work-calendar" element={<MyWork initialTab="calendar" title="Calendar" />} />
        <Route path="sphere/reviews" element={<MyWork initialTab="review" title="Reviews & Delivery" />} />
        <Route path="sphere/planning" element={<Navigate to="/sphere/events" replace />} />
        <Route path="sphere/workspace/items/:recordKind/:recordId" element={<WorkItemDetail />} />
        <Route path="sphere/content" element={<DepartmentWorkshop departmentId="content" key="content" />} />
        <Route path="sphere/content/studio" element={<ContentStudio />} />
        <Route path="sphere/quick-tasks" element={<Navigate to="/sphere/portfolio" replace />} />
        <Route path="sphere/content/requests/:requestId/figma-handoff" element={<FigmaHandoff />} />
        <Route path="sphere/artifacts/:artifactId" element={<ArtifactDetail />} />
        <Route path="sphere/design" element={<DepartmentWorkshop departmentId="design" key="design" />} />
        <Route path="sphere/design/workshop" element={<DesignWorkshop />} />
        <Route path="sphere/design/systems" element={<DesignSystems />} />
        <Route path="sphere/marketing" element={<DepartmentWorkshop departmentId="marketing" key="marketing" />} />
        <Route path="sphere/marketing/studio" element={<MarketingStudio />} />
        <Route path="sphere/marketing/seo" element={<TechnicalSeoTracking />} />
        <Route path="sphere/delivery" element={<DepartmentWorkshop departmentId="development" />} />
        <Route path="sphere/clients" element={<OperatingSpine initialView="clients" />} />
        <Route path="sphere/clients/:clientId" element={<ClientWorkspace />} />
        <Route path="sphere/portal" element={<AnkaSpherePortal />} />
        <Route path="sphere/reports" element={<ReportsAndRecords />} />
        <Route path="sphere/events" element={<ExternalEvents />} />
        <Route path="sphere/team-board" element={<Navigate to="/sphere/my-work" replace />} />
        <Route path="sphere/figma" element={<Navigate to="/sphere/design" replace />} />
        <Route path="sphere/assets" element={<Navigate to="/sphere/design" replace />} />
        <Route path="sphere/moodboard" element={<Navigate to="/sphere/design" replace />} />
        <Route path="sphere/design-reviews" element={<Navigate to="/sphere/design" replace />} />
        <Route path="sphere/wp-sites" element={<Navigate to="/sphere/delivery" replace />} />
        <Route path="sphere/deployments" element={<Navigate to="/sphere/delivery" replace />} />
        <Route path="sphere/performance" element={<Navigate to="/sphere/delivery" replace />} />
        <Route path="sphere/campaigns" element={<Navigate to="/sphere/marketing/studio" replace />} />
        <Route path="sphere/calendar" element={<Navigate to="/sphere/marketing" replace />} />
        <Route path="sphere/seo" element={<Navigate to="/sphere/marketing/seo" replace />} />

        {/* ANKA ASSISTANT */}
        <Route path="assistant" element={featureFlags.aiAssistance ? <AnkaAssistant /> : <Navigate to="/sphere/workspace" replace />} />

        <Route path="*" element={<Navigate to="/sphere/workspace" replace />} />
      </Route>
    </Routes>
    </Suspense>
  )
}
