export default function SalesCallOutcome({activity}) {
  if (activity?.kind !== 'Call') return null
  const outcome = activity.details?.rep_outcome
  const notes = activity.details?.rep_notes
  return <>
    {typeof outcome === 'string' && outcome && <span className="block">Outcome · {outcome}</span>}
    {typeof notes === 'string' && notes && <span className="block whitespace-pre-wrap">Notes · {notes}</span>}
  </>
}
