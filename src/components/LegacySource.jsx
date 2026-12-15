export default function LegacySource({row}) {
  const {card}=row
  return <section className="workspace-card mt-4 p-4 space-y-3" aria-label="Source reconciliation">
    <h2>Existing work · Read only</h2>
    <p>This {card.department} record has no matching production card. Check its original assignment and links before planning more work.</p>
    <dl className="space-y-2">
      <div><dt>Source</dt><dd>{card.kind.replaceAll('_',' ')} · {card.id}</dd></div>
      <div><dt>Assigned to</dt><dd>{card.owner_name||'No visible owner'}</dd></div>
      {card.parent_id&&<div><dt>Parent work item</dt><dd>{card.parent_id}</dd></div>}
      {(card.page_key||card.page_path)&&<div><dt>Linked page</dt><dd>{card.page_key} {card.page_path}</dd></div>}
      {card.dependency&&<div><dt>Waiting for</dt><dd>{card.dependency.title} · {card.dependency.owner}</dd></div>}
    </dl>
  </section>
}
