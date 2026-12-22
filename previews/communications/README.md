# Anka Sales Communications preview

Run `npm ci` then `npm run dev`. Open `/previews/communications/index.html` on the development server. Run `node --test src/data/salesConversations.test.js` to check the presentation model.

This is an isolated design preview. The entry point uses fictitious records in memory. No production route imports it. It has no Supabase, IMAP, SMTP, AI or Telnyx client. Refresh resets the session. The role selector illustrates the intended display using sample data only. It does not grant or enforce real permissions.

## Acceptance journey

1. Open Maya's brief and compare the last call with the more recent email. The promise must remain visible.
2. Reply, save the draft, open Drafts, then simulate sending. Check Sent and switch to Manager. The agent's subject and message body must stay private.
3. Open Leo under Calls. Check that the missed attempt and earlier conversation are distinct. Simulate a call, add notes, end the call, log an outcome, and use Save & Next.
4. Check replies twice. One sample incoming message appears, also simulated automatically after 90 seconds in a visible tab. Confirm the email-only restrictions and blocked contact behavior. Verify mobile back navigation.

## Before any release

- Reuse the contact ownership and communication history checks in sales_work_board, sales_call_context and sales_communications. Load the latest call separately if it falls outside the recent activity page. Only display authorized summaries or saved agent notes. No conversation should be inferred from a dial event.
- Keep the existing checked dialer, call outcome reconciliation, permission checks, suppression and consent controls. Link new outcomes to call attempts. Reconcile existing promises before creating follow-ups.
- Manager mail needs server-side authorization for the manager's own mailbox and accessible contacts only. Do not expose another actor's message content or subjects in API responses or search. Current production transport is restricted to assigned agents.
- Use the verified Hostinger connection, request deduplication and per-contact cursors. Persist drafts privately and bound reply checks to identifiable contacts. Validate reassignment, opt-outs, disconnects and uncertain delivery before any real use.
- No SMS. No automatic sending. Suggest draft uses a local template. Adding a model, live sync or provider charges requires a separate release decision.
