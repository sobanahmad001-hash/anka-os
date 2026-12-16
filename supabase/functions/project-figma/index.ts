import {isOriginal,originalWriter,readOriginal} from './originals.ts'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.112.4'
import { FigmaReadError, readDesignFile } from './provider.ts'
import {figmaProjectFetch,projectAccessToken} from '../_shared/projectFigmaAuthorization.ts'
import {compileFigmaFrames,FigmaFrameError,validateFrameMappings} from '../_shared/figmaWebsiteBuild.js'
import {indexPaintSources} from '../_shared/figmaPaintSources.js'
import {approvedFigmaCopy,sameFigmaCopyRequest} from '../_shared/figmaCopyLink.js'
import {externalDesign} from './externalDesign.ts'
import {applyFigmaNavigation} from '../_shared/figmaNavigation.js'
import {ensureRetainableBatch,retainBuildAssets} from './buildAssets.ts'
import {approvedPhotos,applyWorkshopMedia,canMapWorkshopPhoto,isPhotoPlate,originalResponse,originalClipResponse,publicPhoto,sameWorkshopMedia} from './workshopMedia.ts'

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
    const admin = createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    if (body.action==='workshop-photo') {
      if(isOriginal(body.version_id))return await readOriginal(db,admin,body,headers)
      const [row]=await approvedPhotos(db,body.org,body.project,[body.version_id])
      if (!row && body.page_id) {
        const {data,error}=await db.rpc('website_workshop_video_descriptor',{...scope,p_page:body.page_id,p_version:body.version_id})
        if(error)throw new FigmaReadError(404,'This Workshop original is unavailable for the page.')
        return await originalClipResponse(admin,data,headers)
      }
      return await originalResponse(admin,row,headers)
    }
    if (body.action==='list-workshop-photos') {
      const offset=body.offset??0
      if (!Number.isSafeInteger(offset)||offset<0) return reply({error:'Invalid image offset.'},400)
      const rows=await approvedPhotos(db,body.org,body.project,undefined,offset)
      return reply({photos:rows.map(publicPhoto),more:rows.length===50})
    }
    if(body.action==='save-build'){
      if(!Array.isArray(body.mappings)||!body.mappings.length||body.mappings.length>24||body.mappings.some((m:any)=>typeof m.id!=='string'||!/^[0-9a-f-]{36}$/i.test(m.id)))return reply({error:'Original batch request IDs required.'},400)
      const recovery=await db.rpc('read_website_figma_build_request',{...scope,p_ids:body.mappings.map((m:any)=>m.id)})
      if(recovery.error)return reply({error:'Import receipt access unavailable.'},403)
      if(recovery.data?.length){
        if(recovery.data.length!==body.mappings.length||new Set(body.mappings.map((m:any)=>m.id)).size!==body.mappings.length)return reply({error:'Do not mix an earlier saved request with new page mappings. Reopen the saved versions.'},409)
        const exact=body.mappings.every((m:any)=>recovery.data.some((r:any)=>r.id===m.id&&r.author_id===user.id&&r.evidence.page_id===m.page_id&&r.evidence.previous===(m.previous||null)&&r.evidence.binding_revision===body.revision&&r.evidence.build.source.file_version===body.version&&r.evidence.build.source.desktop_id===m.desktop&&r.evidence.build.source.mobile_id===m.mobile&&sameWorkshopMedia(m,r.evidence.build)&&sameFigmaCopyRequest(m,r.evidence.build)))
        return exact?reply({saved:recovery.data,version:body.version,recovered:true}):reply({error:'Original import request differs. Reopen its saved source versions.'},409)
      }
    }
    const file = settings.file
    if (!file || settings.revision !== body.revision) return reply({error:'Reopen the picker to load the current project file.'},409)
    const {data:connection} = await admin.from('integration_connections').select('secret_name')
      .eq('id',file.id).eq('organization_id',body.org).eq('provider','figma').eq('status','verified')
      .eq('public_config->>file_key',file.file_key).is('archived_at',null).maybeSingle()
    const secret = connection && /^ANKA_FIGMA_[A-Z0-9_]+$/.test(connection.secret_name) && Deno.env.get(connection.secret_name)
    if (!connection||(!secret&&connection.secret_name)) return reply({error:'The selected Figma connection is unavailable.'},409)
    const providerFetch=secret?fetch:figmaProjectFetch(file.file_key,fetch,stale=>projectAccessToken(admin,
      {...scope,p_file:file.file_key,p_connection:file.id,p_actor:user.id},key=>Deno.env.get(key),stale))
    const credential=secret||'project-oauth'
    if(['review-external-design','record-external-design'].includes(body.action)){
      try{return reply(await externalDesign(db,admin,user.id,body,file.file_key,()=>readDesignFile(file.file_key,credential,providerFetch,true)))}
      catch(error){return reply({error:(error as Error).message},409)}
    }
    const buildAction = ['inspect-media','preview-build','save-build'].includes(body.action)
    const design = await readDesignFile(file.file_key,credential,providerFetch,buildAction)
    if (body.action === 'frames') return reply(design)
    if (buildAction) {
      if(body.version!==design.version)return reply({error:'The Figma source changed. Refresh frames and review the new version.'},409)
      const inventory=await db.rpc('website_manual_inventory',scope)
      if(inventory.error)return reply({error:'Website inventory access required.'},403)
      try { validateFrameMappings(body.mappings,inventory.data||[],design.frames) }
      catch(error){return reply({error:(error as Error).message},400)}
      const nodes=new Map<string,any>(),components=new Map<string,{node:any,setId:string}>()
      const visit=(n:any,parent?:any)=>{
        nodes.set(n.id,n)
        if(n.type==='COMPONENT'&&parent?.type==='COMPONENT_SET')components.set(n.id,{node:n,setId:parent.id})
        for(const child of n.children||[])visit(child,n)
      }
      visit(design.document)
      const paintSources=indexPaintSources(design.document)
      const sources=body.mappings.map((m:any)=>({id:m.id,page_id:m.page_id,previous:m.previous||null,
        build:compileFigmaFrames({fileKey:file.file_key,version:design.version,desktop:nodes.get(m.desktop),mobile:nodes.get(m.mobile),components,paintSources})}))
      for(const source of sources)applyFigmaNavigation(source.build,design.document,inventory.data||[])
      if (body.action==='inspect-media') return reply({pages:sources.map((s:any)=>({page_id:s.page_id,
        slots:s.build.assets.filter(canMapWorkshopPhoto).map((a:any)=>({id:a.id,name:nodes.get(a.source_node_id||a.node_id)?.name||a.node_id,
          breakpoint:a.breakpoint,...(isPhotoPlate(a)?{plate_node_id:a.node_id}:{})}))})),version:design.version})
      for(let i=0;i<sources.length;i++){
        try{sources[i].build.source.content=await approvedFigmaCopy(db,body.org,body.project,body.mappings[i],body.action==='save-build',file.file_key)}
        catch(error){return reply({error:(error as Error).message},409)}
      }
      const ids=[...new Set<string>(body.mappings.flatMap((m:any)=>Object.values(m.workshop_media||{}).map((item:any)=>item?.version_id)))]
      if (ids.length) {
        const clips=[]
        for(const m of body.mappings) {
          for(const id of new Set(Object.values(m.workshop_media||{}).map((a:any)=>a?.video_version_id).filter(Boolean))){
            if(clips.length>=12)throw new FigmaReadError(400,'Split this media batch.')
            const {data,error}=await db.rpc('website_workshop_video_descriptor',{...scope,p_page:m.page_id,p_version:id})
            if(error)throw new FigmaReadError(403,'Select a clip shared with this page.')
            clips.push(data)
          }
        }
        applyWorkshopMedia(sources,body.mappings,await approvedPhotos(db,body.org,body.project,ids),clips)
      }
      await retainBuildAssets(sources.map((s:any)=>s.build),credential,providerFetch,originalWriter(admin,body.org,body.project,sources))
      ensureRetainableBatch(sources)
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
    if (error instanceof FigmaFrameError) return reply({error:error.message},422)
    return error instanceof FigmaReadError ? reply({error:error.message},error.status) : reply({error:'Figma request failed.'},502)
  }
})
