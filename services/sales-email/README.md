# Sphere campaigns and Sales replies

Sphere Project Work is the campaign record. Choose Marketing → Calendar → Email → Manage email on an existing card. The calendar date is a plan. Saving a campaign uses the exact approved plain-text version from the work card. A change requires a fresh review. Confirm the revision and then schedule separately. The default zone is Asia/Karachi. Existing Reach limits and the Chicago weekday rule still apply.

## Branded HTML approval and delivery

Under Manage email, an owner or assigned project manager can select **Branded HTML** before a release is approved. Set the display brand, color, headline, inbox preview text and an optional button with an HTTPS destination. Phone (360 px) and desktop (600 px) previews use the same responsive document. The button is inert in the sandbox. This browser preview does not verify how an inbox provider renders the message.

Save newsletter layout records presentation fields, author, revision and the eligible Project Work version on this card. With no eligible copy, the preview uses labeled sample text that is never saved. When the source version changes, review the updated preview and save a fresh layout revision. Concurrent edits require a refresh. Selecting Plain text and confirming Restore plain text keeps the previous design and reopens the original workflow.

Save a campaign draft to pin the current copy and layout revision together. A layout change requires another save and approval. Active releases lock the format. The structured design permits only the saved branding, headline, preheader and HTTPS action. The delivery worker escapes the approved text, supports bullet lists and renders the link as an active button.

Apply the newsletter release migration before using delivery. HTML scheduling requires a recent HTML-capable worker heartbeat and reply sync. Legacy workers cannot dispatch branded campaigns. The worker rechecks the layout at claim and dispatch. The browser preview is an approximation. Check the provider footer, opt-out link, CTA and actual rendering with a separately authorized internal test before an audience release. Keep both processes disabled until authorized.

## Delivery boundaries

- The campaign uses one dedicated sender per project. It must be a working reply address, separate from private Sales accounts. The reply process imports **all new mail** arriving there. Use a dedicated campaign inbox without unrelated forwarding or personal mail.
- Only the owner records project list membership with consent evidence. Lists do not import prospects or subscribe anyone at the provider. The corresponding Reach subscribers must already be eligible. A change in provider membership blocks a mismatched send. An organization opt-out applies across campaigns. Handle provider unsubscribe and contact-level restrictions separately.
- An active project owner or an assigned marketing manager holding the specific sender grant can approve and schedule. The engagement needs active Marketing service. The server rechecks copy, grant, inbox health, suppression and audience before dispatch. Agency subscriptions do not automatically carry to another project.
- Sales → Communications → Campaign replies shows new messages. Only a unique existing CRM email match goes to the assigned representative. Missing, duplicate or unassigned matches need manager review. Create or correct contacts in Sales and refresh. Follow up from the appropriate Sales mailbox. The original inbound message stays in Campaign replies. It is separate from personal mailbox threads.
- Campaign attribution requires the original recipient address and subject, ignoring a reply prefix. The UI labels likely matches. A changed subject or multiple matching dispatches leaves the campaign unknown. The sender address is a routing hint, never proof of identity. Unhandled replies pause inclusion in later project campaigns for that address. Managers can suppress subscribers before resolving an opt-out. Team members should escalate requests for suppression before marking a message handled.

## Rollout

1. Stop the delivery process. Check for outstanding Reach drafts, approvals and dispatches. The migration refuses to switch an in-flight campaign. Review outstanding work individually. Never delete it to pass the check.
2. Apply the migration and ship the matching UI together. This does not configure, enroll, schedule or send email. Legacy campaign creation in Sales is closed. Personal Sales email remains available.
3. For an isolated test instance configure server secrets only. The intake process uses SALES_MAIL_SUPABASE_URL, SALES_MAIL_SERVICE_KEY, SPHERE_REPLY_PROJECT, SALES_REACH_SENDER and SPHERE_REPLY_PASSWORD. Set SPHERE_REPLY_SYNC=1 for this process only and run python services/sales-email/campaign_replies.py under a supervisor. It connects read-only to Hostinger IMAP. The initial cursor starts at the first successful connection. Review any earlier messages separately. A UID validity change stops processing for reconciliation. No attachment files are imported. Body extraction is limited to the first MiB of the source and 16,000 characters of text.
4. Check the reply heartbeat, then test one dedicated internal subscriber in an isolated environment. The existing delivery process uses SALES_MAIL_SUPABASE_URL, SALES_MAIL_SERVICE_KEY, SALES_REACH_ORG, SALES_REACH_SENDER, SALES_REACH_PROFILE, SALES_REACH_TOKEN and SALES_REACH_EMAIL_OPERATOR. One delivery worker per organization must match the configured sender. Leave SALES_REACH_DELIVERY unset until release is authorized. The current provider adapter supports one sender per worker. Validate a routing change before enabling any second project.
5. Verify the exact recipient, a real reply, an unknown sender, agent isolation, opt-out and subsequent hold before allowing a live audience. A provider acceptance alone is not proof of delivery. Keep the inbox process running when stopping outbound work to retain replies. To stop sending, disable the delivery process and cancel pending releases. Reconcile uncertain provider receipts before any retry. Preserve campaign history and mailbox cursors.

## Isolated checks

Run from the repository root. The synthetic SQL exercise needs @electric-sql/pglite 0.6.4 available to Node. It uses the repository's existing dispatch function and campaign tables with small identity and work fixtures. It never accesses a hosted database.

    node tests/sales/sphere_campaign.mjs
    python -B -m unittest discover -s services/sales-email
    python -B tests/sales/test_reach_transport.py
    node --test src/data/sphereCampaign.test.js src/data/workCardCalendarEntry.test.js src/data/marketingDestinationMounted.test.js src/data/salesContactSwitchMounted.test.js
