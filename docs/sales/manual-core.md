# Sales CRM implementation checklist

The revised December 8 brief governs Sales. Start with manual entry and a single Sales destination inside the signed-in OS layout. Use the existing AuthContext and Supabase client, the OS user directory and Workshop client/project identities. Verify the applicable organization membership, document access and project creation contracts before wiring writes.

Companies have many contacts and deals. A deal can have multiple contacts. One activity or task can refer to several records. Store an activity and its optional next task in one transaction. Track changes to owners and stages. Keep stage outcome separate from editable stage labels. Aggregate commercial values by currency.

Present Dashboard, Contacts, Companies, Deals, Tasks and Settings within Sales. Open activities and attachments from their related records. Store views per user. Enforce visibility for reads, writes, exports and related-record lookup on the server.

Workshop handoff is a separate action on a won deal. Capture the chosen client, project, contacts, notes and documents. Commit the link and any new delivery records atomically with retry protection.

| Checkpoint | Verified completion |
| --- | ---: |
| Revised scope and initial reuse plan | 100% |
| First manual release deployed and opened signed in | 100% |
| PostgreSQL and CSV fixture suites on the released core | 100% |
| Approved duplicate combination deployed | 100% |
| Desktop and 390-pixel mobile record view checked | 100% |
| R487 disposable company, contact and deal archived | 100% |
| Connected mail, calendar, dialer and lead sources | 0% |
| CRM-specific AI suggestions | 0% |

## Acceptance evidence

1. Production QA created and reopened contact, company and deal records, linked both contact and company on the deal, and reopened the related contact.
2. Production QA changed a deal from New to Proposal and verified the saved stage after refresh. The PostgreSQL suite verifies admin owner reassignment and stage history.
3. Production QA logged a call on the deal and saw the same summary on the contact timeline. Database fixtures exercise shared meeting history and atomic activity-plus-task retry.
4. The PostgreSQL suite verifies overdue detection, rescheduling, priority and completion. The signed-in production due-date test identified a form submission issue corrected in PR 491. A second live task write was intentionally omitted after cleanup.
5. Database fixtures verify private saved views, custom field value preservation on retirement and bulk updates. Production showed list search, filters, configurable fields and saved-view controls.
6. The CSV suite covers quoted delimiters and newlines, malformed quotes and spreadsheet formula escaping. PostgreSQL fixtures verify imported links, duplicate warnings and safe retries. Production exposed the file chooser; file import was verified with isolated fixtures.
7. The PostgreSQL suite exercises handoff retries, preserved selected text and one resulting client/project against isolated Workshop contracts. Production schema inspection verified both canonical Workshop API signatures. No delivery work was created in production for QA.
8. Refresh persistence and a signed-in zero-record dashboard after fixture cleanup were verified in production. A 390-pixel viewport showed no horizontal overflow in the record workspace. The PostgreSQL suite tests two reps, a reader and an administrator.

Production URL: https://anka-os.vercel.app/sphere/sales

External dependencies are the approved Hostinger mailbox and supported access method, calendar account, dialer and approved lead sources. No live lead imports or external sales messages were used. The client portal stays outside this release.
