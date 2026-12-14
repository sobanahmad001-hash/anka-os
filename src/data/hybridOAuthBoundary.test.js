import test from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync,readFileSync,existsSync} from 'node:fs'

test('every ordinary Edge entrypoint installs the OAuth denial boundary',()=>{
  const root=new URL('../../supabase/functions/',import.meta.url)
  for(const directory of readdirSync(root)){
    if(directory==='hybrid-mcp')continue
    const path=new URL(`${directory}/index.ts`,root)
    if(!existsSync(path))continue
    const source=readFileSync(path,'utf8')
    // This manifest-pinned worker uses a machine secret for ticks, and every
    // manual action first calls a caller RPC rejected by the OAuth API guard.
    if(directory==='website-tracking'){
      assert.match(source,/website_tracking_machine_key/)
      for(const rpc of ['request_website_observation','configure_website_observations','configure_website_tracking','begin_project_reporting_verification'])assert.ok(source.includes(`user.rpc('${rpc}'`))
      continue
    }
    if(directory==='project-design-media'){
      assert.match(source,/Deno\.serve\(rejectOAuthClientsForProjectDesigner\(/)
      assert.match(source,/await admin\.auth\.getUser\(jwt\)/)
      assert.match(source,/!Object\.hasOwn\(claims, 'client_id'\)/)
      assert.match(source,/claims\.role === 'anka_design_only'/)
      assert.match(source,/if \(!projectClaims\(jwt, user\)\) return denied\(\)/)
      assert.match(source,/admin\.rpc\('project_designer_media', \{p_actor: actor, p_input: body\}\)/)
      continue
    }
    if(directory==='reporting-worker'){
      assert.match(source,/ANKA_REPORTING_WORKER_SECRET/)
      const endpoint=readFileSync(new URL('_shared/reportingWorkerEndpoint.js',root),'utf8')
      assert.match(endpoint,/reportingMachineAuthenticated\(request,machineSecret\(\)\)/)
      assert.match(endpoint,/await user\.rpc\(startName,startArgs\)/)
      assert.match(endpoint,/if\(error\)return json/)
      assert.ok(endpoint.indexOf('await user.rpc(startName,startArgs)')<endpoint.lastIndexOf('await getAdminClient()'))
      continue
    }
    if(/\bserve\(/.test(source))assert.match(source,/rejectOAuthClients/,directory)
  }
})
