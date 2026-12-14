# Project Figma connection: operator setup and acceptance

This connector lets an authorized project manager connect one Figma file. Project
members use that binding for file reads, reviewed image exports and existing card
attachments. It does not change Figma designs, manage account permissions, publish
websites or initiate the HomeSentra pilot.

## One-time setup in an isolated environment

1. Create/configure a Figma OAuth app under the organization's control. Use an
   isolated test identity and synthetic design file. The operator owns app setup;
   no app or account is created by the fixture tests.
2. Enable only `file_content:read`. Register exactly
   `https://<test-supabase-host>/functions/v1/project-figma-connect` as a redirect.
   Use the appropriate app distribution mode for your test users. A draft app's
   audience is limited; publishing a public app requires Figma review.
3. Configure server secrets `FIGMA_OAUTH_CLIENT_ID`, `FIGMA_OAUTH_CLIENT_SECRET`,
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `APP_URL`.
   `APP_URL` must point to the isolated Anka frontend. Never put secrets in public
   configuration, Vite variables, project metadata or a file attachment.
4. Apply the reviewed schema with Vault installed and the existing project scope,
   integration connection and work-file migrations. The supplied
   `20261214172000_project_figma_authorization.sql` is an unmerged initial migration
   candidate: if it has already run anywhere, do not rewrite that history. Prepare
   a new forward migration for the function changes instead.
5. Deploy the matched `project-figma-connect` and `project-figma` functions. Preserve
   the callback function's `verify_jwt=false`: Figma's browser callback has no
   Anka JWT. Its POST start path still verifies the signed-in user explicitly;
   its GET path accepts only a single-use, short-lived server-held state. Keep
   `project-figma`'s ordinary user authentication intact.
6. In the isolated project's connectors settings, enter a Figma design URL and
   choose Connect with Figma. Consent opens in a browser. After consent the
   callback returns to the same project's overview/connectors settings, with a
   status only; token, code and verifier are not returned to the frontend.

Figma's OAuth grant covers file content accessible to the consenting Figma user;
the scope itself is not restricted to one file. Anka imposes the project/file
restriction on top: authenticated API calls are GET-only and address the exact
bound `/v1/files/<key>` or `/v1/images/<key>` endpoint. Export parameters retain the
reviewed source version. CDN image downloads receive no account credentials.
The project connection deliberately allows authorized team members to use the
manager's selected file; it is not a personal per-reader Figma login.

## Renewal and disconnect behavior

Tokens live in Vault, not in project settings. Figma maintains one access token
per app/user, so authorized bindings for that account share a token record. A
short database lease serializes refresh; revision checks reject an obsolete
refresh completion. A 401 permits one renewal/retry; a 403 stays an access denial.
Failed refresh releases only its matching lease and asks the user to reconnect.
Current project membership and active-project status are checked at token access.

Disconnect removes this project's stored authorization and pending sign-ins,
archives its connection and advances the binding revision. It removes the Vault
secret only when the Figma account has no remaining project bindings. Reconnect
with another account also removes an orphaned old account secret. Historical
attachments and saved source snapshots remain; disconnect grants no continuing
permission to fetch new content from that former binding.

This is a real revocation of Anka's stored project access, not a promise to revoke
the whole Figma app grant. Account-wide revocation must be performed by the user
in Figma and can affect other projects using the same account. No undocumented
provider revocation endpoint is assumed. Organization-managed legacy Figma token
connections retain their existing selection policy; this change does not erase
their organization-level credentials.

## Automated verification

From the checkout root:

```text
deno test --no-config --allow-read supabase/functions/_shared/projectFigmaAuthorization.test.ts supabase/functions/project-figma-connect/handler.test.ts supabase/functions/project-figma/authorizationBoundary.test.ts supabase/functions/project-figma/frames.test.ts supabase/functions/project-figma/buildAssets.test.ts supabase/functions/project-figma/workshopMedia.test.ts
node --test src/data/projectFigmaMounted.test.js
python tools/check-project-figma-authorization.py
```

The Node test optionally accepts `FIGMA_TEST_DEPENDENCIES` pointing to an existing
dependency checkout, otherwise it uses this checkout. The Python harness currently
uses the workspace's PostgreSQL 17 binary path; adjust that constant for another
machine. It owns a dedicated data directory/loopback port 30141 and stops that
server in `finally`. It uses actual candidate functions, actual project scope and
Drive-settings functions, and synthetic dependency tables. Vault is a plaintext
test double; the fixture does not prove encryption or complete hosted-schema
compatibility. It never connects to Supabase or Figma over the network.

## What still needs the real OAuth app

- Verify test-user eligibility, registered redirect, consent scope and successful
  callback binding; check cancellation by returning to settings if Figma does not
  redirect on rejection. Verify expired/replayed state cannot reconnect.
- Read a synthetic file and export a small reviewed image. Confirm exact file,
  frame and source version in reopened attachments. Change the Figma source and
  verify the old selection cannot be attached or imported as current.
- Exercise actual token expiry/401, shared-account renewal and provider revocation;
  verify refresh concurrency against the real app and reauthorization failure UI.
- Remove Figma sharing, then separately remove Anka project membership. Confirm
  subsequent reads/exports fail. Repeat using a second project and another org.
- Disconnect one shared-account project, confirm it cannot fetch again, and
  confirm the other project still works. Disconnect the last binding and inspect
  the real Vault lifecycle without exposing decrypted tokens in evidence.
- Confirm prior attachments remain visible as historical references after
  disconnect, and settings callback navigation works in the deployed frontend.
- Run combined schema/CI/security advisors and the full frontend build before
  release. Local CLI advisor invocation was unavailable in the restricted
  workspace because its telemetry initialization tried writing outside it;
  direct SQL ACL checks and the isolated database cases passed. No clean hosted
  security-advisor result is claimed.

Record exact release/schema revisions and redacted outcomes. This checklist does
not authorize production deployment, customer testing, design mapping changes,
Workshop original changes or WordPress bridge changes.

## Official references checked 2026-12-14

- [Figma OAuth apps](https://developers.figma.com/docs/rest-api/oauth-apps/): app
  audience, redirects, PKCE, exchange and reusable refresh behavior.
- [Figma authentication](https://developers.figma.com/docs/rest-api/authentication/):
  delegated OAuth and file-content scope.
- [Supabase Edge authentication](https://supabase.com/docs/guides/functions/auth):
  explicit credential verification and caller-scoped versus privileged clients.
