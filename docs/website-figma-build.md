# Build from Figma

The Website canvas and individual Page design workspace offer Build from Figma alongside Design in Anka. This path imports real frame content from the project's bound Figma connection. It does not generate new copy, infer a design from screenshots, or replace existing native versions.

## Review and execution

1. Select distinct desktop/mobile frames for existing inventory pages (up to 24 pages per atomic batch). Preview the converted content and page mapping.
2. Save reviewed source versions. The Edge function re-reads the bound file and rejects a changed file version. The server retains typed content/layout and original image-layer PNG bytes, file version, frame IDs, project binding revision, page revision, canonical Work card and previous source version.
3. The project owner reviews both breakpoints and every limitation, then approves one exact source checksum for a verified page-specific WordPress draft target. Approval expires after 24 hours. It does not authorize publication.
4. Save/reopen/retry uses the existing draft pipeline, receiver revision check, original request ID and canonical Work audit. Retained images are imported by checksum through the existing media receiver. Draft revision receipts remain available on the same Work card across devices.

## Supported conversion

Editable Figma layer blocks preserve plain text, explicitly named H1–H6 layers, text hyperlinks, nested horizontal/vertical Auto Layout, spacing/padding, solid fills/borders, typography, rounded rectangles and retained image-layer exports. Desktop/mobile source trees remain separate editable variants inside one saved page build, shown at their respective viewport widths. Shared text is therefore editable in each breakpoint; this first renderer does not synchronize edits between variants or back to Figma.

Prototype interactions, masks, free-positioned/absolute children, rotated layers, effects, gradients/multiple paints, dashed strokes, mixed rich text and unsupported node types block execution. Image-filled containers with visible children also block execution. Fonts are retained by family name but must already exist on the destination; fallback risk is shown for review. The preview is the converted result, not a promise of arbitrary Figma fidelity.

Image exports are pinned to the exact Figma version and retained before saving. Limits: 12 image layers per batch, 350 KB per PNG, 1.1 MB total unique exported bytes, 32 MP per image; the immutable database snapshot is capped at 2 MB. Larger assets/batches require smaller image layers or splitting the batch. No temporary Figma download URL is used as a lasting source.

## Release requirements

- Migration `20261210141722_website_figma_build.sql` (existing Website version/message storage; no project data migration).
- Updated `project-figma` Edge function and frontend.
- Updated broker route `/website-chat/figma-draft`.
- Updated `wordpress/anka-drafts` receiver including `figma-layers.php`, `.js` and `.css`. Its snapshot must report `figma_renderer: anka-figma-blocks-v1`; older receivers fail closed. Installation and explicit per-page draft grants are separate from app deployment.
- Existing reviewed publication and native design execution remain unchanged. Figma builds are draft-only in this release; there is no automatic publication grant.

No Home Sentra or Raahbaan pilot or client publication is authorized by this implementation. The different pilot site's identity remains pending.

## Verification

Node converter/mapping tests, Deno image transport tests, Python draft recovery/scope tests, disposable SQL save/reload/approval tests, and desktop/mobile browser fixtures are included. The existing WordPress CI fixture now exercises two editable Figma drafts, exact retry/reopen, rendered text/CTA/mobile typography, stale versions and cross-project rejection. Browser fixture APIs are synthetic; provider, database and receiver tests are reported separately.
