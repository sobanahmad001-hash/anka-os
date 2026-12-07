import {useCallback, useState} from 'react'
import {Link} from 'react-router-dom'
import {websiteStaging} from '../data/websiteStagingClient.js'
import WebsiteStagingConnectionLink from './WebsiteStagingConnectionLink.jsx'

export default function ProjectWordPressSetup({project, engagementId, organizationId, actorId, membership, signal, initiallyOpen, onLockChange, canProvision = true}) {
  const [open, setOpen] = useState(initiallyOpen)
  const [visited, setVisited] = useState(initiallyOpen)
  const [linkLocked, setLinkLocked] = useState(false)
  const linkChanged = useCallback(value => { setLinkLocked(value); onLockChange?.(value) }, [onLockChange])
  function guardNavigation(event) { if (linkLocked) event.preventDefault() }
  const canManage = Boolean(actorId && organizationId === project.organization_id &&
    membership?.status === 'active' && ['system_owner', 'operations_admin'].includes(membership.role) && !project.archived_at)
  const scope = {organizationId, projectId: project.id, engagementId, actorId}

  return <details className="workspace-card p-4" open={open} onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) setVisited(true) }}>
    <summary className="cursor-pointer font-semibold">WordPress setup</summary>
    {visited && <div className="mt-3 space-y-3">
      <p>Connect WordPress for {project.name}.</p>
      <section className="space-y-2">
        <h3 className="font-semibold">Staging site</h3>
        {canManage ? <>
          <p>Use a verified WordPress connection assigned to Development.</p>
          {canProvision && <p>For a new site, an administrator stores the dedicated WordPress application password in the server secret store. In <Link onClick={guardNavigation} className="underline" to="/settings?configure=wordpress#connector-setup">WordPress connection settings</Link>, enter the HTTPS site URL, username and secret name, then test the connection.</p>}
          {engagementId ? <WebsiteStagingConnectionLink scope={scope} canLink signal={signal} repository={websiteStaging} onLockChange={linkChanged}/> : <p>Link an engagement to set up this project’s staging site.</p>}
        </> : <p>An active organization owner or operations administrator can link this project to a staging site.</p>}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Drafts on a live site</h3>
        <p>Live-site drafts use a dedicated draft-only receiver and an expiring grant for a specific Work card. An administrator verifies the site and grants access to that card.</p>
        <Link onClick={guardNavigation} className="underline" to={`/sphere/workspace/projects/${encodeURIComponent(project.id)}?tab=project-chat&channel=website&pipelineService=website`}>Open Website chat</Link>
      </section>
    </div>}
  </details>
}
