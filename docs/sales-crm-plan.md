# Sales CRM delivery plan

Baseline [6a5ba5c](https://github.com/sobanahmad001-hash/anka-os/commit/6a5ba5ce9afed611a0d7918c97da14284e1ac1ca) · 21 December 2026

## Decisions

One CRM supports multiple businesses. A customer can have one identity and separate relationships, deals and timelines for each business. The three operating roles are Business Development Agent, Business Development Manager and Owner. Appointment booking and full-cycle selling are permission levels for the same agent. A manager may grant individual steps within the business they manage. The employee designation stays intact.

Calls, individual emails, LinkedIn, WhatsApp and meetings are ways to communicate. Website inquiries, referrals and agency partnerships describe origin or relationship. Keep these dimensions separate so a referral can be contacted by email and later by phone. Personal freelance work is excluded. AI is optional. Existing outreach, provider spend limits, assignment review and contact restrictions stay in force.

## Gap analysis and build order

The first phase changes presentation and contact selection only. Later phases are proposed work. Each phase includes an acceptance check.

| Phase | What exists | Gap and action | Proof |
| --- | --- | --- | --- |
| 1. My Day | SalesWorkBoard, WorkshopDay, calendar, contact brief, mailbox, outcome form and retry keys | Both next picks depend on eligible calls. Use one list for reviewing owned records, surface promises and replies, separate later activity from overdue items, keep meeting and dial controls independent. | Review research, request a simulated call, record an outcome, retry a failed save, advance to email-only work. Verify no duplicate, no auto-dial, and no double completion. |
| 2. Business access | Organization membership, sales_access, sales_invited_role, agent pause/restore and two workspace shells | Existing access is broad. Bind businesses to the existing organization and People identities. Check active membership and operation permissions in database functions, row policies and provider calls, then render the same decisions in both shells. Verify invitation delivery separately. | One agent can book only in business B and close in A. Test direct requests, role switches, revoked sessions, reassignment and absence of a grant. Never expand access during migration. |
| 3. Customer ownership | Companies, contacts, prospect pool, matching, merge, imports, territory controls, manager allocation and self-entry | Keep identity within an authorized organization. Attach business-specific ownership, territory, activity and consent scope. Resolve duplicate candidates with manager review. Preserve open commitments on transfer. | One company, two restricted sales histories. Search, export, links, AI context and duplicate messages reveal no unauthorized records. Reimport does not reassign or duplicate. No automatic batch assignment. |
| 4. Agent workspace | SalesOnlyWorkspace, SalesWorkspace, communications, mailbox, timeline, calendar, research and assistant | Consolidate duplicate activity entry. Put My Day, Inbox, Leads, Contacts, permitted Deals and Calendar in one navigation model. Make send and log distinct. Keep a brief visible with deeper research on demand. Start non-integrated channels as explicit manual logs. | An agent completes call, email, reply and meeting paths without chat. Verify mail synchronization, consent, stop flags, history, failed sends, time zones, drafts and mobile layout. |
| 5. Business pipelines | SalesPipelines, sales_work_action, meeting acceptance, deal decisions and SalesDelivery | Closer selection currently requires management access. Bind pipeline and service catalog per business. Apply separate discovery, proposal, pricing, negotiation, closing and handoff grants. Keep existing delivery approvals. | Appointment-only agent books with an allowed closer. A qualified agent handles discovery through won or lost. Only qualified opportunities enter revenue. A won deal reaches the correct delivery team once. |
| 6. Management and rollout | Team dashboard, lead review, provider controls, reporting and AI tools | Keep settings in management. Consolidate manager exceptions, unreconciled promises, reply time, meetings held, qualified deals and revenue by business. Count verified activity once. Remove redundant entry points only after equivalent paths pass. | Reconcile outcomes against history. Test owner, manager and both agent permission sets on phone and desktop. Compare migrated totals and ownership, run repository checks, pilot with a training agent, verify rollback, then seek a separate release decision. |

## Implementation constraints and verification

Reuse the current contact and activity model, work board, channel adapters, deduplication, task links and receipt keys. Adding an independent CRM would duplicate customer records and require a second permission system. Configure pipelines first. Build only the missing authorization and relationship boundaries. Defer new paid integrations, autonomous outreach and predictive scoring.

For the first phase, review means later activity exists. It does not prove fulfillment. Keep a promise open until the agent reconciles it. The queue ranks due promises, waiting replies, follow-ups and first contact. Scheduled meetings appear separately. Opening a contact does not authorize sending or dialing. Keep the existing phone eligibility rules for call preparation.

Run the focused Sales tests, repository tests, lint and build before release. Check an empty queue, waiting team task, restricted channel, declined record, appointment, lost connection and safe retry with synthetic data. Exercise owner and restricted shells. Verify branch head, deployment revision and actual agent acceptance separately. Phase 1 has no database migration and can be reverted independently.
