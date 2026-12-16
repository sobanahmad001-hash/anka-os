// deno-lint-ignore-file no-import-prefix
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {namedKey} from '../_shared/googleOAuthTokens.ts'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {resolveServerOrganizationContext} from '../_shared/serverOrganizationContext.ts'
import {uuid} from '../_shared/websiteStagingContracts.js'
import {createPublicationInspection} from '../_shared/websitePublicationInspection.js'
import {buildWebsitePublicationBundle} from '../_shared/websitePublicationBundle.js'
import {reviewWebsitePublication, reviewWebsiteRollback} from '../_shared/websitePublicationReview.js'
import {publicationCommand, rollbackCommand, verifyPublicationReceipt} from '../_shared/websitePublicationCommand.js'
import {expiredPublicationTuple} from '../_shared/expiredPublication.js'
import {websiteNativeSnapshotChecksum} from '../_shared/websiteNativeDesign.js'
import {designPublicationService} from '../_shared/websiteDesignPublicationService.ts'
import {figmaSiteCandidate} from '../_shared/figmaSiteTheme.js'
import {selectSeoPost, reviewSeoObservation, readSeoMarkup} from '../_shared/pageSeoPublication.js'
import {observeTrackedPage} from '../_shared/observeTrackedPage.ts'
import {pinSite, readPinned} from '../website-discovery/publicSite.ts'
import {exchangeWordPressPair} from '../_shared/wordpressPairing.ts'

type Json = Record<string, any>
const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS'}
const reply = (data: Json, status = 200) => new Response(JSON.stringify(data), {status, headers: {...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store'}})
function exact(value: Json, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw Error('Exact publication request fields required')
}
async function rpc(admin: any, name: string, args: Json) {
  const {data, error} = await admin.rpc(name, args)
  if (error) throw Object.assign(Error('Publication access or current source verification failed'), {status: error.code === '42501' ? 403 : 409})
  return data
}
const realEnv = (name: string) => Deno.env.get(name)
const resolveHost = async (host: string) => {
  const signal=AbortSignal.timeout(4000)
  const answers = await Promise.allSettled([Deno.resolveDns(host, 'A',{signal}), Deno.resolveDns(host, 'AAAA',{signal})])
  signal.throwIfAborted()
  return answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : [])
}

// A restricted team session cannot read raw engagements or connection tables.
// Resolve it through the existing team RPC. Every service operation revalidates
// the actor, project, single page package and destination in the database.
async function siteManager(req:Request, body:Json) {
  const deny=()=>Object.assign(Error('Review access, staging and the current site authorization.'),{status:403})
  const auth=req.headers.get('Authorization')||''
  if(!auth.startsWith('Bearer '))throw deny()
  const url=Deno.env.get('SUPABASE_URL')||''
  const userClient=createClient(url,namedKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY'),{
    global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}})
  const {data:{user},error}=await userClient.auth.getUser()
  if(error||!user)throw deny()
  const key=body.sphere
  const read=async()=>{
    const {data:s,error:issue}=await userClient.rpc('sphere_delivery_evidence',{p_project:body.project_id,p_kind:'page',p_card:key.page})
    if(issue||!s||s.granted!==true||s.manager!==true||s.hold!==false||s.approved!==true||s.client!==false||
      !s.evidence?.authorize?.id||(!s.evidence?.qa?.preview?.digest&&!signedSeoAction(s,body.action))||s.seo_matches!==true||
      s.organization_id!==body.organization_id||s.project_id!==body.project_id||s.engagement_id!==body.engagement_id||
      s.page_id!==key.page||s.target!==key.target||s.package!==key.package||
      (body.target_id&&body.target_id!==s.target)||(body.page_id&&body.page_id!==s.page_id)||
      (body.version_id&&body.version_id!==s.seo))throw deny()
    return s
  }
  const state=await read()
  const service=createClient(url,namedKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY'),{
    auth:{persistSession:false,autoRefreshToken:false}})
  const admin={rpc:async(name:string,args:Json)=>{
    if(name==='website_publication_phase'){
      await read()
      if(args.p_actor_id!==user.id || args.p_project_id!==state.project_id ||
        !['read','preflight','dispatch_boundary'].includes(args.p_phase))throw deny()
      const permitted=await service.rpc('sphere_website_manager_command',{p_project:state.project_id,p_page:key.page,
        p_target:key.target,p_actor:user.id,p_package:key.package,p_operation:'get_website_publication_command',p_args:args})
      if(permitted.error || permitted.data?.command?.created_by!==user.id)throw deny()
      return await service.rpc(name,args)
    }
    if(name==='sphere_wordpress_dispatch'){
      await read()
      if(args.p_project!==state.project_id||args.p_actor!==user.id||args.p_target!==state.target)throw deny()
      return await service.rpc(name,args)
    }
    return await service.rpc('sphere_website_manager_command',{
      p_project:state.project_id,p_page:key.page,p_target:key.target,p_actor:user.id,p_package:key.package,p_operation:name,p_args:args})
  }}
  return {state,read,admin,userClient,user,organizationId:body.organization_id,projectId:body.project_id,engagementId:body.engagement_id,
    membership:{member_kind:'team',status:'active',role:'contributor'}}
}

