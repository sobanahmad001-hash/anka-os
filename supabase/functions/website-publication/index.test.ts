import {assertEquals} from 'jsr:@std/assert@1.0.14'
import {handler,signedSeoAction} from './index.ts'
import {websiteNativeFixture} from '../../../tools/website-native-fixture.js'
import {buildWebsiteBlockSource} from '../_shared/websiteBlockBuild.js'
import {createStoredZip} from '../wordpress-export/theme.ts'
import {sha} from '../_shared/websiteStaging.js'
import {buildWebsitePublicationBundle} from '../_shared/websitePublicationBundle.js'

import {websiteNativeSnapshotChecksum} from '../_shared/websiteNativeDesign.js'

const id = (n: number) => 'a0000000-0000-4000-8000-' + String(n).padStart(12, '0')
const common = {organization_id: id(1), project_id: id(2), engagement_id: id(3)}
const origin = 'https://publication.example.test'
const identity = {protocol: 'anka-publication-v1', receiver_version: '1.0.0', environment: 'production', wordpress_version: '7.1.3', php_version: '8.3.33', compiler: 'anka-native-block-v1', base_url: origin, site_id: id(20), publication_enabled: true}
const connection = {id: id(21), base_url: origin, revision: '2026-10-29T10:00:00Z', username: 'synthetic-publisher', secret_name: 'ANKA_WORDPRESS_FIXTURE'}
const target = {id: id(22), connection_id: connection.id, connection_revision: connection.revision, site_id: identity.site_id, base_url: origin}
const request = (body: unknown) => new Request('https://edge.example.test/website-publication', {method: 'POST', headers: {Authorization: 'Bearer synthetic-fixture'}, body: JSON.stringify(body)})

async function fixture() {
  const manifest = await websiteNativeFixture(), native = await buildWebsiteBlockSource(manifest)
  const zip = createStoredZip(Object.entries(native.files).sort(([a], [b]) => a.localeCompare(b)).map(([name, content]) => ({name: native.directory + '/' + name, bytes: new TextEncoder().encode(content)})))
  const job = {id: id(23), artifact_sha256: await sha(zip), seo_verification: {file_hashes: native.file_hashes, package_bytes: zip.byteLength}}
  const qa = {receipt_id: id(24), artifact_version_id: id(25), run_id: id(26), page_id: manifest.scope.page_id, package_sha256: job.artifact_sha256, current: true}
  const release_approval = {id: id(27), artifact_version_id: qa.artifact_version_id, decision: 'approved', current: true}
  const sources = {site_version_id: manifest.sources.site_system.version_id, pages: [{page_id: manifest.scope.page_id, page_key: manifest.scope.page_key, path: 'home', job_id: job.id, package_sha256: job.artifact_sha256, source_review_sha256: 'c'.repeat(64), site_version_id: manifest.sources.site_system.version_id, qa, release_approval}], packages: [{page_id: manifest.scope.page_id, source: {manifest}, job}]}
  const bundle = await buildWebsitePublicationBundle(sources)
  const inventory = {site_id: identity.site_id, origin, environment: 'production', head: null, theme_sha256: bundle.theme.theme_sha256, complete: true, posts: []}
  const inspectedInventory = {...inventory, inventory_sha256: await websiteNativeSnapshotChecksum(inventory)}
  const calls: any[] = [], network: any[] = []
  let role = 'operations_admin', failSourcesAfterFirst = false, sourceReads = 0
  const admin = {rpc: async (name: string, args: any) => {
    calls.push({name, args})
    if (name === 'sphere_wordpress_dispatch') {
      assertEquals(args.p_actor,id(30))
      assertEquals(args.p_project,common.project_id)
      assertEquals(args.p_target,target.id)
      return {data:true,error:null}
    }
    if (name === 'get_website_publication_target') return {data: args.p_target_id ? {target, connection} : {connection}, error: null}
    if (name === 'bind_website_publication_target') return {data: target, error: null}
    if (name === 'record_website_publication_review') return {data: {id: id(33), created_at: '2026-10-29T10:00:00Z'}, error: null}
    if (name === 'get_website_publication_sources') {
      sourceReads++
      if (failSourcesAfterFirst && sourceReads > 1) return {data: null, error: {code: '42501', message: 'synthetic private authority detail'}}
      return {data: sources, error: null}
    }
    throw Error('Unexpected RPC')
  }}
  const dependencies = {
    resolveContext: (async () => ({organizationId: common.organization_id, projectId: common.project_id, engagementId: common.engagement_id, user: {id: id(30)}, membership: {member_kind: 'team', status: 'active', get role() {return role}}, admin})) as any,
    env: (key: string) => key === 'WEBSITE_PUBLICATION_ALLOWED_ORIGINS' ? JSON.stringify([origin]) : key === connection.secret_name ? 'synthetic-only-not-a-credential' : undefined,
    resolver: async () => ['8.8.8.8'],
    fetcher: (async (url: any, options: any) => {network.push({url: String(url), method: options.method}); return Response.json(String(url).endsWith('/inventory') ? {identity, inventory: inspectedInventory} : identity, {headers: {'Cache-Control': 'private, no-store'}})}) as typeof fetch,
  }
  const body = {action: 'review', ...common, target_id: target.id, request_id: id(32), pages: [{qa_receipt_id: qa.receipt_id, approval_id: release_approval.id, operation: 'create', post_id: null, expected_post_revision: null, expected_post_sha256: null}], theme_change: {mode: 'retain', expected_sha256: inventory.theme_sha256, sitewide_impact_acknowledged: false, affected_posts: []}}
  return {calls, network, dependencies, body, sources, bundle, inspectedInventory, setRole(value: string) {role = value}, revokeDuringReview() {failSourcesAfterFirst = true}}
}

