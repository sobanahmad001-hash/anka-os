import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { FigmaReadError, readDesignFile } from './provider.ts'
import {compileFigmaFrames,validateFrameMappings} from '../_shared/figmaWebsiteBuild.js'
import {retainBuildAssets} from './buildAssets.ts'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,x-client-info,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Cache-Control': 'no-store',
}
const reply = (data: unknown, status = 200) => Response.json(data, {status, headers})

Deno.serve(async request => {
 const oauthDenied = rejectOAuthClients(() => new Response(null))(request);
 if (oauthDenied instanceof Response && oauthDenied.status === 403) return oauthDenied;
  if (request.method === 'OPTIONS') return new Response(null, {headers})
  if (request.method !== 'POST') return reply({error:'POST required'}, 405)
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return reply({error:'Sign in required'}, 401)
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const db = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {global:{headers:{Authorization:authorization}}})
    const {data:{user}} = await db.auth.getUser(authorization.slice(7))
    if (!user) return reply({error:'Sign in required'},401)
    const body = await request.json()
    const scope = {p_org:body.org,p_project:body.project}
    const {data:settings,error} = await db.rpc('work_figma_settings',scope)
    if (error) return reply({error:'Project access required'},403)
    if(body.action==='save-build'){
      if(!Array.isArray(body.mappings)||!body.mappings.length||body.mappings.length>24||body.mappings.some((m:any)=>typeof m.id!=='string'||!/^[0-9a-f-]{36}$/i.test(m.id)))return reply({error:'Original batch request IDs required.'},400)
      const recovery=await db.rpc('read_website_figma_build_request',{...scope,p_ids:body.mappings.map((m:any)=>m.id)})
      if(recovery.error)return reply({error:'Import receipt access unavailable.'},403)
      if(recovery.data?.length){
        if(recovery.data.length!==body.mappings.length||new Set(body.mappings.map((m:any)=>m.id)).size!==body.mappings.length)return reply({error:'Do not mix an earlier saved request with new page mappings. Reopen the saved versions.'},409)
        const exact=body.mappings.every((m:any)=>recovery.data.some((r:any)=>r.id===m.id&&r.author_id===user.id&&r.evidence.page_id===m.page_id&&r.evidence.previous===(m.previous||null)&&r.evidence.binding_revision===body.revision&&r.evidence.build.source.file_version===body.version&&r.evidence.build.source.desktop_id===m.desktop&&r.evidence.build.source.mobile_id===m.mobile))
        return exact?reply({saved:recovery.data,version:body.version,recovered:true}):reply({error:'Original import request differs. Reopen its saved source versions.'},409)
      }
    }
    const file = settings.file
    if (!file || settings.revision !== body.revision) return reply({error:'Reopen the picker to load the current project file.'},409)
    const admin = createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const {data:connection} = await admin.from('integration_connections').select('secret_name')
      .eq('id',file.id).eq('organization_id',body.org).eq('provider','figma').eq('status','verified')
      .eq('public_config->>file_key',file.file_key).is('archived_at',null).maybeSingle()
    const secret = connection && /^ANKA_FIGMA_[A-Z0-9_]+$/.test(connection.secret_name) && Deno.env.get(connection.secret_name)
    if (!secret) return reply({error:'The selected Figma connection is unavailable.'},409)
    const buildAction = ['preview-build','save-build'].includes(body.action)
    const design = await readDesignFile(file.file_key,secret,fetch,buildAction)
    if (body.action === 'frames') return reply(design)
    if (buildAction) {
      if(body.version!==design.version)return reply({error:'The Figma source changed. Refresh frames and review the new version.'},409)
      const inventory=await db.rpc('website_manual_inventory',scope)
      if(inventory.error)return reply({error:'Website inventory access required.'},403)
      try { validateFrameMappings(body.mappings,inventory.data||[],design.frames) }
      catch(error){return reply({error:(error as Error).message},400)}
      const nodes=new Map<string,any>()
      const visit=(n:any)=>{nodes.set(n.id,n);for(const child of n.children||[])visit(child)}
      visit(design.document)
      const sources=body.mappings.map((m:any)=>({id:m.id,page_id:m.page_id,previous:m.previous||null,
        build:compileFigmaFrames({fileKey:file.file_key,version:design.version,desktop:nodes.get(m.desktop),mobile:nodes.get(m.mobile)})}))
      await retainBuildAssets(sources.map((s:any)=>s.build),secret)
      // The client supplies only identities. Layout, copy and limitations come from Figma here.
      if(body.action==='preview-build')return reply({sources,version:design.version})
      const saved=await admin.rpc('commit_website_figma_builds',{...scope,p_actor:user.id,p_revision:body.revision,p_sources:sources})
      if(saved.error)return reply({error:'Import could not be saved. Reopen the page mappings and check access, source version and previous saved version.'},409)
      return reply({saved:saved.data,version:design.version})
    }
    if (body.action !== 'attach') return reply({error:'Unknown picker action'},400)
    if (body.version !== design.version || !design.frames.some(frame => frame.id === body.node)) {
      return reply({error:'The design changed. Reopen the picker to select a current frame.'},409)
    }
    const saved = await db.rpc('attach_work_figma_frame',{...scope,p_revision:body.revision,p_file:file.file_key,
      p_node:body.node,p_version:design.version,p_card_kind:body.cardKind,p_card_id:body.cardId})
    return saved.error ? reply({error:'The frame could not be attached. Check the card and project access.'},403) : reply({asset:saved.data})
  } catch (error) {
    return error instanceof FigmaReadError ? reply({error:error.message},error.status) : reply({error:'Figma request failed.'},502)
  }
})
