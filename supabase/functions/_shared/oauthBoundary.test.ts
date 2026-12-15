import {rejectOAuthClients} from './oauthBoundary.ts'
const token=(claims:object)=>`header.${btoa(JSON.stringify(claims))}.signature`
Deno.test('OAuth identity cannot enter ordinary handlers; direct sessions retain existing verification',async()=>{
  let calls=0
  const guarded=rejectOAuthClients(()=>{calls++;return new Response(null,{status:204})})
  for(const claims of [{client_id:'client'},{role:'hybrid_mcp'}]){
    const response=await guarded(new Request('https://example.test',{headers:{Authorization:`Bearer ${token(claims)}`}}))
    if(response.status!==403)throw Error('OAuth boundary failed')
  }
  if(calls!==0)throw Error('Privileged handler was reached')
  await guarded(new Request('https://example.test',{headers:{Authorization:`Bearer ${token({role:'authenticated'})}`}}))
  if(Number(calls)!==1)throw Error('Direct session flow changed')
})


Deno.test('restricted POST is opt-in and cannot admit OAuth or stale design sessions', async()=>{
  let calls=0
  const ordinary=()=>{throw Error('Unexpected ordinary handler')}
  const route=rejectOAuthClients(ordinary,()=>{calls++;return new Response(null,{status:204})})
  const restricted={role:'anka_design_only',app_metadata:{workspace_scope:'design'}}
  const req=(claims:object,method='POST')=>new Request('https://example.test',{method,headers:{Authorization:'Bearer '+token(claims)}})
  for (const denied of [rejectOAuthClients(ordinary)(req(restricted)),route(req(restricted,'GET')),
    route(req({...restricted,client_id:'client'})),route(req({...restricted,role:'authenticated'})),
    route(req({role:'hybrid_mcp'}))]) {
    if((await denied).status!==403)throw Error('Expected rejection')
  }
  if((await route(req(restricted))).status!==204 || calls!==1)throw Error('Incorrect dispatch')
})
