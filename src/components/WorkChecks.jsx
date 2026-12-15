import {checkWork} from '../data/teamAssistant.js'

export default function WorkChecks({form,record,kind}) {
  const warnings=checkWork(form,record,kind)
  return <details className="my-3 rounded-xl border border-current/15 p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Quality checks · {warnings.length
      ? warnings.length+' to review' : 'No automatic flags'}</summary>
    {warnings.length>0 && <ul className="my-2 list-disc space-y-1 pl-5">{warnings.map(item=><li key={item}>{item}</li>)}</ul>}
    <p className="mt-2 text-xs opacity-80">These checks run locally. Verify facts, brand fit, visuals and permissions before approval.</p>
  </details>
}
