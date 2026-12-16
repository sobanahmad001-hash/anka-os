import DeliveryDesk from './DeliveryDesk.jsx'
import {Link} from 'react-router-dom'
import ProjectWordPressSetup from './ProjectWordPressSetup.jsx'
import {SearchConsoleSettings} from './SearchConsole.jsx'
import ProjectFigma from './ProjectFigma.jsx'
import ProjectMarketingConnection from './ProjectMarketingConnection.jsx'
import {WebsiteTrackingSettings} from './WebsiteTracking.jsx'

// Credential provisioning currently uses this organization in the existing
// integration-gateway and google-oauth services. Project reads stay scoped.
export const websiteCredentialOrganizationId = '8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'

export default function WebsiteConnectors({workspace, organizationId, actorId, membership, signal, onLockChange, initiallyOpenWordPress = false}) {
  const {project, engagement} = workspace
  if (!actorId || !organizationId || organizationId !== project.organization_id || signal?.aborted) {
    return <p role="status">Website connections are unavailable for this project session.</p>
  }
  const scopeKey = [organizationId,project.id,actorId,membership?.role,membership?.status].join(':')
  const projectPath = '/sphere/workspace/projects/' + encodeURIComponent(project.id)
  const canProvision = organizationId === websiteCredentialOrganizationId
  const googleReturn = projectPath + '?tab=overview&settingsView=connectors&connector=gsc'
  // OrganizationContext supplies only verified, active team memberships.
  const canChange = Boolean(membership?.id && membership.organizationId === organizationId &&
    membership.organization?.id === organizationId && membership.organization.status === 'active' && !project.archived_at)
  const googleLeader = canChange && ['system_owner','operations_admin','executive'].includes(membership?.role)
  const openGoogle = typeof window !== 'undefined' &&
    (new URLSearchParams(window.location.search).get('provider') === 'google_search_console' || new URLSearchParams(window.location.search).get('connector') === 'gsc')

  return <section key={scopeKey} aria-label="Project connections" className="space-y-3">
    <h2 className="text-xl font-semibold">Project connections</h2>
    {canChange&&['system_owner','operations_admin'].includes(membership?.role)&&<DeliveryDesk owner id={project.id} name={project.name} actor={actorId}/>}
    <ProjectWordPressSetup project={project} engagementId={engagement?.id} organizationId={organizationId} actorId={actorId}
      membership={canChange ? {...membership, status:'active', member_kind:'team'} : null} signal={signal} initiallyOpen={initiallyOpenWordPress} onLockChange={onLockChange} canProvision={canProvision}/>
    <SearchConsoleSettings workspace={workspace} actorId={actorId} returnPath={googleReturn} initiallyOpen={openGoogle}
      canConnect={canProvision && googleLeader}
      canChange={googleLeader} showBinding>
      <Link className="underline" to={projectPath+'?tab=website-work&websiteView=pages&pipelineService=website'}>View search performance on page cards</Link>
      {googleLeader && <details><summary>Daily search tracking</summary><WebsiteTrackingSettings project={project}/></details>}
    </SearchConsoleSettings>
    <section className="workspace-card p-3 space-y-2" aria-label="Optional Figma source">
      <h3 className="font-semibold">Figma design source</h3>
      {canChange ? <ProjectFigma admin={['system_owner','operations_admin'].includes(membership?.role)} project={project} initiallyOpen={typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('connector')==='figma'}/> : <p>Project changes are unavailable.</p>}
    </section>
    {canChange&&<ProjectMarketingConnection project={project} signal={signal}
      initiallyOpen={typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('connector')==='facebook'}/>}
  </section>
}
