# Sales projects and clients

## Decision on 30 December 2026

Use the existing business pipeline to identify the service provider. Anka Sphere handles marketing, including work for Orbair and Reality Base. Orbair handles HVAC operations and Reality Base handles property work. Choose by the service being sold. A business can sell its own services or work for a named client. No business, client, delegation or allocation is created on installation.

## Workflow

1. The owner opens Sales → Projects & Clients. Reuse an existing business or add a pipeline. Configure its stages and delegate a manager in Business permissions. A business must have a delegated manager before a project can be saved.
2. A manager selects a delegated business, adds a client when representing one, or uses Internal sales. Managers see their own projects. The owner can change the manager. Clients represent business-specific Sales engagements. They do not create delivery projects, portal accounts or new CRM contacts.
3. Set the team, service, territory, target, channel instructions, research and qualification guidance, script, objections and knowledge base. Sharing the playbook is independent from approval and outreach. Pause or archive hides the project from agents. Existing lists, assignments and promises remain intact.
4. In Leads, the manager proposes the strategy and budget. The owner approves or returns it. The manager launches separately. The directory reads those records from sales_supply (#683) and validates selected campaign IDs against the caller's permitted business at save. No approval, research, spend or ownership writes are made. On a missing or inaccessible strategy, editing a previously linked project waits for the record to be available.
5. The campaign names field is for existing contact lists. Each exact label belongs to one project within a business. Strategy IDs and list names are separate because the legacy list has no strategy ID. A strategy link does not import or associate contacts. Opening a list retains the existing user-filtered board and follow-up controls. A shared campaign playbook appears alongside the contact. Contact totals count distinct active visible contacts, and held meetings refer to their business history. These figures are not revenue attribution.

## Verification and rollout

Test the migration with node --test scripts/sales/project-directory.test.mjs and @electric-sql/pglite 0.6.4 in a disposable environment. The test supplies synthetic auth, delegation and strategy fixtures. Run the application tests, lint and build on the integrated revision. Check a real owner, delegated manager and appointment-only rep in staging. Include an unauthorized rep, a removed agent, stale edit, unavailable campaign, failed read, narrow screen, and a research → simulated call → outcome → Save & Next sequence. Confirm that client records never appear in another business and budgets never appear for agents.

Before production, reconcile the final #683 schema, verify scoped permissions, duplicate names and active manager grants. Have the owner map the three businesses to existing pipelines before adding any missing ones. Roll back the UI first and keep all private project history. The additive migration makes no changes to existing contact data. Revoke directory RPC execution if needed.

Automatic sender or caller selection, enforcement across the entire inbox, and project-level deal revenue remain separate integration work. Sender identity continues to follow Sales profile and provider checks.
