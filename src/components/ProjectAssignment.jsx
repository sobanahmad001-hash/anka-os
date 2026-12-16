import {useRef, useState} from 'react'
import {planningRecord} from '../data/planningModel.js'
import {planningRepository} from '../data/planningRepository.js'
import {recordAssignmentCapabilities} from '../data/assignmentCapabilities.js'
import {useAssignmentCapabilities} from './useAssignmentCapabilities.js'
import {RecordEditor} from './ProjectPlanningPanel.jsx'

// Mount only for the selected record. Never use a page or service overlay as a task ID.
export default function ProjectAssignment({workspace, assignment, onRefresh}) {
  const {kind, source} = assignment
  const {organization_id: org, id} = workspace.project
  const {data, error} = useAssignmentCapabilities(org, id, source)
  const capability = recordAssignmentCapabilities(data, kind + 's', source)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  if (error) return <p role="alert">{error}</p>
  if (!data) return <p role="status">Checking access…</p>
  if (!capability.can_execute) return <p>Editing unavailable. Refresh to check the latest permissions and version.</p>
  async function save(changes) {
    if (lock.current || !capability.can_execute) return
    lock.current = true
    setBusy(true)
    setNotice('')
    try {
      if (kind === 'project_task') await planningRepository.updateProjectTask(org, source, changes)
      else await planningRepository.updateWorkItem(org, source, changes)
      await onRefresh()
    } catch (cause) {
      setNotice(cause.status === 409 ? 'This assignment changed. Refresh before editing again.' : cause.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return <div>
    {notice && <p role="alert">{notice}</p>}
    <RecordEditor record={planningRecord(kind, source)} workspace={workspace} capability={capability} disabled={busy} save={save}/>
  </div>
}