Deno.test('review uses stored QA/approval sources and only GETs production inspection', async () => {
  const f = await fixture(), response = await handler(request(f.body), f.dependencies), result = await response.json()
  assertEquals(response.status, 200)
  assertEquals(result.data.executable, false)
  assertEquals(result.data.requires_live_target_approval, true)
  assertEquals(f.network.map(row => row.method), ['GET', 'GET'])
  assertEquals(f.calls.filter(row => row.name === 'get_website_publication_sources').length, 2)
  assertEquals(JSON.stringify(result).includes('secret_name'), false)
  assertEquals(JSON.stringify(result).includes('post_content'), false)
})
Deno.test('revocation during remote inspection rejects review without leaking database detail', async () => {
  const f = await fixture(); f.revokeDuringReview()
  const response = await handler(request(f.body), f.dependencies), result = await response.json()
  assertEquals(response.status, 403)
  assertEquals(result.executable, false)
  assertEquals(JSON.stringify(result).includes('private authority detail'), false)
})
Deno.test('non-owner and unsupported execution actions never reach a target or network', async () => {
  const f = await fixture(); f.setRole('contributor')
  assertEquals((await handler(request(f.body), f.dependencies)).status, 403)
  assertEquals((await handler(request({...f.body, action: 'publish'}), f.dependencies)).status, 400)
  assertEquals(f.calls.length, 0); assertEquals(f.network.length, 0)
})
Deno.test('production binding requires fresh exact inspection and explicit confirmation', async () => {
  const f = await fixture()
  const inspectionResponse = await handler(request({action: 'inspect', ...common, connection_id: connection.id}), f.dependencies)
  const inspected = (await inspectionResponse.json()).data
  const binding = {action: 'bind', ...common, connection_id: connection.id, inspection: inspected.inspection, inspection_sha256: inspected.inspection_sha256, confirmed: false, request_id: id(31)}
  assertEquals((await handler(request(binding), f.dependencies)).status, 400)
  assertEquals(f.calls.some(row => row.name === 'bind_website_publication_target'), false)
  const response = await handler(request({...binding, confirmed: true}), f.dependencies)
  assertEquals(response.status, 200)
  assertEquals((await response.json()).data.publication_authorized, false)
})

