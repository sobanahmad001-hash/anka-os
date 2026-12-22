# Company workspace · staged release

**Keep this branch out of production until fresh backups are verified.** The live owner overview is independent. This branch adds write paths and changes the session scope function. Do not apply the migration to test the UI on a production project.

- Run node tests, lint and build. In a disposable workspace with @electric-sql/pglite available, run `node tests/company-workspace.cjs`. The fixture uses synthetic identities, a mock Sphere project creator and a rolled-back transaction. It cannot establish hosted authentication hook behavior.
- Recompare the migration against current token hooks, request guard and Sales board. Confirm the new guard keeps all later permission changes. Check the live hook binding and test concurrent phone and desktop sessions on an isolated project. Verify sign-out, suspension and revoked project or source access. Check the existing ChatGPT connector separately.
- Use the companion HRM and Diversify changes. Test the verified pairing flow with a designated administrator in both systems. Never match by a person's name. Exercise a leave request and its review, a revision change during an engineering review and a lost receipt during project kickoff. Confirm that each repeated action has one source record.
- Keep private records in their source. A Sales administrator must choose the destination. An engineering owner must choose the correct active project. Existing Sphere acceptance remains separate for a combined engagement.
- If a transaction is uncertain, inspect its original receipt before retrying. To roll back, disable ticket issuance and routing, revert app changes and restore the immediately prior session functions and Sales board from the reviewed database revision. Retain receipts, task history and links for reconciliation. Recheck existing sign-in and device sessions.

Companion changes are [HRM #67](https://github.com/Aberrant1122/HRM-backend/pull/67) and [Diversify #11](https://github.com/Aberrant1122/Anka-diversify-backend/pull/11). No shared sign-in or write acceptance is claimed by this branch.
