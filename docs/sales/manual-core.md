# Sales CRM implementation checklist

The revised December 8 brief governs Sales. Start with manual entry and a single Sales destination inside the signed-in OS layout. Use the existing AuthContext and Supabase client, the OS user directory and Workshop client/project identities. Verify the applicable organization membership, document access and project creation contracts before wiring writes.

Companies have many contacts and deals. A deal can have multiple contacts. One activity or task can refer to several records. Store an activity and its optional next task in one transaction. Track changes to owners and stages. Keep stage outcome separate from editable stage labels. Aggregate commercial values by currency.

Present Dashboard, Contacts, Companies, Deals, Tasks and Settings within Sales. Open activities and attachments from their related records. Store views per user. Enforce visibility for reads, writes, exports and related-record lookup on the server.

Workshop handoff is a separate action on a won deal. Capture the chosen client, project, contacts, notes and documents. Commit the link and any new delivery records atomically with retry protection.

| Milestone | Verified completion |
| --- | ---: |
| Revised scope and initial reuse plan | 100% |
| Usable manual core | 0% |
| All eight acceptance checks on representative fixtures | 0% |
| CI, deployment and signed-in desktop/mobile verification | 0% |
| Confirmed connections and permission-scoped AI | 0% |

Acceptance evidence must cover record associations, board/table/history agreement, shared activity timelines, task lifecycle, search and configurable views, retry-safe CSV, retry-safe Workshop handoff, and persistence/permissions/dashboard drilldowns. Use disposable fixtures for two reps and an administrator. Record a deployment URL and signed-in observations after release.
