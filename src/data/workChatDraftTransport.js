// Canonical JSON agrees with Python digest(..., sort_keys=True, ensure_ascii=False).
export const canonicalDraftCommand=value=>value&&typeof value==='object'&&!Array.isArray(value)
 ?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalDraftCommand(value[key])).join(',')+'}'
 :JSON.stringify(value)

export function createWorkChatDraftTransport({origin,auth,fetcher=fetch,signal,localFixture=false}){
 const url=new URL(origin)
 const loopback=localFixture&&url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)
 if((url.protocol!=='https:'&&!loopback)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Configured HTTPS broker origin required')
 async function invoke(action,scope,extra={}){
  signal?.throwIfAborted()
  const {data,error}=await auth.getSession()
  if(error||!data?.session?.access_token)throw Error('Sign in before using the draft action')
  const response=await fetcher(new URL('/work-chat/draft',url),{method:'POST',signal,credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,scope,...extra})})
  if(!response.ok)throw Error('Draft action unavailable. Retain the original request and check access.')
  const result=await response.json()
  signal?.throwIfAborted()
  return result
 }
 return {
  authorize:scope=>invoke('authorize',scope),
  read:scope=>invoke('read',scope),
  async save(proposal){
   const {organization_id,project_id,card_kind,card_id,request_id,expected_version,title,blocks,change_summary}=proposal
   const scope={organization_id,project_id,card_kind,card_id},command={request_id,expected_version,title,blocks,change_summary}
   const bytes=new TextEncoder().encode(canonicalDraftCommand({scope,...command}))
   const approved_command_sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
   return invoke('save',scope,{command,approved_command_sha256})
  },
 }
}
