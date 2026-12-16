import {websiteNativeSnapshotChecksum} from './websiteNativeDesign.js'
import {stagingOrigin,uuid} from './websiteStagingContracts.js'
import {sha} from './websiteStaging.js'
import {figmaThemeSettings} from './figmaSiteTheme.js'

export const FIGMA_RENDERER='anka-figma-blocks-v1'
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)

export async function proveFigmaPublicationSource(source,prepared,target,capability={}) {
 const maxBlockBytes=capability.figma_max_block_bytes===300000?300000:80000
 const row=source?.source, evidence=row?.evidence, approval=source?.approval, grant=source?.grant
 const build=evidence?.build, sourceScope={organization_id:row?.organization_id,project_id:row?.project_id,
  page_id:evidence?.page_id,page_revision:evidence?.page_revision,page_url:evidence?.page_url,work_item_id:evidence?.work_item_id}
 if (!Object.values({org:sourceScope.organization_id,project:sourceScope.project_id,page:sourceScope.page_id,card:sourceScope.work_item_id,
  version:row?.id,approval:approval?.id,target:target?.id,site:target?.site_id}).every(uuid) ||
  !Number.isInteger(sourceScope.page_revision) || !digest(evidence?.checksum) || build?.renderer!==FIGMA_RENDERER ||
  build?.executable!==true || !Array.isArray(build.assets) || !Array.isArray(build.issues) || build.issues.some(i=>i.severity==='blocked') ||
  evidence?.action!=='website_figma_build' || approval?.evidence?.action!=='website_figma_build_approval' ||
  approval.evidence.version_id!==row.id || approval.evidence.page_id!==evidence.page_id ||
  approval.evidence.checksum!==evidence.checksum || approval.evidence.renderer!==FIGMA_RENDERER ||
  approval.evidence.target_id!==grant?.target_id || grant?.draft_only!==true) throw Error('Exact approved Figma source required')
 if(build.issues.some(i=>i.code==='navigation-publication-hold'))throw Error('Resolve pending navigation destinations and review the updated draft before publication.')
 if(build.issues.some(i=>i.code==='image-export-scale')||build.assets.some(a=>a.export_scale<1))
  throw Error('Rebuild using full-resolution Figma originals before publication.')
 for(const frame of Object.values(build.frames||{})){
  let h1=0
  function inspect(n){
   if(n.kind==='heading'&&n.level===1)h1++
   if(n.kind==='image'||n.kind==='paint'){
    const media=build.assets.find(a=>a.id===n.asset_id)
    const width=/px$/.test(n.style?.width)?parseFloat(n.style.width):0
    if(!media?.checksum||width&&media.width&&media.width+1<width)throw Error('Missing or undersized Figma image. Review the WordPress draft.')
   }
   n.children?.forEach(inspect)
  }
  inspect(frame)
  if(h1!==1)throw Error('Each Figma breakpoint needs a single H1 before publication.')
 }
 const scope={organization_id:row.organization_id,project_id:row.project_id,card_kind:'engagement_work_item',card_id:evidence.work_item_id}
 const url=new URL(sourceScope.page_url),path=url.pathname.replace(/\/$/,'')||'/'
 if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/.test(path) || /^\/(?:wp-admin|wp-json|wp-content|wp-includes)(?:\/|$)/.test(path) ||
  url.origin!==target.base_url || stagingOrigin(target.base_url)!==target.base_url ||
  grant.base_url!==target.base_url || grant.site_id!==target.site_id || target.organization_id!==row.organization_id ||
  target.project_id!==row.project_id) throw Error('A publication destination on this exact site is required')
 const draft=prepared?.draft,render=prepared?.render_contract,blocks=prepared?.blocks
 if (prepared?.published!==false || draft?.origin!==target.base_url || draft.site_id!==target.site_id || draft.status!=='draft' ||
  !Number.isSafeInteger(draft.post_id) || draft.post_id<1 || !digest(draft.version) ||
  await websiteNativeSnapshotChecksum(draft.scope)!==await websiteNativeSnapshotChecksum(scope) ||
  render?.version_id!==row.id || render?.template!==FIGMA_RENDERER || render?.payload_checksum!==evidence.checksum ||
  !Array.isArray(prepared.pending_media) || prepared.pending_media.length || typeof blocks!=='string' || !blocks ||
  new TextEncoder().encode(blocks).length>maxBlockBytes || blocks!==draft.blocks || typeof prepared.title!=='string' ||
  prepared.title!==draft.title || prepared.title!==(evidence.page_title||build.frames.desktop.name) ||
  await sha(new TextEncoder().encode(blocks))!==render.blocks_sha256) throw Error('Save and reopen the exact Figma draft with its reviewed images first')
 const reviewed_images=build.assets.map(asset=>({id:asset.id,checksum:asset.checksum}))
 const themeSettings=figmaThemeSettings(build)
 const manifest={schema:'anka-page-design-publication-v1',scope:sourceScope,reply_id:row.id,payload_checksum:evidence.checksum,
  draft_approval_id:approval.id,reviewed_images,target_id:target.id,site_id:target.site_id,origin:target.base_url,
  source_draft:{post_id:draft.post_id,version:draft.version},page:{path,title:prepared.title,post_content:blocks,blocks_sha256:render.blocks_sha256},
  renderer:FIGMA_RENDERER,...(themeSettings?{figma_theme:themeSettings}:{})}
 return {manifest,source_sha256:await websiteNativeSnapshotChecksum(manifest)}
}