async function executableFixture() {
  const f=await fixture(), reviewed=(await (await handler(request(f.body),f.dependencies)).json()).data
  const ctx=await f.dependencies.resolveContext(request(f.body),{} as any),originalRpc=ctx.admin.rpc
  const review={id:reviewed.review_id,target_id:target.id,kind:'publication',snapshot:reviewed.snapshot,review_sha256:reviewed.review_sha256,source_selection:f.body.pages.map(p=>({qa_receipt_id:p.qa_receipt_id,approval_id:p.approval_id})),created_by:ctx.user.id,created_at:new Date(Date.now()-1000).toISOString()}
  const command={id:id(41),request_id:id(40),review_id:review.id,created_by:ctx.user.id,created_at:new Date().toISOString()}
  const unsigned={...f.inspectedInventory,head:command.request_id,posts:[{post_id:101,revision:102,path:'/home',sha256:'a'.repeat(64),managed_page_id:f.sources.pages[0].page_id,post_type:'page',post_status:'publish'}]}
  const {inventory_sha256:_hash,...snapshot}=unsigned
  const inventory={...snapshot,inventory_sha256:await websiteNativeSnapshotChecksum(snapshot)}
  const receipt={request_id:command.request_id,command_id:command.id,kind:'publication',status:'succeeded',review_sha256:review.review_sha256,head:command.request_id,backup_snapshot_sha256:'f'.repeat(64)}
  const state:{admitted:boolean;published:boolean;lost:boolean;saved:any}={admitted:false,published:false,lost:false,saved:null}
  ctx.admin.rpc=async(name:string,args:any)=>{
    if(name==='website_publication_phase'){f.calls.push({name,args});return {data:args.p_phase,error:null}}
    if(name==='start_website_publication_command'){f.calls.push({name,args});const created=!state.admitted;state.admitted=true;return{data:{created,command},error:null}}
    if(name==='get_website_publication_command'){f.calls.push({name,args});return{data:{command,review,target,result:state.saved},error:null}}
    if(name==='record_website_publication_result'){f.calls.push({name,args});state.saved={outcome:args.p_receipt.status,receipt:args.p_receipt,remote_state:args.p_remote_state,projection_status:'applied'};return{data:state.saved,error:null}}
    return originalRpc(name,args)
  }
  f.dependencies.fetcher=(async(url:any,options:any)=>{
    const path=String(url);f.network.push({url:path,method:options.method})
    if(options.method==='POST'){state.published=true;if(state.lost)throw Error('Synthetic lost reply');return Response.json(receipt,{headers:{'Cache-Control':'private, no-store'}})}
    return Response.json(path.includes('/requests/')?{identity,...receipt,state:{inventory}}:path.endsWith('/inventory')?{identity,inventory:state.published?inventory:f.inspectedInventory}:identity,{headers:{'Cache-Control':'private, no-store'}})
  }) as typeof fetch
  return{...f,state,command,review,publish:{action:'publish',...common,review_id:review.id,review_sha256:review.review_sha256,confirmed:true,request_id:command.request_id}}
}
Deno.test('only original owner can close a matching expired request and reopen a lost closure receipt without publishing',async()=>{
  const f=await executableFixture()
  const body={action:'close-expired',...common,request_id:f.command.request_id,confirmed:true}
  assertEquals((await handler(request(body),f.dependencies)).status,403)
  f.setRole('system_owner')
  assertEquals((await handler(request({...body,confirmed:false}),f.dependencies)).status,403)
  assertEquals((await handler(request(body),f.dependencies)).status,400)
  f.command.created_at=new Date(Date.now()-610000).toISOString()
  f.command.created_by=id(222)
  assertEquals((await handler(request(body),f.dependencies)).status,400)
  f.command.created_by=id(30)
  const transport:string[]=[]
  let proof:Record<string,unknown>|null=null
  f.dependencies.fetcher=(async(url:any,config:any)=>{
    const path=new URL(url).pathname
    transport.push(config.method+' '+path)
    if(path.endsWith('/close-expired')){
      const tuple=JSON.parse(config.body)
      assertEquals(tuple.inventory_sha256,f.inspectedInventory.inventory_sha256)
      assertEquals(tuple.request_id,f.command.request_id)
      assertEquals(tuple.project_id,common.project_id)
      assertEquals(Object.hasOwn(tuple,'bundle'),false)
      proof={status:'failed',request_id:tuple.request_id,command_id:tuple.command_id,kind:'publication',
        review_sha256:tuple.review_sha256,closure_sha256:await websiteNativeSnapshotChecksum(tuple),identity}
      throw Error('Synthetic interrupted response after closure')
    }
    return Response.json(path.endsWith('/identity')?identity:proof,{headers:{'Cache-Control':'private, no-store'}})
  }) as typeof fetch
  assertEquals((await handler(request(body),f.dependencies)).status,400)
  assertEquals(f.state.saved,null)
  const response=await handler(request({action:'recover',...common,request_id:f.command.request_id}),f.dependencies)
  const result=await response.json()
  assertEquals(result.data.phase,'closed_before_admission')
  assertEquals(result.data.status,'failed')
  assertEquals(f.state.saved.remote_state,null)
  assertEquals(transport.filter(s=>s.startsWith('POST')),['POST /wp-json/anka-publish/v1/requests/'+f.command.request_id+'/close-expired'])
})
Deno.test('explicit fresh command dispatches once and settles verified original proof',async()=>{
  const f=await executableFixture(),result=await (await handler(request(f.publish),f.dependencies)).json()
  assertEquals(result.data.status,'succeeded');assertEquals(f.network.filter(x=>x.method==='POST').length,1)
  assertEquals(f.calls.filter(x=>x.name==='website_publication_phase').map(x=>x.args.p_phase),['preflight','dispatch_boundary'])
  assertEquals(f.calls.filter(x=>x.name==='record_website_publication_result').length,1)
  const settled=f.calls.find(x=>x.name==='record_website_publication_result')
  assertEquals(settled.args.p_remote_state.inventory.head,f.publish.request_id)
  assertEquals(JSON.stringify(result).includes('post_content'),false)
})
Deno.test('lost receiver reply retains uncertainty and repeated original request only reads recovery',async()=>{
  const f=await executableFixture();f.state.lost=true
  assertEquals((await (await handler(request(f.publish),f.dependencies)).json()).data.status,'uncertain')
  assertEquals((await (await handler(request(f.publish),f.dependencies)).json()).data.status,'succeeded')
  assertEquals(f.network.filter(x=>x.method==='POST').length,1)
})
Deno.test('unchecked confirmation and revoked original sources never dispatch',async()=>{
  const f=await executableFixture()
  assertEquals((await handler(request({...f.publish,confirmed:false}),f.dependencies)).status,400)
  assertEquals(f.state.admitted,false)
  f.revokeDuringReview()
  assertEquals((await (await handler(request(f.publish),f.dependencies)).json()).data.status,'uncertain')
  assertEquals(f.network.some(x=>x.method==='POST'),false)
  assertEquals(f.calls.filter(x=>x.name==='website_publication_phase').map(x=>x.args.p_phase),['preflight'])
})

