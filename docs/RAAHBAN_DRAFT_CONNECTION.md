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
