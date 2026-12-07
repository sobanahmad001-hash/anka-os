// Server-only source proof for the separately authorized publication workflow.
// A draft approval establishes reviewed design bytes; it never authorizes publication.
import {websiteNativeSnapshotChecksum} from './websiteNativeDesign.js'
import {uuid, stagingOrigin} from './websiteStagingContracts.js'

export const WEBSITE_DESIGN_PUBLICATION = 'anka-page-design-publication-v1'
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const sha = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('')

/** Inputs must be read by the server from the authenticated project and bound receiver. */
export async function proveWebsiteDesignPublicationSource(source, prepared, target) {
  const design = source?.design, scope = design?.scope, proposal = design?.proposal
  if (!uuid(source?.reply_id) || design?.schema !== 'website_page_design_proposal' || design.schema_version !== 1 || design.status !== 'pending_review' || design.sources?.moodboard?.source_mode !== 'native' || !hash(design.payload_checksum) || await websiteNativeSnapshotChecksum(proposal) !== design.payload_checksum) throw Error('Exact saved native design required')
  if (!scope || ![scope.organization_id, scope.project_id, scope.page_id, scope.work_item_id].every(uuid) || !Number.isInteger(scope.page_revision)) throw Error('Canonical saved page and card required')
  if (!target || ![target.id, target.site_id].every(uuid) || target.organization_id !== scope.organization_id || target.project_id !== scope.project_id || stagingOrigin(target.base_url) !== target.base_url || new URL(scope.page_url).origin !== target.base_url) throw Error('Separately bound publication target must match this page')
  const draft = prepared?.draft, render = prepared?.render_contract
  if (prepared?.published !== false || draft?.status !== 'draft' || draft.origin !== target.base_url || draft.site_id !== target.site_id || !Number.isSafeInteger(draft.post_id) || draft.post_id <= 0 || !hash(draft.version) || await websiteNativeSnapshotChecksum(draft.scope) !== await websiteNativeSnapshotChecksum({organization_id: scope.organization_id, project_id: scope.project_id, card_kind: 'engagement_work_item', card_id: scope.work_item_id})) throw Error('Exact same-site draft source proof required')
  if (render?.schema !== 'anka_website_design_blocks' || render.schema_version !== 1 || render.template !== 'anka-native-desktop-mobile-v1' || render.reply_id !== source.reply_id || render.payload_checksum !== design.payload_checksum || render.draft_only !== true || await websiteNativeSnapshotChecksum(render.scope) !== await websiteNativeSnapshotChecksum(scope)) throw Error('Exact saved-version renderer proof required')
  if (typeof prepared.title !== 'string' || prepared.title !== proposal.content.title || typeof prepared.blocks !== 'string' || !prepared.blocks || new TextEncoder().encode(prepared.blocks).byteLength > 80000 || await sha(prepared.blocks) !== render.blocks_sha256 || draft.blocks !== prepared.blocks || draft.title !== prepared.title || prepared.pending_media?.length) throw Error('Save and reopen the exact reviewed draft including approved images before publication review')
  const approval = source.approvals?.find(row => row.id === render.approval_id)
  if (!approval || !uuid(approval.id) || approval.reply_id !== source.reply_id || approval.payload_checksum !== design.payload_checksum || approval.review_mode !== 'native' || approval.renderer_version !== render.template || ![approval.organization_id, approval.project_id, approval.page_id].every((value, i) => value === [scope.organization_id, scope.project_id, scope.page_id][i]) || !Array.isArray(approval.image_manifest)) throw Error('Exact native preview and image review proof required')
  const path = new URL(scope.page_url).pathname.replace(/\/$/, '') || '/'
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/.test(path) || /^\/(?:wp-admin|wp-json|wp-content|wp-includes)(?:\/|$)/.test(path)) throw Error('Canonical page hierarchy required')
  const manifest = {
    schema: WEBSITE_DESIGN_PUBLICATION,
    scope: structuredClone(scope), reply_id: source.reply_id, payload_checksum: design.payload_checksum,
    draft_approval_id: approval.id, reviewed_images: structuredClone(approval.image_manifest),
    target_id: target.id, site_id: target.site_id, origin: target.base_url,
    source_draft: {post_id: draft.post_id, version: draft.version},
    page: {path, title: prepared.title, post_content: prepared.blocks, blocks_sha256: render.blocks_sha256},
    renderer: render.template,
  }
  return {manifest, source_sha256: await websiteNativeSnapshotChecksum(manifest), publication_authorized: false}
}

/** Explicit receiver capability; the old draft-only and compiled-theme receivers fail closed. */
export function requireWebsiteDesignPublicationCapability(identity, target, rendererChecksum) {
  if (identity?.protocol !== 'anka-publication-v1' || identity.publication_enabled !== true || identity.environment !== 'production' || identity.site_id !== target.site_id || identity.base_url !== target.base_url || identity.design_publication?.protocol !== WEBSITE_DESIGN_PUBLICATION || identity.design_publication.renderer_sha256 !== rendererChecksum || !hash(rendererChecksum) || identity.design_publication.retain_theme !== true) throw Error('This target is draft-only for saved page designs. A separately enabled exact-version publication receiver is required')
}

