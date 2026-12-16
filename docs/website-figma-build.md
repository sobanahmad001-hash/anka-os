# Build from Figma

Website designs opens a list of project pages. Each page opens its Figma design and WordPress draft handoff. The previous Anka canvas and saved native versions remain accessible in their history sections.

## Review and execution

1. Select distinct desktop/mobile frames for existing inventory pages (up to 24 pages per atomic batch). Preview the converted content and page mapping.
   Open **Choose Workshop media** on the page and select an approved PNG for a desktop or mobile image layer. Enter its alt text. For a video, use **Add a Workshop video using this poster**, select a playable MP4 original (up to 10 MiB), and share it for review on this page. Designers can download the PNG with **Download original for Figma** and the MP4 with **Download original** on its Workshop generation. Save the placement and review both breakpoints. The page owner approves the exact clip and poster together before saving the WordPress draft.
2. Where a page has approved copy, select its version alongside the desktop and mobile frames. The newest approved copy is selected initially. Save the reviewed source versions. Anka checks the bound Figma revision and records the selected copy version and its checksum with the layout, media, frame IDs and Work card. Opening the saved build compares its recorded copy against each layout, even after a newer version is approved.
3. The project owner reviews both breakpoints and every limitation, then approves one exact source checksum for a verified page-specific WordPress draft target. Approval expires after 24 hours. Publication requires its own destination, verification and approval.
4. Save/reopen/retry uses the existing draft pipeline, receiver revision check, original request ID and canonical Work audit. Retained images are imported by checksum through the existing media receiver. Draft revision receipts remain available on the same Work card across devices. Reopen WordPress draft renders the saved blocks with the WordPress receiver, with desktop and mobile viewports inside Anka.

## Supported conversion

Editable Figma layer blocks preserve plain text, explicitly named H1–H6 layers, text hyperlinks, nested horizontal/vertical Auto Layout, spacing/padding, solid fills/borders, typography, rounded rectangles and retained image-layer exports. Desktop/mobile source trees remain separate editable variants inside one saved page build, shown at their respective viewport widths. Shared text is therefore editable in each breakpoint; this first renderer does not synchronize edits between variants or back to Figma.

Prototype interactions, masks, free-positioned/absolute children, rotated layers, effects, gradients/multiple paints, dashed strokes, mixed rich text and unsupported node types block execution. Image-filled containers with visible children also block execution. Fonts are retained by family name but must already exist on the destination; fallback risk is shown for review. The preview is the converted result, not a promise of arbitrary Figma fidelity.

Image exports are pinned to the exact Figma version and retained before saving. Limits: 12 image layers per batch, 350 KB per PNG, 1.1 MB total unique exported bytes, 32 MP per image; the immutable database snapshot is capped at 2 MB. Larger assets/batches require smaller image layers or splitting the batch. No temporary Figma download URL is used as a lasting source.

## Release requirements

Workshop PNGs (up to 10 MiB and 32 MP) use reduced-size previews. A retained Workshop MP4 needs an explicit share for the selected page and a separately approved PNG poster. Deploy migration `20261214214500_website_workshop_video_shares.sql` to enable page sharing. The broker verifies each full original by checksum and imports or reuses the matching WordPress attachment. The draft and approved public page display an editable video block with playback controls. In isolated fixtures, the MP4 played at desktop and mobile widths, and WordPress 7.1.3 rendered the paired clip and poster through draft review and approved publication.

- Migration `20261210141722_website_figma_build.sql` (existing Website version/message storage; no project data migration).
- Updated `project-figma` Edge function and frontend.
- Updated broker route `/website-chat/figma-draft`.
- Updated `wordpress/anka-drafts` receiver including `figma-layers.php`, `.js` and `.css`. Its snapshot must report `figma_renderer: anka-figma-blocks-v1`; older receivers fail closed. Installation and explicit per-page draft grants are separate from app deployment.
- Migration `20261214214000_figma_page_publication.sql`, the updated `website-publication` Edge function and the `wordpress/anka-publication` receiver enable the separately approved Figma publication flow.

