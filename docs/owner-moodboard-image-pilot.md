# Owner Mood board image pilot

The entry point is enabled for Raahban Properties only. In Work, choose Mood board images to open Branding (`?tab=branding-work`), add its first card if needed, and open that card. If no Branding service is selected, use the explicit Scope & Services link and the normal owner service setup; the pilot does not silently activate scope. Card creation checks existing records before and after the request, so a lost response can be recovered without another card.

The owner saves a card-bound creative brief, confirms its exact version, chooses a Higgsfield image configuration and reviews the existing price/allowance controls. This pilot allows one output per submission. An optional exact project image requires the existing explicit provider-transfer consent. The provider's original operation key, reservation, recovery and unknown-outcome handling are unchanged.

After inspecting the original, the owner saves it to the card and explicitly approves that output and checksum. Reopen reads the retained original. Reuse on another Work card in the same project records a reference to that original; it does not submit, copy or create another media version. In the target card, open Card assets to see it.

Owner acceptance is recorded separately from internal quality review. It does not bypass the existing different-author quality-review rule, mark the deliverable Done, approve later images, or publish anything. Original media access remains restricted by the existing actor/project history checks; this pilot does not make owner-private files available to all project members.

## First live image

Owner-supplied brief: “A refined residential interior with natural materials and soft light. No text or logos.” One concept image, no reference image selected. Do not substitute the project's unapproved recorded description or private positioning text.

Before live acceptance, apply the reviewed `20261130093805_owner_moodboard_image_receipts.sql` migration and deploy the frontend candidate. No Edge function replacement is required. Confirm the owner has current project and Design authority, an active Design service and workstream, and a verified Higgsfield connection whose credential is available. The existing provider execution flag, exact model rate, quote and shared allowance must permit the selected one-image request. A verified connection row alone does not establish those conditions.

Use the signed-in owner workflow to save the brief, inspect the quote and generate once. Recover that operation if the response is uncertain. Record the operation/output/checksum, reopen the card, repeat the same save and compare receipt counts. Leave approval for the owner after seeing the actual image; after that decision, test reuse and reopen on another authorized card. Never approve a synthetic test output as the real pilot result.

## Verification boundaries

Unit and mounted tests exercise exact card scope, one-card response-loss recovery, explicit approval/reuse, read-only controls and aborted-scope rejection. The SQL fixture runs against the existing disposable current-schema database inside a transaction rolled back at the end. It supplies a synthetic completed provider receipt; it is not proof of provider execution. The fixture uses the existing Synthetic positioning review project identified in the fixture file and must never run against hosted data.

Production migration, actual paid execution, visual inspection of the real result and owner approval are separate acceptance gates from CI.

Signed-in preview inspection and a read-only database check on 30 November found Raahban has no engagement services or workstreams; its project and engagement are in planning. Service setup is an actual live prerequisite, not a tested generation result. Select the Moodboard service through normal Scope & Services, then use Add Design workstream and Add Mood board card. The migration extends the existing owner-only, security-invoker workstream function to accept the Moodboard leaf; it preserves the same membership/RLS checks and reuses the existing Design workstream. Authenticated-role rollback tests cover workstream creation/retry and original image registration/retry.
