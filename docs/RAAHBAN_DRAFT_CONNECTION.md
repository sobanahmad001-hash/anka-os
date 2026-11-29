# Raahban draft-only connection

Project: a4556902-376b-4c5f-b1ca-f1b5a9fadb90. Origin: https://rahbaanproperties.com.
Do not use the separate project named rahbaan, Anka Sphere's card, credential or grant.

The broker accepts BROKER_WORDPRESS_ROUTES as a private JSON array of objects with
organization_id, project_id, origin, site_id, user and password. Explicit routes
are selected by both organization and project. The existing four BROKER_WORDPRESS_*
settings remain the legacy destination; its exact SQL grant/origin/site validation
still runs before any external request. Unknown or mismatched grants fail closed.
Do not put real route credentials in source, logs, chat or Work notes.

On a live WordPress host the receiver remains denied unless an administrator
configures ANKA_DRAFT_ONLY_ORIGIN to the exact HTTPS home origin and
ANKA_DRAFT_ALLOWED_CARDS to the exact canonical card keys. ANKA_DRAFT_SCOPE and
ANKA_DRAFT_ADOPTIONS remain required. Empty adoptions allow create-once for a new
allowlisted card. Do not set WP_ENVIRONMENT_TYPE=staging on the live site.
The dedicated account needs only read and anka_edit_staging_drafts; no publishing,
normal page editing, plugin management or administrator capability.

Activation still requires a verified project-specific connection, site identity,
canonical target binding, explicit expiring actor/client/card grant and project
OAuth consent. Do not install a guessed card key: Website inventory page IDs are
not Work card IDs. The branding manager owns creation of the canonical Work card.

Local validation: 15 broker tests; 35 existing disposable WordPress checks; 8
production-environment disposable checks. Covered exact routing, wrong destination
grant denial before receiver, default live-host denial, moved host denial, wrong
card denial, draft creation/retry and unchanged public page. A bound page later
published by a human cannot be changed through this endpoint.

Hosted acceptance remains separate: install reviewed receiver, privately provision
credential, configure routing and grant, read/save/reopen/retry identical arguments,
compare actual WordPress and Work receipt/version counts. No publication authorized.

## Draft receiver target binding (receiver 0.1.3)

The legacy anka-stage inspector is not compatible with this draft-only receiver.
Do not label a live host as staging, manufacture an integration test result, copy
the credential into another store, or insert a fake website_staging_targets row.
The additive migration 20261129111121_hybrid_wordpress_draft_targets.sql provides
a private alternative target. Existing Anka staging targets and checks remain.

After release review, install receiver 0.1.3 on the approved host. In the existing
broker runtime run the operator-only inspect_wordpress_route.py with explicit
--organization-id, --project-id, --card-kind and --card-id. The helper selects the
configured route, refuses redirects, authenticates with its credential in place,
and prints only the verified identity. It performs no save and is not an MCP tool.
It rejects an account with ordinary page-editing or publishing capability.

A database administrator then records that exact identity in
private.hybrid_wordpress_draft_targets with the verified founder/client IDs and
verified_by identifying the actual authorizing organization owner. Use a fixed
target UUID for the reviewed installation. Read it before retrying; never renew
verified_at or expiry while recovering the same installation. Populate the
existing hybrid_wordpress_grants row with draft_target_id and null target_id,
an expiry no later than verified_at plus seven days, and the exact same
actor/client/org/project/card. No public or service-role access is granted to
either table. OAuth project consent is a separate normal signed-in user action;
do not synthesize it in an administrative query.

The runtime requires both current project/card write access and OAuth save consent,
the exact actor/client/card target, a nonrevoked target and grant, a nonarchived
project, a currently active owner/admin verifier and the bounded expiry. The broker
also compares the returned origin/site to its operator-configured route before
using its credential. Revocation takes effect on reads and historical retries.

Release gates: reviewed migration, receiver package and broker image (the image
includes the operator helper); then actual identity inspection, target/grant install,
normal Raahban OAuth consent and save/read/retry with independent receipt counts.
Local tests do not establish hosted acceptance or visual implementation.