Deno.test('only the reviewed saved page version can change WordPress and verification checks its public HTML', async () => {
  const f = await fixture()
  const page = id(51), version = id(52), path = '/cctv-installation-birmingham', url = origin + path + '/'
  const fields = {title:'CCTV installation',description:null,canonical:null,indexing:null,schema:null,breadcrumbs:null}
  const stored = {page,url,draft:{id:version,version:1,url,fields},targets:[{id:target.id,engagement:common.engagement_id}]}
  const ctx = await f.dependencies.resolveContext(request(common),{})
  ctx.userClient = {rpc:async(name:string,args:any) => {
    assertEquals(name,'website_page_seo_changes'); assertEquals(args.p_page,page)
    return {data:stored,error:null}
  }}
  const {inventory_sha256:_original,...base} = f.inspectedInventory
  const snapshot = {...base,posts:[{post_id:42,revision:17,path,post_type:'page',post_status:'publish',managed_page_id:null,sha256:'a'.repeat(64)}]}
  const inventory = {...snapshot,inventory_sha256:await websiteNativeSnapshotChecksum(snapshot)}
  const before = {protocol:'anka-page-seo-v1',provider:'wordpress',post_id:42,site_id:identity.site_id,path,
    fields:{...fields,title:null},fingerprint:'c'.repeat(64),trail:[],page_id:null,version_id:null}
  let applied = false, writes = 0, publicTitle = 'Old title'
  const dependencies = {...f.dependencies,resolveContext:async()=>ctx,
    publicPageTransport:{
      pin:async()=> '8.8.8.8',
      read:async (u:URL)=>u.pathname==='/robots.txt' ? {status:404,text:'',type:'text/plain',location:''}
        : {status:200,text:'<html><head><title>'+publicTitle+'</title></head><body>CCTV</body></html>',type:'text/html',location:''}
    },
    fetcher:(async (address:any,options:any) => {
      const endpoint = new URL(address).pathname
      if (options.method==='POST') {
        assertEquals(endpoint,'/wp-json/anka-publish/v1/page-seo/42')
        const body = JSON.parse(options.body)
        assertEquals(body.fields,fields); assertEquals(body.page_id,page)
        assertEquals(body.version_id,version); assertEquals(body.expected,before.fingerprint)
        applied=true; writes++
      }
      const current = applied ? {...before,fields,page_id:page,version_id:version,fingerprint:'d'.repeat(64)} : before
      const data = endpoint.endsWith('/identity') ? identity : endpoint.endsWith('/inventory') ? {identity,inventory} : current
      return Response.json(data,{headers:{'Cache-Control':'private, no-store'}})
    }) as typeof fetch
  }
  const action = async (name:string,extra:Record<string,unknown>={}) => {
    const response = await handler(request({action:name,...common,page_id:page,version_id:version,target_id:target.id,...extra}),dependencies)
    return {status:response.status,...await response.json()}
  }
  const reviewed = await action('seo-review')
  assertEquals(reviewed.status,200); assertEquals(reviewed.data.applied,false)
  assertEquals((await action('seo-publish',{fingerprint:'f'.repeat(64),confirmed:true})).status,400)
  assertEquals((await action('seo-publish',{fingerprint:before.fingerprint,confirmed:false})).status,400)
  assertEquals(writes,0)
  const published = await action('seo-publish',{fingerprint:before.fingerprint,confirmed:true})
  assertEquals(published.data.applied,true); assertEquals(published.data.verification.state,'different')
  assertEquals(published.data.verification.mismatches,['title'])
  publicTitle = fields.title
  assertEquals((await action('seo-verify')).data.verification.state,'verified')
  assertEquals((await action('seo-publish',{fingerprint:before.fingerprint,confirmed:true})).data.verification.state,'verified')
  stored.draft.id = id(53)
  assertEquals((await action('seo-verify')).status,400); assertEquals(writes,1)
})

