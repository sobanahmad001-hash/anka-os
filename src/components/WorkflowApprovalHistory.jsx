export default function WorkflowApprovalHistory({
  rows, departments, version, published, busy, ownerId, ownerDepartments, onApprove,
}) {
  return <div className="mt-2 space-y-2 text-xs">
    {rows.length > 0 && <details>
      <summary className="cursor-pointer">Approval history · {rows.length}</summary>
      {rows.map(row => <p key={row.id} className="mt-1 break-words">
        {row.department_id} · {row.approval_basis === 'owner_no_active_head'
          ? 'Owner approval (no active department head)' : 'Department head approval'}
        {' · '}{new Date(row.approved_at).toLocaleString()} · <span className="break-all">{row.approved_by === ownerId ? 'You' : row.approved_by}</span>
      </p>)}
    </details>}
    {!published && ownerDepartments && departments.map(dept => {
      const prior = rows.some(row => row.approved_by === ownerId && row.department_id === dept && row.approval_basis === 'owner_no_active_head')
      if (!ownerDepartments.includes(dept)) return prior
        ? <p key={dept}>{dept} now requires a department head decision.</p> : null
      return <div key={dept} className="flex flex-wrap items-center gap-2">
        <span>{dept} has no active head.</span>
        {prior ? <span>Owner approval recorded</span>
          : <button type="button" disabled={busy} onClick={() => onApprove(dept)}
            className="workspace-button workspace-button-primary">Approve as owner · {dept} · v{version}</button>}
      </div>
    })}
  </div>
}
