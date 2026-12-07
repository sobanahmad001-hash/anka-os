# Saved page design publication

The existing Website page card now exposes a separate publication flow beneath its draft execution. The signed-in project owner must also have the existing scoped release role and active Website implementation service. Draft approval does not authorize publication.

1. Save and reopen the exact approved native design as a WordPress draft.
2. Select an independently bound publication destination on the same origin. The receiver must advertise `anka-page-design-publication-v1` and its renderer checksum.
3. The server reads the saved design and asks the fixed Anka broker to prepare it read-only. The existing draft must match the rendered title, blocks, page/card/site, approved images and saved reply.
4. Record desktop/mobile QA evidence, then separately approve that source for publication. Both records are immutable and expire after 24 hours.
5. Inspect the current destination and confirm the exact create/replace operation. The existing review/command journal handles dispatch, concurrency, backups, receipt recovery and rollback. A retry never redispatches an uncertain command.

Publication retains the current site theme and existing SEO description. The selected page uses the packaged native renderer; no unrelated page or front-page setting is changed. Successful receipts are appended to the original Work card. If that append fails, recovery retries the card receipt without resending publication.

## Release requirements

- Apply `website_design_publication` after the Website design workspace and existing native image approval migrations.
- Deploy `website-publication` with JWT verification enabled and its relative dependencies.
- The separately enabled receiver package is `wordpress/anka-publication`, version 1.1.0, including `design-source.php`, `design-renderer.php`, the renderer directory and licensed fonts. Base publication identity remains protocol-compatible with version 1.0.0; the additive capability advertises the saved-design renderer separately.
- Existing release connection, origin allowlist, scoped WordPress credential and explicit target binding are still required. A draft-only receiver or unbound project displays its limitation and cannot publish.
- Installing or enabling a client receiver and publishing client content are separate owner actions, not part of this application rollout.

## Verification

`websiteDesignPublication.test.js` and `websitePublicationReview.test.js` cover source and approval identity. `websiteDesignPublicationService.test.ts` verifies signed-in source reads and the fixed broker prepare route; `website-publication/index.test.ts` retains command/recovery boundary coverage. `test-website-design-publication.sql` exercises the migration in a disposable database with synthetic dependency adapters. `website-design-publication-browser.cjs` covers separate confirmations and one publication request across reopen at 1440 and 390 pixels.

`check-website-design-publication-wordpress.mjs` runs the shared review/bundle/command code against disposable WordPress 7.1.3 / PHP 8.3: anonymous denial, altered source denial, actual selected-page publication, SEO preservation, unchanged other pages, identical retry, public native rendering and explicit rollback. No client credentials or client writes are used. These layers are verified separately; the fixture is not a live client publication acceptance.