## WordPress site themes

**Keep current theme** applies one approved Figma design to its selected public page. The publisher preserves the global theme and existing SEO metadata. It refuses to replace a page containing a form, shortcode, custom template or unsupported functional block.

**Use Figma site theme** builds a reusable six-file WordPress block theme. In both source frames, put a named Header group first and a named Footer group last. Each Header needs a working text link. The publisher uses these exact sections as header and footer template parts, keeps the body as editable page blocks, and takes the site colors and font from the reviewed Figma design. Later pages with equivalent shared sections and visual settings can keep the installed theme and reuse its template parts.

Open the private WordPress theme preview to review the shared parts, links and page at each breakpoint. The preview uses WordPress to render the candidate files and the saved body while the current theme serves the public site. Inspect the listed pages and posts before confirming a site-wide change. Publication verifies the same source, preview, receiver, site inventory and six-file theme fingerprint before activating the compiled theme. The original draft and revisions remain available, and rollback restores the previous theme and page content.

## Verification

Node converter/mapping tests, Deno image transport tests, Python draft recovery/scope tests, disposable SQL save/reload/approval tests, and desktop/mobile browser fixtures are included. The existing WordPress CI fixture now exercises two editable Figma drafts, exact retry/reopen, rendered text/CTA/mobile typography, stale versions and cross-project rejection. Browser fixture APIs are synthetic; provider, database and receiver tests are reported separately.
## Project-paired private drafts

A project owner can open a saved Figma build on its Work card, review the connected WordPress site and intended page path, then choose **Create or reopen private draft**. This creates a separate unpublished page for that card. The same action reopens it and renews the seven-day draft grant. The owner can then approve the saved Figma version, save the private draft and open its desktop or mobile preview.

In project Settings, download the **Anka WordPress Connector**. Install and activate that single ZIP in WordPress, then approve the project connection as the site administrator. The ZIP includes the pairing, publication and editable draft modules. The site must have transactional WordPress tables.

For release operators, set the same random 64-character lowercase hex `ANKA_PAIRED_DRAFT_RELAY_KEY` in the broker and the JWT-protected `website-private-draft` Edge deployment. Configure this key once per Anka installation. Store WordPress credentials only in the project connector. The broker uses its authenticated owner session and the internal relay for this route.


## Full-size export and WordPress review

Apply the figma_original_exports migration before deploying project-figma. Deploy website-publication as well. Keep the existing broker and signed connector. The function retains small PNGs inline and saves larger 1× exports privately, keyed by project, page and digest. The original-media transport uses a reserved UUIDv8 identifier. The broker still checks the entire SHA-256 before import. Retrying review or save reuses identical exports. Preview also retains private originals. These exports currently have no automated garbage collection.

Install the wordpress/anka-figma-review directory as a separate WordPress plugin on each participating site. Do not commit client photos, font files or profile.json. The extension works without a profile for newly compiled pages. The active site must supply the licensed fonts. New measured stacks reflow into editable rows and columns. Art-directed scenes with ambiguous overlaps keep their source positions. Review these manually. The app preview remains indicative. The saved WordPress draft is the acceptance surface.

Open Tools → Anka Figma review as a page editor and select the exact saved draft. Check all six widths. The browser verifies visible headings, clipping, text collisions, image resolution and loaded font families. This is a browser review attestation by the signed-in editor, not independent visual certification. Compare the rendered page to the approved desktop and mobile frames. Existing manager approval and publication permissions still apply. A successful review expires in 24 hours or after changes to the draft or reviewer code. The companion checks new Figma publications only. It does not authorize publication. Rollback and receipt recovery remain available. Deactivating this plugin removes its rendering and additional local gate.

For recovery of a legacy downsampled draft only, a private site installation may bundle a layout plan and WebP crops from the approved release. That preview is always held for a fresh build. It does not rewrite the historical signed source. The profile may include section heights and image counts for reference checks at design sizes. Legacy thumbnail builds must be recreated using the full-size exporter.
