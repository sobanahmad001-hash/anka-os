# Team workspace release

One release owner coordinates database, server functions, frontend and the release decision. Record the candidate SHA, preview URL, target project, current migration ledger, function versions and rollback targets before promotion. Keep production on hold until the checks below are evidenced for that SHA.

## Validate the candidate

Run the ordinary CI suite and the following checks. The SQL scripts need a fresh, disposable PostgreSQL database with pgcrypto, role creation and schema privileges. They build synthetic actors and roll back. Never point them at a hosted application database.

```sh
npm ci
npm run lint
npm test
npm run build
node tests/assigned-design-card.mjs
node tests/team-release.mjs
deno check --frozen supabase/functions/project-figma/index.ts supabase/functions/context-chat-runner/index.ts supabase/functions/marketing-delivery/index.ts
deno test --frozen --allow-read=supabase/functions supabase/functions/project-figma/authorizationBoundary.test.ts supabase/functions/project-figma/copyLink.test.ts supabase/functions/context-chat-runner/*.test.ts
```

The team runner uses the assigned-card fixture and applies the seven workspace migrations together in order. Each suite starts at the same savepoint. For a single area use e.g. `node tests/team-release.mjs team-release-journey`. The journey installs the existing N1C task assignment guard and tests a new project, exact assignment, an approval, shared discussion and revoked access. The smaller fixtures substitute some organization, website, chat and delivery dependencies. They cannot prove the deployed Auth hook, real storage, actual API routing, provider receipts or production data compatibility.

## Stage in dependency order

1. Confirm the candidate includes PR #562 and the follow-up. Check for intervening changes to shared functions, migration versions and remote history. Review each pending migration with the release owner. Halt on unknown drift.
2. Verify recoverable backup and function and frontend rollback targets. Use a separate staging database with the real prior schema, Auth hook and pre-request guard. Use isolated test accounts and avoid client data, outbound messages, public posts or billable generation.
3. Apply missing migrations in this order. Skip an entry only after checking the target already has the identical migration.

| Version | Purpose |
| --- | --- |
| 20261216164937 | Project work roles and contributor API from #562 |
| 20261216170000 | Manager grants and governed project creation |
| 20261216170500 | Approved Figma selection |
| 20261216171000 | Copy, design, review and change requests |
| 20261216172000 | Scoped discussion, activity and AI context |
| 20261216173000 | Approved shared delivery and calendar checks |
| 20261216174000 | Work plans and personal queues |
| 20261216175000 | Figma source checks on save and reuse |

4. Verify ledger and API schema reload. Deploy `context-chat-runner`, `marketing-delivery` and `project-figma` from the same commit with their shared files and existing auth configuration. Test the candidate frontend against that staging stack. Avoid a main-branch merge that would publish the frontend before dependencies are ready.
5. Confirm an ordinary owner can still access projects and a restricted account lands in its workspace. Check the Sales login, existing designer entrance and project chat for regressions.

## Acceptance with separate sessions

- Use HomeSentra staging data or an isolated equivalent. Owner grants Marketing Manager access to a **dedicated contributor** under project settings and assigns the existing project. Sign in again after provisioning. Keep current operations-admin access, owner permissions and paid Workshop limits unchanged.
- Manager creates and activates a second project. Verify automatic management there and no access to an unrelated project. Assign existing restricted contributors to Content & Marketing and Design. Confirm the three roles have distinct daily views.
- Manager sets a writer, priority and deadline. Writer saves and reopens the homepage, submits, and posts a discussion message. Manager assigns a designer and approves copy. A contributor cannot choose the assignee. Confirm the correct task, copy and chat appear for that designer.
- Designer saves desktop/mobile frames and submits to the assigned manager. Request specific changes, reopen the feedback in the designer queue, resubmit, and approve the revision. Confirm the selected copy checksum and frame IDs in the Figma preview. A stale copy or previous frame must fail. Stop before public publication.
- Exercise the team discussion, mentions, activity and recovery across the three sessions. Use a test double for paid calls. Revoke one project grant and confirm old links, chat, AI context and work access close while the second project stays usable.
- Test an approved retained image from the designer with delegated marketing delivery. Use a mock destination, verify no private generation history appears and simulate lost responses without a second dispatch. Confirm scheduling does not report publication. Reconcile provider state before any retry. Separately test a text-only item.
- Capture pass/fail, actor role, project, version and sanitized receipts. Do not record tokens, personal details or credentials. Repeat the project journey on a separate brand before wider rollout.

## Release and recovery

Report outstanding failures to the coordinator. Require the production release decision before deploying. Repeat the verified order on the intended target, confirm frontend SHA, server function versions and migration ledger, then smoke-test before granting additional access. Verify no provider operation or spending limit changed incidentally.

If a check fails, stop promotion and new dispatches. Record any in-flight delivery IDs, reconcile ambiguous provider outcomes and preserve approval history. Remove new pilot bindings or grants as needed. Removing a project binding affects that project. Revoking manager access retains separate contributor grants and existing project bindings. Review those bindings before granting management again.

Restore the prior frontend and server versions together only after checking compatibility with the applied database changes. Keep new writes paused if the old build cannot interpret the new records. Prefer a reviewed forward database fix. Never drop tables or replay migrations to undo user activity. A database restore requires explicit approval and a reconciliation plan for writes made after the backup.
