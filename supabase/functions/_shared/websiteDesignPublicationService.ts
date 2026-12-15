import {proveWebsiteDesignPublicationSource,requireWebsiteDesignPublicationCapability} from './websiteDesignPublication.js'
import {websiteNativeSnapshotChecksum} from './websiteNativeDesign.js'
import {boundedResponse} from './websiteStaging.js'
import {FIGMA_RENDERER,proveFigmaPublicationSource} from './figmaPublicationSource.js'

// Fixed broker route: callers cannot supply a URL or publication content.
const broker = 'https://anka-chatgpt-broker-production-e042e349.up.railway.app'
export function designPublicationService(ctx:any,req:Request,fetcher:typeof fetch=fetch) {
  async function read(page:string,reply:string,approval:string,target:any,remote:any,figma=false) {
    const base={p_org:ctx.organizationId,p_project:ctx.projectId,p_page:page}
    const {data:source,error}=figma
      ?await ctx.userClient.rpc('website_figma_execution_source',{...base,p_version:reply,p_approval:approval})
      :await ctx.userClient.rpc('read_website_design_draft',{...base,p_reply:reply})
    if(error||!source)throw Error('Current signed-in saved design access required')
    const identity=await remote.designCapability(target.site_id)
    if(figma&&identity.design_publication.figma_renderer!==FIGMA_RENDERER)throw Error('Update the publication receiver to support Figma pages')
    const route=figma?'/website-chat/figma-draft':'/website-chat/design-draft'
    const cardId=figma?source.source.evidence.work_item_id:source.design.scope.work_item_id
    // Figma verifies each retained asset on the destination before returning its draft proof.
    const signal=AbortSignal.timeout(figma?90_000:25_000)
    const response=await fetcher(broker+route,{method:'POST',redirect:'error',signal,headers:{Authorization:req.headers.get('authorization')||'',Origin:req.headers.get('origin')||'','Content-Type':'application/json'},body:JSON.stringify({action:'prepare',scope:{organization_id:ctx.organizationId,project_id:ctx.projectId,card_kind:'engagement_work_item',card_id:cardId},page_id:page,...(figma?{version_id:reply}:{reply_id:reply}),approval_id:approval})})
    if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error('Reopen and verify the exact approved WordPress draft before publication')
    const prepared=JSON.parse(await boundedResponse(response,1048576))
    const proof=figma?await proveFigmaPublicationSource(source,prepared,target,identity.design_publication):await proveWebsiteDesignPublicationSource(source,prepared,target)
    requireWebsiteDesignPublicationCapability(identity,target,identity.design_publication.renderer_sha256)
    const renderer_sha256=figma?identity.design_publication.figma_renderer_sha256:identity.design_publication.renderer_sha256
    return {manifest:proof.manifest,source_sha256:proof.source_sha256,renderer_sha256}
  }
  return {
    read,
    async verify(sources:any,target:any,remote:any) {
      if(sources.source_kind!=='website_design')return
      const m=sources.native_design?.manifest
      const proof=await read(m.scope.page_id,m.reply_id,m.draft_approval_id,target,remote,m.renderer===FIGMA_RENDERER)
      if(await websiteNativeSnapshotChecksum(proof)!==await websiteNativeSnapshotChecksum(sources.native_design))throw Error('Saved design, source draft or receiver changed; review again')
    },
    async receipt(record:any,result:any) {
      if(record.review?.snapshot?.pages?.[0]?.qa?.kind!=='website_design'||result.outcome!=='succeeded')return
      const selection=record.review.source_selection[0]
      const {data:status,error:statusError}=await ctx.admin.rpc('get_website_design_publication_status',{p_organization_id:ctx.organizationId,p_project_id:ctx.projectId,p_engagement_id:ctx.engagementId,p_actor_id:ctx.user.id,p_page_id:record.review.snapshot.pages[0].page_id,p_reply_id:record.review.snapshot.site_version_id})
      const source=status?.sources?.find((s:any)=>s.id===selection.source_id)
      if(statusError||!source)throw Error('Publication succeeded; canonical card receipt needs read-only recovery')
      const m=source.proof.manifest
      const body=JSON.stringify({kind:'website_design_publication_receipt',saved_reply_id:m.reply_id,payload_checksum:m.payload_checksum,source_sha256:source.proof.source_sha256,organization_id:ctx.organizationId,project_id:ctx.projectId,page_id:m.scope.page_id,work_item_id:m.scope.work_item_id,target_id:m.target_id,site_id:m.site_id,url:m.origin+m.page.path,qa_receipt_id:selection.qa_receipt_id,publication_approval_id:selection.approval_id,review_id:record.review.id,request_id:record.command.request_id,receipt:result.receipt},null,2)
      const {error}=await ctx.userClient.rpc('save_hybrid_work_draft',{p_org:ctx.organizationId,p_project:ctx.projectId,p_card_kind:'engagement_work_item',p_card_id:m.scope.work_item_id,p_request:record.command.request_id,p_previous:null,p_title:'Website publication receipt · '+m.page.title.slice(0,160),p_body:body})
      if(error)throw Error('Publication succeeded; canonical card receipt needs read-only recovery')
    },
  }
}