Deno.test('pairing exchanges only the owner-approved project consent, checks receiver identity and returns the binding', async () => {
  const f = await fixture(), ctx = await f.dependencies.resolveContext(request(common),{})
  const args = {action:'pair',...common,base_url:origin,code:'a'.repeat(64),verifier:'b'.repeat(64)}
  const username = 'anka_pair_'+'c'.repeat(32), password = 'V'.repeat(24)
  const keys = await crypto.subtle.generateKey('Ed25519',true,['sign','verify']) as CryptoKeyPair
  const signingJwk = await crypto.subtle.exportKey('jwk',keys.privateKey)
  const bound = {project_id:common.project_id,base_url:origin,site_id:identity.site_id,connection_id:connection.id}
  let saves = 0, exchanges = 0
  ctx.admin = {rpc:async (name:string,p:any)=>{
    if(name==='get_website_publication_workspace') return {data:{},error:null}
    assertEquals(name,'save_project_wordpress_publication'); assertEquals(p.p_project_id,common.project_id)
    assertEquals(p.p_identity,identity); assertEquals(p.p_username,username); assertEquals(p.p_password,password)
    saves++; return {data:bound,error:null}
  }}
  const dependencies = {...f.dependencies,resolveContext:async()=>ctx,
    env:(name:string)=>name==='WORDPRESS_PAIRING_SIGNING_JWK'?JSON.stringify(signingJwk):f.dependencies.env(name),
    fetcher:(async(address:any,opts:any)=>{
    if(String(address).endsWith('/exchange')){
      assertEquals(String(address),origin+'/wp-json/anka-pair/v1/exchange')
      assertEquals(opts.method,'POST');assertEquals(opts.redirect,'error')
      const timestamp = opts.headers['X-Anka-Pairing-Time']
      assertEquals(Math.abs(Math.floor(Date.now()/1000)-Number(timestamp))<=60,true)
      const message = ['anka-pair-v1',timestamp,origin,opts.body].join('\n')
      const signature = Uint8Array.from(atob(opts.headers['X-Anka-Pairing-Signature']),char=>char.charCodeAt(0))
      assertEquals(await crypto.subtle.verify('Ed25519',keys.publicKey,signature,new TextEncoder().encode(message)),true)
      assertEquals(JSON.parse(opts.body),{project_id:common.project_id,code:args.code,verifier:args.verifier,mode:'production'})
      exchanges++
      return Response.json({project_id:common.project_id,mode:'production',base_url:origin,username,application_password:password})
    }
    assertEquals(opts.headers.Authorization,'Basic '+btoa(username+':'+password))
    assertEquals(String(address),origin+'/wp-json/anka-publish/v1/identity')
    return Response.json(identity,{headers:{'Cache-Control':'private, no-store'}})
  }) as typeof fetch}
  f.setRole('contributor')
  assertEquals((await handler(request(args),dependencies)).status,403)
  assertEquals(exchanges,0)
  f.setRole('operations_admin')
  const response = await handler(request(args),dependencies)
  const result = await response.json()
  assertEquals(response.status,200,JSON.stringify({result,exchanges,saves})); assertEquals(result,{data:bound})
  assertEquals(exchanges,1); assertEquals(saves,1)
  assertEquals(JSON.stringify(result).includes(password),false); assertEquals(JSON.stringify(result).includes(signingJwk.d!),false)
})

