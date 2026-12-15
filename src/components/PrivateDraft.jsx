function Values({value}){
  return <div className="max-h-56 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
    {value===null?'Cleared':typeof value==='string'?value:
      Object.entries(value).map(([name,text])=><p key={name}><strong>{name}</strong> {String(text??'')}</p>)}
  </div>
}
export default function PrivateDraft({draft}){
  const {message,other,keepLocal,restore,retry}=draft.remote
  return <div className="my-2 text-sm">
    <small role="status">{message}</small>
    {message.includes('unavailable')&&<button className="workspace-button" type="button" onClick={retry}>Retry backup</button>}
    {other&&<details className="p-3 rounded-lg workspace-action-warning">
      <summary>Compare private drafts</summary>
      <strong>This tab</strong><Values value={draft.value}/>
      <strong>Other session · {new Date(other.at).toLocaleString()}</strong><Values value={other.value}/>
      <div className="flex gap-2 flex-wrap my-2">
        <button type="button" className="workspace-button" onClick={keepLocal}>Keep this tab</button>
        <button type="button" className="workspace-button" onClick={restore}>Load other session</button>
      </div>
    </details>}
  </div>
}
