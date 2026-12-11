# CallHippo calling workspace: preparation and activation

## Release status

This change prepares Anka Sales for calls inside its own workspace. Live calling
must remain disabled until CallHippo provides and validates the supported custom
embedded-dialer setup. The ordinary CallHippo dialer URL is not an embedding API.

The intended workflow is:

1. Open a contact from the current Sales list.
2. Keep one calling workspace open while moving through that list.
3. Dial through an authenticated, supported CallHippo embedded connection.
4. Save the outcome and notes against the correct contact and call.
5. Advance to the next contact after a successful save.

The branch prepares steps 1, 2, 4 and 5 and the server-side prerequisites for step
3. Browser audio, provider login persistence, microphone behavior, mute and
hang-up controls require the actual provider integration and a live acceptance
test. An API request being accepted is not proof that browser audio works.

## Account facts checked on 12 December 2026

The signed-in account showed **Professional (Minutes: US/CA)**, monthly billing,
one paid user at **USD 40/month**, one free number, and USD 40 due on
**23 December 2026**. The owner planned to upgrade on **Monday, 14 December 2026**.
These observations are not a quote for an Ultimate upgrade.

CallHippo's published comparison places Embedded Dialer Integration under
Ultimate. The account's Custom Integration section directs setup through
CallHippo support. The existing REST API and call-activity webhook do not establish
an entitlement to embed the softphone in an arbitrary application.

### Number, seat and CRM identity are separate

- A phone number is the calling identity shown to prospects.
- A CallHippo seat is a licensed individual user.
- An Anka user is the person who owns the CRM interaction.

CallHippo's billing guide says each user normally occupies one seat. Its terms,
section 2.1, require each user login to be used by one individual. Embedding does
not establish permission for multiple Anka agents to share one CallHippo user.
Confirm any special concurrent-user or shared-seat arrangement with CallHippo
before relying on it. Map each actual caller explicitly; never assign every event
from a company email to whichever CRM user happens to be signed in.

## What the production inspection established

The `sales-callhippo` Edge Function was active in production and configured as the
account's Calling Activity webhook. Call Status Notification was disabled. The
function's source was not tracked in the repository at the time of inspection.

For the inspected Anka organization, the database contained 104 webhook receipts:
50 `unmatched` and 54 `unknown_agent`, with zero linked CRM call activities and
zero stored recordings. These are event receipts, not a verified count of distinct
real calls. The inspected owner email had no matching eligible Anka user. The
receipts did not retain the incoming email, so that does not prove every event
used the owner's address.

Preparation must not silently assign or replay those historic events. They lack
enough evidence for reliable automatic attribution.

## Implemented preparation

`SalesCallWorkspace` is shared by the main Sales application and the dedicated
Sales workspace. A queue captures the current visible directory, table or My Day
page in display order; it does not pretend to include every matching page. The
queue stays mounted while the agent opens another contact or minimizes it.

Notes, outcomes, follow-up times and the exact pending save request are retained
in tab session storage under the organization and user. A response that cannot
be confirmed keeps the original request ID and payload. A successful save can
advance one contact; a failed or uncertain save cannot. Skipping is explicit and
keeps the skipped contact's draft. Queues do not wrap or silently skip missing
phone numbers. Private browsing, cleared storage, closed tabs and storage failure
can limit this local draft recovery; this is not a server-side draft store.

`sales_save_call_outcome` checks the caller's current Sales access and contact
ownership. It either annotates a selected CallHippo activity authored by that
caller or creates a Note when no provider call is selected. Outcome and optional
follow-up task creation are one idempotent transaction. This avoids counting an
outcome note as another completed phone call.

The migration adds private configuration, explicit provider-agent mappings,
dispatch attempts and outcome receipts. `sales_configure_callhippo_agent` allows
an authorized manager or administrator to link an active Sales user, including
their own identity. Reps cannot configure mappings. Provider agent IDs and
emails are unique within an organization, and active mappings cannot be changed
while a call is unresolved. Dedicated Sales invitations are supported without
requiring unrelated organization membership.

`sales-callhippo-dial` authenticates the user, accepts only organization, contact
and request IDs, and obtains the agent and phone numbers from the server. The
database claims a durable attempt before the provider request. Replaying that
request returns the existing attempt without another provider POST. A separate
active-attempt constraint also prevents a different request ID from starting a
second call for the same user or provider agent.

The webhook source is now tracked in Git. New completed-call events prefer the
exact dispatched call ID, then explicit provider identity mapping, then the
existing eligible-email fallback. Ambiguous matches are retained for review.
An early outgoing event matching an unresolved dispatch waits for the exact call
ID binding before phone-based matching, so edits to a contact's number while the
call connects cannot redirect its activity onto another contact.
Delayed API responses and duplicate webhooks cannot regress a completed attempt
or create another activity. Version-zero historic receipts remain quarantined.
Verified terminal calls can finish even when their CRM attribution needs review.

### Calling remains disabled

The UI's embedded-transport boundary is explicitly unavailable. Changing a plan
or setting a server flag does not implement browser audio or enable the Dial
button. The provider's real embedding contract must be implemented first.

The adapter also requires all of these server-side environment settings:

- `CALLHIPPO_ORGANIZATION_ID`: the one organization using the provider account.
- `CALLHIPPO_API_TOKEN`: the provider secret, supplied through secret management.
- `CALLHIPPO_EMBED_CONFIGURATION_ID`: an identifier for the separately verified
  supported embed configuration, not an invented provider token or iframe URL.
- `CALLHIPPO_CALLING_ENABLED`: exactly `true` after verification; absent is off.
- The platform-provided `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

The database configuration must independently be enabled with the same verified
configuration ID through the service-only `sales_callhippo_configure` function.
No mapping, enabled configuration, account identifier or provider secret is
seeded by this migration. An uncertain attempt has no automatic expiry or
redial. Resolve it against provider evidence before permitting another attempt.

## Documented outbound API

The CallHippo Swagger UI documents:

```http
POST https://web.callhippo.com/v1/call
apiToken: <server-side secret>
Content-Type: application/json
```

```json
{
  "toNumber": "+12025550123",
  "fromNumber": "+12025550124",
  "agentId": "<verified CallHippo agent identifier>"
}
```

The example phone numbers above are documentation placeholders, not test-call
destinations. All three body properties are required. The documented successful
response contains `success`, `data.callSid` and `data.status: "initiated"`.

The optional `integrationName`, `objectType` and `objectId` fields concern known
provider CRM integrations. Do not send an invented `integrationName: "anka"`.
Anka instead needs to retain its own authenticated request, actor and contact
association and correlate the returned provider call ID.

No provider idempotency key or general browser SDK/message protocol has been
verified. A timeout after sending the API request is an uncertain result. A retry
must not place a second call merely because the response was lost.

## Activation dependencies

Before activating calling, obtain and review:

1. The exact plan/add-on and seat entitlement for the people making calls.
2. The supported custom-CRM iframe or SDK entry point and required origin setup.
3. The per-agent authentication/session behavior, including whether initial
   authorization can happen in the embedded panel.
4. The supported Dial, hang-up and mute controls and precise event contract.
5. Confirmation of browser/headset audio and microphone permissions.

An administrator must then configure the correct provider-to-Anka user mappings,
assigned caller numbers and server secrets. Credentials must not be included in
frontend variables, browser storage, Git, documentation or diagnostic responses.

Call Status Notification uses a different payload from Calling Activity. Do not
enable it against a receiver that only understands completed call logs. Accept
only verified status values and reconcile out-of-order or duplicate events.

## Acceptance criteria before release

- Two sequential calls use the supported embedded dialer without opening a new
  browser window or losing the authenticated session.
- Both directions of audio work on the agent's normal browser/headset.
- The caller, target contact and provider call ID remain associated throughout
  the call and any delayed webhook delivery.
- A double click, refresh, lost response or retry cannot place an extra call.
- An uncertain outbound result blocks automatic redial until reconciled.
- Save & Next advances only after a successful, idempotent save.
- A failed save preserves notes, outcome, follow-up date and retry identity.
- A provider call is annotated rather than counted again as a second call.
- Cross-organization or unassigned-contact access is rejected on the server,
  including for the dedicated `anka_sales_only` role.
- The queue retains the selected list's order and does not silently wrap or skip
  contacts with missing numbers.

The current recording-access policy is a separate existing behavior. This branch
must not claim that recordings are manager-only unless both database and UI
permissions have actually been changed and verified under an agreed requirement.

## Automated validation

The Sales CRM workflow runs the existing CSV and permission contracts plus:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --test src/data/salesCalling.test.js
node --test supabase/functions/sales-callhippo-dial/handler.test.mjs
deno check --frozen supabase/functions/sales-callhippo/index.ts supabase/functions/sales-callhippo-dial/index.ts
psql -X -v ON_ERROR_STOP=1 -f scripts/sales/callhippo-fixture.sql
```

The SQL fixture must run in a fresh disposable database. It executes real
migrations and rolls its changes back. It covers the dedicated Sales role,
mapping and enablement restrictions, request replay, uncertainty locks,
webhook/API delivery order, duplicate-number correlation, recording attachment,
historical receipt quarantine and atomic outcome/follow-up saves.

Local review also ran both SQL fixtures through PGlite 0.6.3 (PostgreSQL 19),
checking that role switching and RLS enforcement worked first. Additional
independent assertions covered normal authenticated administrator self-mapping,
reader and cross-organization denials, and a mismatched terminal event that must
not release an active call. CI uses native PostgreSQL 17.

The API tests use a mocked provider and make no real calls. The SQL fixture does
not simulate the Supabase gateway, real JWTs or multiple concurrent database
sessions. Those checks, authenticated UI/RPC checks, and browser audio/session
acceptance remain release requirements after the supported integration is ready.

## Sources

- [CallHippo pricing and plan comparison](https://callhippo.com/pricing/?odv=1)
- [CallHippo billing: seats, numbers and credits](https://help.callhippo.com/how-pricing-works/)
- [CallHippo terms, section 2.1](https://callhippo.com/terms/)
- [CallHippo custom CRM integration](https://callhippo.com/app-marketplace/custom-crm-integration/)
- [CallHippo Make a Call API](https://web.callhippo.com/api-docs/#/Make%20a%20Call/post_call)
- [CallHippo custom webhook contract](https://help.callhippo.com/custom-webhook/)
- [CallHippo recording rights](https://help.callhippo.com/call-recording-rights/)