Deno.test('destination grant revoked after reservation prevents the WordPress write', async () => {
  const f=await executableFixture()
  const ctx=await f.dependencies.resolveContext(request(f.publish),{} as any)
  const original=ctx.admin.rpc
  let denied=false
  ctx.admin.rpc=async (name:string,args:any)=>{
    if(name==='sphere_wordpress_dispatch'){
      denied=true
      return {data:null,error:{code:'42501'}}
    }
    return original(name,args)
  }
  const result=await (await handler(request(f.publish),f.dependencies)).json()
  assertEquals(denied,true)
  assertEquals(result.data.status,'uncertain')
  assertEquals(f.state.published,false)
})

Deno.test('signed private-draft evidence enables only post-publication SEO operations on the observed public page',()=>{
  const s={state:'verification',evidence:{qa:{method:'signed_wordpress_draft'}},signed_seo_post:{post_id:77,managed_page_id:id(50),sha256:'b'.repeat(64)}}
  for(const action of ['seo-review','seo-verify','seo-publish'])assertEquals(signedSeoAction(s,action),true)
  for(const action of ['inventory','review','publish','recover'])assertEquals(signedSeoAction(s,action),false)
  for(const state of ['hold','client','release','reconcile'])assertEquals(signedSeoAction({...s,state},'seo-publish'),false)
  assertEquals(signedSeoAction({...s,signed_seo_post:null},'seo-verify'),false)
})

Deno.test('restricted site requests cannot use general operations or change target', async()=>{
  const f=await fixture()
  const site={target:target.id,page:id(50),package:'a'.repeat(64)}
  const restricted={...f.dependencies,restricted:true}
  assertEquals((await handler(request({action:'workspace',...common}),restricted)).status,403)
  assertEquals((await handler(request({action:'pair',...common,sphere:site}),restricted)).status,403)
  assertEquals((await handler(request({action:'inventory',...common,sphere:site,target_id:id(80)}),restricted)).status,403)
  assertEquals((await handler(request({...f.body,sphere:site}),restricted)).status,403)
  assertEquals(f.network.length,0)
  assertEquals(f.calls.length,0)
})