export function signedSeoAction(s:Json,action:string) {
  return ['seo-review','seo-publish','seo-verify'].includes(action)
    && ['verification','verified'].includes(s.state) && s.evidence?.qa?.method==='signed_wordpress_draft'
    && Number.isSafeInteger(s.signed_seo_post?.post_id) && s.signed_seo_post.post_id>0
    && uuid(s.signed_seo_post?.managed_page_id) && /^[a-f0-9]{64}$/.test(s.signed_seo_post?.sha256||'')
}

export function checkManagerAction(body:Json) {
  exact(body.sphere,['page','target','package'])
  if(!['inventory','review','publish','recover','seo-review','seo-publish','seo-verify'].includes(body.action)
     ||!uuid(body.sphere.page)||!uuid(body.sphere.target)||!/^[0-9a-f]{64}$/.test(body.sphere.package)
     ||(body.target_id&&body.target_id!==body.sphere.target)||(body.page_id&&body.page_id!==body.sphere.page)
     ||(body.action==='review'&&(!Array.isArray(body.pages)||body.pages.length!==1||body.pages[0]?.operation!=='replace')))
    throw Object.assign(Error('Only the exact authorized page can be reviewed or released.'),{status:403})
}

// Fixed explicit operations; only a newly admitted original command may dispatch.
export async function handler(req: Request, dependencies: {restricted?:boolean; resolveContext?: typeof resolveServerOrganizationContext; env?: (key: string) => string | undefined; resolver?: (host: string) => Promise<string[]>; fetcher?: typeof fetch; publicPageTransport?: {pin:typeof pinSite;read:typeof readPinned}} = {}) {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: cors})
  if (req.method !== 'POST') return reply({error: 'Method not allowed'}, 405)
  try {
    const stream = req.body?.getReader(); if (!stream) throw Error('Publication request required')
    const chunks: Uint8Array[] = []; let size = 0
    for (;;) {
      const part = await stream.read(); if (part.done) break
      size += part.value.byteLength
      if (size > 1048576) {await stream.cancel(); return reply({error: 'Publication request exceeds its bound'}, 413)}
      chunks.push(part.value)
    }
    const bytes = new Uint8Array(size); let offset = 0
    for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength}
    const body = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
    const fields: Record<string, string[]> = {workspace: [], inventory: ['target_id'], inspect: ['connection_id'], bind: ['connection_id', 'inspection', 'inspection_sha256', 'confirmed', 'request_id'], review: ['target_id', 'pages', 'theme_change', 'request_id'], 'review-rollback': ['publication_request_id', 'theme_change', 'request_id'], publish: ['review_id', 'review_sha256', 'confirmed', 'request_id'], rollback: ['review_id', 'review_sha256', 'confirmed', 'request_id'], recover: ['request_id']}
    Object.assign(fields,{'design-status':['page_id','reply_id'],'prepare-design':['page_id','reply_id','approval_id','target_id','request_id'],'accept-design-qa':['source_id','request_id','desktop','mobile','evidence'],'approve-design-publication':['qa_id','request_id','confirmed']})
    fields['prepare-figma']=fields['prepare-design']
    fields['close-expired']=['request_id','confirmed']
    fields['preview-figma-theme']=['page_id','reply_id','approval_id','target_id']
    if(body.action==='review'&&Object.hasOwn(body,'theme_preview'))fields.review.push('theme_preview')
    Object.assign(fields, {'seo-review':['page_id','version_id','target_id'],
      pair:['base_url','code','verifier'],
      'seo-publish':['page_id','version_id','target_id','fingerprint','confirmed'],
      'seo-verify':['page_id','version_id','target_id']})
    if (!fields[body?.action]) throw Error('Unsupported publication action; live execution is unavailable')
    const scoped=Object.hasOwn(body,'sphere')
    if(dependencies.restricted&&!scoped)return reply({error:'Use the site controls on the authorized assignment.'},403)
    if(scoped){checkManagerAction(body);fields[body.action].push('sphere')}
    exact(body, ['action', 'organization_id', 'project_id', 'engagement_id', ...fields[body.action]])
    for (const key of ['organization_id', 'project_id', 'engagement_id', ...fields[body.action].filter(key => key.endsWith('_id'))]) if (!uuid(body[key])) throw Error('Exact publication identities required')
    const manager=scoped?await siteManager(req,body):null
    const ctx = manager || await (dependencies.resolveContext || resolveServerOrganizationContext)(req, {root: {kind: 'engagement', id: body.engagement_id}, requestedOrganizationId: body.organization_id})
    if (!ctx.projectId || ctx.organizationId !== body.organization_id || ctx.projectId !== body.project_id || ctx.engagementId !== body.engagement_id || ctx.membership.member_kind !== 'team' || ctx.membership.status !== 'active' || (!manager && !['system_owner', 'operations_admin'].includes(ctx.membership.role))) return reply({error: 'Current organization owner or operations admin required'}, 403)
    const scope = {p_organization_id: ctx.organizationId, p_project_id: ctx.projectId, p_engagement_id: ctx.engagementId, p_actor_id: ctx.user.id}
    const design = designPublicationService(ctx,req,dependencies.fetcher || fetch)
    const targetContext = (target: string | null, connection: string | null) => rpc(ctx.admin, 'get_website_publication_target', {...scope, p_target_id: target, p_connection_id: connection})
    const transportOptions = {env:dependencies.env || realEnv, resolver:dependencies.resolver || resolveHost, fetcher:dependencies.fetcher || fetch}
    const transport = async (connection: Json) => {
      const applicationPassword = connection.project_publication === true
        ? await rpc(ctx.admin,'read_project_wordpress_publication_password',{...scope,p_connection_id:connection.id}) : undefined
      return createPublicationInspection(connection, {...transportOptions, applicationPassword})
    }
    if (body.action === 'pair') {
      await rpc(ctx.admin, 'get_website_publication_workspace', scope)
      const credentials = await exchangeWordPressPair({origin:body.base_url, projectId:ctx.projectId, code:body.code,
        verifier:body.verifier, mode:'production'}, transportOptions)
      const remote = createPublicationInspection({project_publication:true,base_url:body.base_url,username:credentials.username},
        {...transportOptions,applicationPassword:credentials.applicationPassword})
      const identity = await remote.pairingIdentity()
      const data = await rpc(ctx.admin, 'save_project_wordpress_publication',{...scope,p_identity:identity,
        p_username:credentials.username, p_password:credentials.applicationPassword})
      return reply({data})
    }
    const safe = (status: string, requestId: string, extra: Json = {}) => ({organization_id: ctx.organizationId, project_id: ctx.projectId, engagement_id: ctx.engagementId, request_id: requestId, status, ...extra})
    const original = (requestId: string) => rpc(ctx.admin, 'get_website_publication_command', {...scope, p_request_id: requestId})
    const phase=(requestId:string,value:string,digest:string|null=null)=>rpc(ctx.admin,'website_publication_phase',{
      ...scope,p_request_id:requestId,p_phase:value,p_closure_sha256:digest})
    if (['seo-review','seo-publish','seo-verify'].includes(body.action)) {
      const getPage = async () => {
        if(manager){
          const s=await manager.read()
          return {page:s.page_id,sourcePage:s.signed_seo_post?.managed_page_id,url:s.url,draft:{id:s.seo,version:s.seo_number,url:s.url,fields:s.seo_fields}}
        }
        const {data, error} = await ctx.userClient.rpc('website_page_seo_changes', {
          p_org:ctx.organizationId, p_project:ctx.projectId, p_page:body.page_id
        })
        if (error || data?.page !== body.page_id || data.draft?.id !== body.version_id || data.draft.url !== data.url ||
            !data.targets.some((t:Json) => t.id === body.target_id && t.engagement === ctx.engagementId)) {
          throw Error('Reopen the current saved SEO version and its bound WordPress destination.')
        }
        return data
      }
      const page = await getPage()
      const current = await targetContext(body.target_id, null)
      const remote = await transport(current.connection)
      await remote.identity(current.target.site_id)
      const inventory = await remote.inventory(current.target.site_id)
      const post = selectSeoPost(page, inventory, remote.origin)
      if(manager){
        const proof=manager.state.signed_seo_post
        if(proof ? (post.post_id!==proof.post_id || post.managed_page_id!==proof.managed_page_id || post.sha256!==proof.sha256)
          : String(post.post_id)!==String(manager.state.paired?.post))throw Error('Review the published WordPress post before applying SEO.')
      }
      const read = async () => {
        const data = await remote.pageSeo(post.post_id)
        if (data.site_id !== current.target.site_id || data.path !== post.path) throw Error('WordPress page changed. Review again.')
        return data
      }
      let saved = await read()
      if (body.action === 'seo-publish') {
        if (body.confirmed !== true || !/^[a-f0-9]{64}$/.test(body.fingerprint)) throw Error('Review and approve this exact page SEO change.')
        if (saved.version_id !== body.version_id) {
          if (saved.fingerprint !== body.fingerprint) throw Error('WordPress changed. Review its current fields again.')
          await getPage()
          const latest = await targetContext(body.target_id, null)
          if (req.signal.aborted || latest.target.site_id !== current.target.site_id ||
              latest.connection.id !== current.connection.id || latest.connection.revision !== current.connection.revision) {
            throw Error('WordPress connection changed. Review the destination again.')
          }
          if (await rpc(ctx.admin,'sphere_wordpress_dispatch',{p_project:ctx.projectId,p_actor:ctx.user.id,
            p_target:body.target_id,p_page:body.page_id,p_version:body.version_id}) !== true) throw Error('Site publishing permission required')
          saved = await remote.pageSeo(post.post_id, {
            site_id:current.target.site_id, path:post.path, page_id:body.page_id, managed_page_id:post.managed_page_id || '',
            version_id:page.draft.id, version:page.draft.version, fields:page.draft.fields,
            expected:body.fingerprint
          })
        }
        if (saved.site_id !== current.target.site_id || saved.path !== post.path || saved.version_id !== body.version_id) throw Error('Check the original SEO version before trying again.')
      }
      const matches = saved.version_id === body.version_id && saved.page_id === body.page_id &&
        ['title','description','canonical','indexing','schema','breadcrumbs'].every(k=>saved.fields?.[k]===page.draft.fields[k])
      let verification = null
      if ((matches||manager) && body.action !== 'seo-review') {
        let markup:ReturnType<typeof readSeoMarkup> | null = null
        const publicPage = dependencies.publicPageTransport || {pin:pinSite,read:readPinned}
        const observed = await observeTrackedPage(page.url,{pin:publicPage.pin,read:async (url,ip,timeout)=>{
          const r = await publicPage.read(url,ip,timeout)
          if (r.status===200 && r.type.toLowerCase().includes('html') && url.pathname!=='/robots.txt') markup=readSeoMarkup(r.text)
          return r
        }})
        const status='status' in observed?observed.status:null
        const health={status,h1:'h1' in observed?Boolean(observed.h1):false,redirects:'redirects' in observed?observed.redirects?.length:0}
        verification = {...reviewSeoObservation(page.url,page.draft.fields,observed,markup,saved.trail), ...health,checkedAt:new Date().toISOString()}
        if(manager){
          if(!matches)verification.state='version_mismatch'
          await rpc(ctx.admin,'observation',{observation:{...verification,applied:matches},version:page.draft.id,post:post.post_id,url:page.url})
        }
      }
      return reply({data:{page:page.page,versionId:page.draft.id,postId:post.post_id,provider:saved.provider,
        url:page.url,fingerprint:saved.fingerprint,currentFields:saved.fields,trail:saved.trail,applied:matches,verification}})
    }
    async function settle(record: Json) {
      if (!record?.command || !record.review || !record.target) throw Error('Original command is unavailable in this project; nothing was resent')
      const command = record.command, review = record.review
      if (record.result) {
        await design.receipt(record,record.result)
        const stage=record.result.outcome==='failed' && command.created_by===ctx.user.id ? await phase(command.request_id,'read') : null
        return safe(record.result.outcome, command.request_id, {kind: review.kind, projection_status: record.result.projection_status, receipt: record.result.receipt,phase:stage})
      }
      const current = await targetContext(record.target.id, null), remote = await transport(current.connection)
      await remote.identity(record.target.site_id)
      const proof = await remote.outcome(record.target.site_id, command.request_id)
      const closureDigest='closure_sha256' in proof?proof.closure_sha256:null
      if(proof.receipt.status==='missing' && command.created_by===ctx.user.id){
        const stage=await phase(command.request_id,'read')
        if(stage==='preflight')return safe('uncertain',command.request_id,{kind:review.kind,phase:stage,notice:'Preflight recorded. No dispatch boundary recorded.'})
        if(stage==='dispatch_boundary')return safe('uncertain',command.request_id,{kind:review.kind,phase:stage,notice:'Dispatch was authorized. WordPress has no receipt yet.'})
      }
      const receipt = verifyPublicationReceipt(proof.receipt, review, command)
      if(closureDigest){
        const tuple=expiredPublicationTuple(record,command.created_by)
        if(receipt.status!=='failed'||closureDigest!==await websiteNativeSnapshotChecksum(tuple))throw Error('WordPress closure does not match this exact original.')
        if(ctx.user.id!==command.created_by)throw Error('The original owner must reconcile this closure.')
        await phase(command.request_id,'closed_before_admission',closureDigest)
      }
      if (!['succeeded', 'failed'].includes(receipt.status)) return safe(receipt.status, command.request_id, {kind: review.kind})
      let state = null
      if (receipt.status === 'succeeded') {
        const inventory = proof.state?.inventory
        if (!inventory) throw Error('Original terminal inventory proof unavailable')
        if (review.kind === 'publication') {
          for (const page of review.snapshot.pages) {
            const post = inventory.posts.find((row: Json) => row.managed_page_id === page.page_id)
            if (!post || post.path !== page.path || post.post_type !== 'page' || post.post_status !== 'publish' || (page.operation === 'replace' && post.post_id !== page.post_id)) throw Error('Original published page proof differs')
          }
        } else {
          const publication = await original(review.snapshot.retained.published_head)
          if (!publication?.result || publication.command.id !== review.snapshot.retained.publication_id || publication.result.receipt.backup_snapshot_sha256 !== receipt.backup_snapshot_sha256) throw Error('Original rollback backup proof differs')
          for (const page of publication.review.snapshot.pages) {
            const live = publication.result.remote_state.inventory.posts.find((post: Json) => post.managed_page_id === page.page_id)
            const restored = inventory.posts.find((post: Json) => post.post_id === live?.post_id)
            if (page.operation === 'create' ? Boolean(restored) : !restored || restored.path !== page.path || restored.managed_page_id !== publication.review.snapshot.inspection.posts.find((post: Json) => post.post_id === page.post_id)?.managed_page_id) throw Error('Original restored page proof differs')
          }
        }
        const observed = await remote.inventory(record.target.site_id)
        state = {inventory, observed_inventory_sha256: observed.inventory_sha256}
      }
      const saved = await rpc(ctx.admin, 'record_website_publication_result', {...scope, p_command_id: command.id, p_receipt: receipt, p_remote_state: state})
      await design.receipt(record,saved)
      return safe(saved.outcome, command.request_id, {kind: review.kind, projection_status: saved.projection_status, receipt: saved.receipt,...(closureDigest?{phase:'closed_before_admission'}:{})})
    }
    if (body.action === 'workspace') return reply({data:{...await rpc(ctx.admin, 'get_website_publication_workspace', scope),can_close_expired:ctx.membership.role==='system_owner'}})
    if(body.action==='close-expired'){
      if(manager || ctx.membership.role!=='system_owner' || body.confirmed!==true) return reply({error:'The original organization owner must confirm closure.'},403)
      const record=await original(body.request_id),tuple=expiredPublicationTuple(record,ctx.user.id)
      if(tuple.organization_id!==ctx.organizationId || tuple.project_id!==ctx.projectId || tuple.engagement_id!==ctx.engagementId ||
         tuple.request_id!==body.request_id)throw Error('Original closure scope differs.')
      if(record.result)return reply({data:await settle(record)})
      const current=await targetContext(record.target.id,null), remote=await transport(current.connection)
      if(current.target.site_id!==tuple.site_id || current.target.base_url!==tuple.origin || current.connection.id!==tuple.connection_id ||
         current.target.id!==tuple.target_id || current.connection.revision!==record.review.snapshot.target.connection_revision)throw Error('Reviewed connection changed.')
      await remote.identity(tuple.site_id)
      if(req.signal.aborted || await rpc(ctx.admin,'sphere_wordpress_dispatch',{p_project:ctx.projectId,p_actor:ctx.user.id,
        p_target:tuple.target_id,p_review:tuple.review_id})!==true)throw Error('Current site authority required.')
      verifyPublicationReceipt(await remote.closeExpired(tuple),record.review,record.command)
      return reply({data:await settle(record)})
    }
    async function themePreview(proof:Json,remote:any,inventory:Json) {
      const candidate=await figmaSiteCandidate(proof.manifest)
      const preview=await remote.themePreview(proof.manifest,candidate)
      const fingerprint=await websiteNativeSnapshotChecksum({source:proof.source_sha256,theme:preview.theme_sha256,version:preview.version,
        site:preview.site_id,inventory:inventory.inventory_sha256,html:preview.html})
      return {...preview,fingerprint,affected:inventory.posts.map(({post_id,path,revision,sha256}:Json)=>({post_id,path,revision,sha256}))}
    }
    if(body.action==='preview-figma-theme'){
      const current=await targetContext(body.target_id,null),remote=await transport(current.connection)
      const proof=await design.read(body.page_id,body.reply_id,body.approval_id,current.target,remote,true)
      const inventory=await remote.inventory(current.target.site_id)
      return reply({data:await themePreview(proof,remote,inventory)})
    }
    if (body.action === 'design-status') return reply({data:await rpc(ctx.admin,'get_website_design_publication_status',{...scope,p_page_id:body.page_id,p_reply_id:body.reply_id})})
    if (body.action === 'prepare-design' || body.action === 'prepare-figma') {
      const current=await targetContext(body.target_id,null),remote=await transport(current.connection)
      const proof=await design.read(body.page_id,body.reply_id,body.approval_id,current.target,remote,body.action==='prepare-figma')
      return reply({data:await rpc(ctx.admin,'record_website_design_publication_source',{...scope,p_source_id:body.request_id,p_proof:proof})})
    }
    if (body.action === 'accept-design-qa') return reply({data:await rpc(ctx.admin,'accept_website_design_publication_qa',{...scope,p_source_id:body.source_id,p_request_id:body.request_id,p_desktop:body.desktop,p_mobile:body.mobile,p_evidence:body.evidence})})
    if (body.action === 'approve-design-publication') return reply({data:await rpc(ctx.admin,'approve_website_design_publication',{...scope,p_qa_id:body.qa_id,p_request_id:body.request_id,p_confirmed:body.confirmed})})
    if (body.action === 'recover') return reply({data: await settle(await original(body.request_id))})
    if (body.action === 'inventory') {
      const current = await targetContext(body.target_id, null), remote = await transport(current.connection)
      await remote.identity(current.target.site_id)
      const inventory = await remote.inventory(current.target.site_id)
      await targetContext(body.target_id, null)
      if(manager){
        const paired=inventory.posts.find((p:Json)=>p.post_id===manager.state.paired?.post)
        if(!paired||paired.path!==manager.state.paired.path||paired.post_type!=='page')throw Error('Reopen and verify the paired page and path.')
        return reply({data:{post:paired,theme:inventory.theme_sha256,
          affected:inventory.posts.map(({post_id,revision,sha256,path}:Json)=>({post_id,revision,sha256,path}))}})
      }
      return reply({data: {organization_id: ctx.organizationId, project_id: ctx.projectId, engagement_id: ctx.engagementId, target_id: body.target_id, inventory}})
    }
    if (body.action === 'review-rollback') {
      const retained = await original(body.publication_request_id)
      if (retained?.review?.kind !== 'publication' || retained?.result?.outcome !== 'succeeded') throw Error('Select an original successful publication')
      const current = await targetContext(retained.target.id, null), remote = await transport(current.connection)
      await remote.identity(current.target.site_id)
      const proof = await remote.outcome(current.target.site_id, body.publication_request_id)
      verifyPublicationReceipt(proof.receipt, retained.review, retained.command)
      if (!proof.rollback || proof.receipt.status !== 'succeeded') throw Error('Original private backup proof unavailable')
      const {original_theme_sha256, ...backup} = proof.rollback
      const inventory = await remote.inventory(current.target.site_id)
      exact(body.theme_change, ['mode', 'expected_sha256', 'sitewide_impact_acknowledged', 'affected_posts'])
      const reviewed = await reviewWebsiteRollback({scope: {organization_id: ctx.organizationId, project_id: ctx.projectId, engagement_id: ctx.engagementId}, target: retained.review.snapshot.target, inspection: inventory, retained: backup, theme_change: {...body.theme_change, reviewed_sha256: original_theme_sha256}})
      const saved = await rpc(ctx.admin, 'record_website_rollback_review', {...scope, p_publication_request_id: body.publication_request_id, p_snapshot: reviewed.snapshot, p_review_sha256: reviewed.review_sha256, p_request_id: body.request_id})
      return reply({data: {...reviewed, review_id: saved.id, reviewed_at: saved.created_at}})
    }
    if (body.action === 'publish' || body.action === 'rollback') {
      if (body.confirmed !== true) throw Error('Confirm the exact reviewed live operation')
      const claimed = await rpc(ctx.admin, body.action === 'publish' ? 'start_website_publication_command' : 'start_website_rollback_command', {...scope, p_review_id: body.review_id, p_review_sha256: body.review_sha256, p_confirmed: true, p_request_id: body.request_id})
      const record = await original(body.request_id)
      if (!claimed.created) return reply({data: await settle(record)})
      try {
        await phase(body.request_id,'preflight')
        const current = await targetContext(record.target.id, null), remote = await transport(current.connection)
        await remote.identity(current.target.site_id)
        const inventory = await remote.inventory(current.target.site_id)
        if (inventory.inventory_sha256 !== record.review.snapshot.inspection.inventory_sha256) throw Error('Exact remote inventory changed before dispatch')
        let envelope
        if (body.action === 'publish') {
          const sources = await rpc(ctx.admin, 'get_website_publication_sources', {...scope, p_pages: record.review.source_selection})
          await design.verify(sources,current.target,remote)
          const bundle = await buildWebsitePublicationBundle({...sources,retained_theme_sha256:inventory.theme_sha256,theme_mode:record.review.snapshot.theme_change.mode})
          envelope = await publicationCommand(record.review, record.command, bundle, ctx.user.id)
          const latest = await rpc(ctx.admin, 'get_website_publication_sources', {...scope, p_pages: record.review.source_selection})
          if (await websiteNativeSnapshotChecksum(sources) !== await websiteNativeSnapshotChecksum(latest)) throw Error('Publication sources changed before dispatch')
        } else envelope = await rollbackCommand(record.review, record.command, ctx.user.id)
        const latest = await targetContext(record.target.id, null)
        if (await websiteNativeSnapshotChecksum(latest.target) !== await websiteNativeSnapshotChecksum(current.target) || req.signal.aborted) throw Error('Original target or request changed before dispatch')
        if (await rpc(ctx.admin,'sphere_wordpress_dispatch',{p_project:ctx.projectId,p_actor:ctx.user.id,
          p_target:record.target.id,p_review:body.review_id}) !== true) throw Error('Site publishing permission required')
        await phase(body.request_id,'dispatch_boundary')
        verifyPublicationReceipt(await remote.execute(current.target.site_id, envelope), record.review, record.command)
        return reply({data: await settle(record)})
      } catch {
        return reply({data: safe('uncertain', body.request_id, {kind: body.action === 'publish' ? 'publication' : 'rollback', notice: 'Original outcome requires read-only recovery. Nothing will be resent.'})})
      }
    }
    if (body.action === 'inspect' || body.action === 'bind') {
      const current = await targetContext(null, body.connection_id), remote = await transport(current.connection)
      const identity = current.connection.project_publication === true ? await remote.pairingIdentity() : await remote.identity(null)
      const inspection = {connection_id: current.connection.id, connection_revision: current.connection.revision, identity}
      const digest = await websiteNativeSnapshotChecksum(inspection)
      if (body.action === 'inspect') return reply({data: {inspection, inspection_sha256: digest, bound: false, publication_authorized: false}})
      if (body.confirmed !== true || body.inspection_sha256 !== digest || await websiteNativeSnapshotChecksum(body.inspection) !== digest) throw Error('Production identity changed or binding is unchecked; inspect again')
      const bound = await rpc(ctx.admin, 'bind_website_publication_target', {...scope, p_connection_id: body.connection_id, p_connection_revision: current.connection.revision, p_identity: identity, p_confirmed: true, p_request_id: body.request_id})
      return reply({data: {target: bound, publication_authorized: false}})
    }
    if (!Array.isArray(body.pages) || body.pages.length < 1 || body.pages.length > 100) throw Error('Bounded exact page selection required')
    for (const page of body.pages) exact(page, ['qa_receipt_id', 'approval_id', 'operation', 'post_id', 'expected_post_revision', 'expected_post_sha256',...(page.source_kind==='website_design'?['source_kind','source_id']:[])])
    const sourceSelection=body.pages.map((page:Json)=>({qa_receipt_id:page.qa_receipt_id,approval_id:page.approval_id,...(page.source_kind==='website_design'?{source_kind:page.source_kind,source_id:page.source_id}:{})}))
    exact(body.theme_change, ['mode', 'expected_sha256', 'sitewide_impact_acknowledged', 'affected_posts'])
    const current = await targetContext(body.target_id, null), remote = await transport(current.connection)
    await remote.identity(current.target.site_id)
    const sources = await rpc(ctx.admin, 'get_website_publication_sources', {...scope, p_pages: sourceSelection})
    await design.verify(sources,current.target,remote)
    const inventory = await remote.inventory(current.target.site_id), bundle = await buildWebsitePublicationBundle({...sources,retained_theme_sha256:inventory.theme_sha256,theme_mode:body.theme_change.mode})
    if(sources.source_kind==='website_design'&&body.theme_change.mode==='replace'){
      const preview=await themePreview(sources.native_design,remote,inventory)
      if(preview.fingerprint!==body.theme_preview)throw Error('Reopen the current WordPress theme preview and review its affected pages.')
    }
    const selected = sources.pages.map((page: Json) => {
      const operation = body.pages.find((row: Json) => row.qa_receipt_id === page.qa.receipt_id)
      if (!operation) throw Error('Exact selected page operation required')
      return {...page, path: page.path.startsWith('/') ? page.path : '/' + page.path, operation: operation.operation, post_id: operation.post_id, expected_post_revision: operation.expected_post_revision, expected_post_sha256: operation.expected_post_sha256}
    })
    if (body.theme_change.mode === 'retain' && inventory.theme_sha256 !== bundle.theme.theme_sha256) throw Error('Retained active theme differs from the compiled site system; review exact theme replacement')
    const review = await reviewWebsitePublication({scope: {organization_id: ctx.organizationId, project_id: ctx.projectId, engagement_id: ctx.engagementId}, target: {target_id: current.target.id, connection_id: current.target.connection_id, site_id: current.target.site_id, origin: current.target.base_url, environment: 'production', connection_revision: current.target.connection_revision}, inspection: inventory, site_version_id: sources.site_version_id, pages: selected, theme_change: {...body.theme_change, reviewed_sha256: bundle.theme.theme_sha256,...(sources.source_kind==='website_design'&&body.theme_change.mode==='replace'?{figma_preview_sha256:body.theme_preview}:{})}})
    // Recheck authority and all source records after remote awaits. A stale review never becomes executable.
    const latestTarget = await targetContext(body.target_id, null)
    const latestSources = await rpc(ctx.admin, 'get_website_publication_sources', {...scope, p_pages: sourceSelection})
    if (await websiteNativeSnapshotChecksum(latestTarget.target) !== await websiteNativeSnapshotChecksum(current.target) || await websiteNativeSnapshotChecksum(latestSources) !== await websiteNativeSnapshotChecksum(sources)) throw Error('Publication authority or source changed during inspection; review again')
    const retained = await rpc(ctx.admin, 'record_website_publication_review', {...scope, p_target_id: body.target_id, p_source_selection: sourceSelection, p_snapshot: review.snapshot, p_review_sha256: review.review_sha256, p_request_id: body.request_id})
    if(manager)return reply({data:{review_id:retained.id,review_sha256:review.review_sha256,reviewed_at:retained.created_at}})
    return reply({data: {...review, review_id: retained.id, reviewed_at: retained.created_at}})
  } catch (error) {
    const e = error as Error & {status?: number}
    return reply({error: e instanceof SyntaxError ? 'Invalid bounded publication JSON' : e.message || 'Publication review unavailable', executable: false}, e.status || 400)
  }
}
if (import.meta.main) Deno.serve(rejectOAuthClients(req => handler(req),req=>handler(req,{restricted:true})))
