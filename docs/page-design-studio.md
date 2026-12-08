# Page design studio and site canvas

Branding & Design → Page design opens the entire project inventory. Every page has paired desktop/mobile views of its latest native design, or an explicit undesigned state. Saved product-tree placements supply parent labels. Missing hierarchy remains at the root; URL shape is not treated as an approved hierarchy. Frames and image originals load near the viewport and pause off-screen. Scroll, zoom and selection survive page focus/back.

The selected page uses its existing inventory identity, canonical Work link and immutable Website chat design versions. Section alternatives save through `save_website_design_section`; copy and URLs are unchanged. Manual editing, imagery, draft approvals and execution reuse existing controls. Mobile Preview/Chat preserves the composer and selected section. Visual chat edits are bounded server-side to one section's layout, with saved copy, URLs, brand tokens, media and other sections retained. Protected manual sections remain protected. Stale parents are rejected before dispatch and again on append.

Child creation accepts one to five pages under a selected or uniquely named parent, for example “Create three children under Buyer: Financing, Viewing homes, Making an offer”. It previews titles, paths, conflicts and exact parent template. Without supplied titles it suggests clearly marked scaffold titles. This is deterministic request parsing, not an AI research/content generation claim. Owner confirmation creates inventory, canonical Work cards, hierarchy placement and native editable design drafts in one transaction. Copy is visibly marked as draft scaffolding; layout and brand context are inherited. Targets remain undecided. Exact retry returns the original batch receipt. Failure rolls back every child. A lost confirmation response can be recovered from the same session's pending request.

Child-specific research is not inherited as verified evidence. The saved parent research reference is a template source only, and the brief explicitly marks child copy, audience and targets unverified. Section visual chat and manual editing work on the child version. Fresh research remains the existing page-card research workflow.

## Limits

- Parent must already have a current native design and linked canonical Work card. Root creation/import uses the existing inventory form. Batch creation is restricted to the project owner and ordinary Website write authority.
- Existing approved originals and WordPress media use existing verified loaders. Higgsfield generation remains available only through the already-supported project image workflow. This change adds no upload receiver or generation entitlement.
- Figma is optional. WordPress drafting requires explicit approval of the exact saved version and a supported scoped receiver. This release does not publish client content.
- Canvas arrangements are navigation state, not a new design record. A single version supplies both breakpoints. Large inventories retain all page headings but instantiate visuals lazily.

## Verification

`node --test src/data/pageDesignStudio.test.js src/data/websiteDesignVersions.test.js src/data/websiteNativeDesignPreview.test.js src/data/websitePageDesign.test.js`

`deno test --frozen supabase/functions/_shared/pageDesignStudio.test.ts`

Run `vite --config tools/page-design-studio.vite.mjs`, then `node tools/page-design-studio-browser.mjs` with optional `PLAYWRIGHT_PATH`, `CHROME_PATH`, `QA_URL`, and `QA_OUTPUT`. The fixture uses synthetic pages and mocked app/provider dependencies; it makes no paid request or client write. It exercises eight pages, actual responsive renderer, scoped section request, draft retention, copy/URL preservation, apply/reopen, stale rejection and canvas position at 1440 and 390 pixels.

The migration was additionally exercised against isolated PostgreSQL with synthetic repository dependencies: preparation does not create pages; three-child confirmation, canonical counts, immutable edit/reopen, exact retry, conflict preview/recheck, foreign actor rejection and mid-batch rollback passed. Hosted verification must be reported separately from fixture coverage.
