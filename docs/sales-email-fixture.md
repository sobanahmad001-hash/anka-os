# Sales email build and fixture verification

This change is for build and test. Production delivery, credentials, migrations and jobs have separate activation steps.

## Agent mail

Individual agent email uses sales-mailbox-connect for connection, status, history, sending and on-demand reply checks. It validates the signed-in Sales rep, uses the existing Vault-backed sales_mail_transport RPC and sends plain text through Hostinger TLS to one server-selected recipient. The composer confirms that address before dispatch. The server never automatically resubmits an uncertain delivery. Check replies reads matching messages received since connection in batches of ten, without marking them read. Message previews use the first 192 KiB of each raw message. Attachments are not imported. A unique recipient address is required for sync. The agent must explicitly click Send email or Send reply.

Deploy `supabase/functions/sales-mailbox-connect/index.ts` and its sibling `hostinger.ts` together. The function uses the project's automatically injected Supabase URL and keys and has no package imports. The separate SMTP/IMAP transport and Reach worker can be activated after owner acceptance. The owner's manager login can review campaigns. Mailbox acceptance uses a Sales agent login under My Day.

My Day → My email connects one Hostinger work mailbox per Sales agent. The contact screen offers compose, reply and on-demand inbox sync. The API derives the recipient from one currently assigned contact. It rejects recipient overrides and additional fields. Mailbox passwords are stored in Vault. Full text and message headers stay in private mailbox tables. The shared Sales activity timeline records direction and time.

A send UUID reserves one immutable submission before SMTP. A lost acknowledgement can be checked using the same UUID. Ambiguous submissions stay held for review. Sync uses read-only IMAP, UIDVALIDITY, UID checkpoints, sender and recipient checks, and Message-ID deduplication. Reconnecting verifies both IMAP and SMTP before updating the credential. Inbox sync is contact-scoped. Attachments remain in the provider mailbox.

The separate legacy Vercel Python fixture is not used by the agent UI. It uses the standard library. Backend-only settings are SALES_MAIL_SUPABASE_URL, SALES_MAIL_SERVICE_KEY, SALES_MAIL_DOMAINS, SALES_MAIL_CONNECT and SALES_MAIL_DELIVERY. Keep flags unset during build/test. Only enable an approved environment after verifying account ownership, the sender's permissions and an internal test mailbox. Hostinger endpoints use SMTP over TLS on 465 and IMAP over TLS on 993. [Hostinger account configuration](https://www.hostinger.com/support/1575756-how-to-get-email-account-configuration-details-for-hostinger-email/)

## Reach campaigns

Sales manager, organization operations admin and system owner can use Email campaigns. Individual Sales agents have no campaign or audience access. The campaign table and consent, approval and dispatch records are private. Both project Email and primary Marketing calendar views project one campaign identity through the same role-checked RPC. Calendar links point to the authorized campaign editor.

Record dated consent and its evidence, select recipients, compose and preview, approve a saved revision, then schedule it in the chosen time zone. Editing an approved draft requires fresh approval. Consent revocation survives repeated intake. A changed audience blocks the entire dispatch for review. The worker also checks Sales contact suppression. Cancellation remains available through preparation. Dispatch reservation is the cut-off.

Run `python3 services/sales-email/reach_worker.py` as a durable process, or invoke its `--once` mode from an external scheduler. The job state is stored in Postgres. Production requires a separately configured process, an isolated organization/profile mapping, authorized sender, Reach token and verified equality operator for the profile's email filter. Secrets and flags belong only on the server. SALES_REACH_DELIVERY defaults off. The worker creates a template and draft, targets an exact email segment, verifies provider membership and subscription, then reserves the schedule and invokes send-now once. Unknown receipts are reconciled by reading provider status. Acceptance and recipient delivery are separate.

The ledger reserves 500 recipients per Chicago working day, 500 unique recipients per calendar month and 3,500 monthly emails including ambiguous attempts. These limits cover this Anka worker. Reconcile external usage, sender verification, provider-specific segment limits, permissioned Reach contacts and independent provider suppressions before live activation. The integration neither imports the historical real estate list nor subscribes people to Reach. [Reach campaigns](https://github.com/hostinger/api-python-sdk/blob/main/docs/ReachCampaignsApi.md) · [Reach segments](https://github.com/hostinger/api-python-sdk/blob/main/docs/ReachSegmentsApi.md)

## Tested

The fixture used disposable GoTrue sessions, PostgREST and PostgreSQL with Sales permission routines. The two agent mailboxes used real SMTP and IMAP exchanges over loopback TLS. Tests covered mailbox reconnect, individual sender, single recipient, inferred contact address, private message access, threaded reply, timeline, retries and ambiguous acknowledgement. Campaign tests exercised manager/admin/owner access, agent and cross-organization denial, calendar projection, a fake clock, two concurrent workers, cancellation, late unsubscribe and ambiguous dispatch reconciliation. The manager and agent browser forms were exercised at 320 and 1366 pixels. Four contact note/follow-up checks exercised the integrated incident fix.

The signed fixture scripts under tests/sales require a fresh local Sales stack with the two migrations, loopback AUTH_URL and API_URL, a disposable QA_PG container and its temporary QA_SECRET. Live Hostinger mailbox authentication, external email delivery and live Reach rendering or delivery have not been exercised.
