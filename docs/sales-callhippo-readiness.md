# CallHippo REST calling: activation and handoff

Anka initiates a call using the CallHippo REST API, then the caller answers, speaks and hangs up using their own signed-in CallHippo application. The Anka queue never opens a popup; no browser audio SDK, in-Anka mute or in-Anka hangup is claimed. Keep the CallHippo app ready before clicking Dial. The previous embedded-dialer approach is deferred.

## Activation
- A licensed CallHippo caller identity must be verified for each enabled Anka user. Do not map shared logins or invent provider agent IDs. The organization and assigned phone number are server-derived.
- Configure the Edge Function secrets `CALLHIPPO_ORGANIZATION_ID`, `CALLHIPPO_API_TOKEN`, `CALLHIPPO_REST_CONFIGURATION_ID` and `CALLHIPPO_CALLING_ENABLED=true`. Never put the provider token in Git or browser variables.
- A Sales manager/admin uses `sales_configure_callhippo_agent` with verified agent ID, email and caller number; service-role activation uses `sales_callhippo_configure` with the same REST configuration ID. Default is off. No mapping or configuration is seeded.
- Verify Call Activity webhook delivery and exact call SID correlation on a consented test contact before activating for the team. Do not turn on Call Status Notification until a separately tested status parser exists.
- Perform a controlled test: Dial, answer in CallHippo, verify two-way audio, hang up, confirm the matched call activity and recording, Save & Next, repeat. The REST endpoint does not supply browser media controls.

## Safety
A stable request ID is persisted in the tab before dispatch, and the database claims an attempt before the provider POST. Read-only status polling never dials. Retries reuse the original request; an unresolved provider result cannot automatically place another call. A lost response blocks a new call until reconciled. A terminal event binds to the original target by call SID. An outcome attaches to the completed activity or becomes a note when no linked call exists. Historic unmatched receipts remain quarantined; no production backfill is implied. Draft persistence is tab-local, not server storage. Recording access is unchanged and must be checked separately.

## Sources
- https://web.callhippo.com/api-docs/
- https://help.callhippo.com/generate-rest-api-key/
- https://help.callhippo.com/custom-webhook/
- https://help.callhippo.com/leadsquared-telephony-setup/
