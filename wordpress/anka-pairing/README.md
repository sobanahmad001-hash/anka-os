# Anka WordPress connection

The combined package now also includes `anka-drafts` and its `paired-draft.php` bootstrap. The root plugin loads draft + pairing modules and the environment's matching staging/publication receiver. It forwards their actual activation hooks, including the two transactional draft journal tables. Deactivate older standalone draft/staging/publication plugins before installing the combined connector.

The first-private-draft bootstrap has a separate relay setting at the Anka broker and Edge Functions, configured once by operations as documented by the publication developer. Customers do not configure it; no relay secret belongs in the ZIP.

Normal manager flow: Project Settings → WordPress setup → enter HTTPS site URL → Connect with site owner consent → Open WordPress approval → site administrator approves → return → Finish connection. The project name is primary; the canonical project ID remains visible. Returning without approval retains the same pending proof. Cancel starts a new proof; reload deliberately discards the browser verifier.

Use the combined **Anka WordPress Connector** ZIP for normal installation. It includes pairing, the staging receiver, and the current publication receiver (including its design and SEO entry points). It loads only the receiver matching `wp_get_environment_type()`. It creates a stable site UUID if the operator has not already configured one. Installation, pairing and connection binding never publish a page. Publication still uses the application's separately reviewed exact-version controls.

## Installation-wide operator setup

For the in-app download, publish the real-key release ZIP at a stable, versioned HTTPS URL. Set frontend build variables `VITE_WORDPRESS_CONNECTOR_VERSION` (for example `1.0.0`) and `VITE_WORDPRESS_CONNECTOR_DOWNLOAD_URL` (for example `https://downloads.your-domain.com/anka/v1.0.0/anka-connector.zip`). The URL must include the version and end in `.zip`, without credentials, query or fragment. Fixture downloads are rejected. These are public metadata only: never set a VITE signing-key variable. Missing/invalid metadata shows an honest download-unavailable state; previously installed connectors and the manual fallback remain usable. Publish the ZIP before configuring the frontend link.

1. Generate one Ed25519 signing keypair using a cryptographically secure runtime. Store the **private JWK** only in the Edge Functions secret `WORDPRESS_PAIRING_SIGNING_JWK`. The JWK must have `kty: OKP`, `crv: Ed25519`, `x` and `d`. Do not put it in Vite variables, source control, logs or the ZIP.
2. Convert its public `x` from base64url to ordinary base64. Set `ANKA_PAIRING_PUBLIC_KEY` to that public 32-byte key while running `node tools/package-wordpress-connector.mjs outputs/anka-connector.zip`. The packager embeds only `anka-pairing/trusted-client.php`; the customer copies no secret.
3. Deploy `website-staging` and the coordinating developer's `website-publication` adapter with `_shared/wordpressPairing.ts`. Apply the existing staging credential migration and the live developer's publication-pairing migration through the combined release process. This change does not independently deploy or migrate anything.
4. Add the exact public HTTPS site origin to `WEBSITE_STAGING_ALLOWED_ORIGINS` or `WEBSITE_PUBLICATION_ALLOWED_ORIGINS` respectively. These JSON-array server allowlists remain required, independently of consent. Private/reserved DNS, redirects, URL credentials, subpaths and nonstandard ports fail closed.
5. On each site: WordPress → Plugins → Add New → Upload Plugin → choose ZIP → Install → Activate. Do not simultaneously activate older standalone Anka staging/publication receivers; deactivate those before installing the combined package. Existing `ANKA_*_SITE_ID` constants are respected. An administrator may explicitly keep `ANKA_PUBLICATION_ENABLED=false` to disable live pairing.
6. Production uses WordPress's production environment. For an isolated staging site set `WP_ENVIRONMENT_TYPE` to `staging`. PHP sodium and WordPress Application Passwords must be available. Existing receiver runtime guards are unchanged: production currently requires WordPress 7.1.3/PHP 8.3; staging allows the receiver's reviewed 7.1.3–7.1.5 patches/PHP 8.3. Do not weaken these guards to bypass a compatibility error.

Only the release operator provisions the installation key and trusted origins. The customer receives a normal ZIP and approves inside WordPress. `outputs/anka-connector-FIXTURE-ONLY.zip` is a packaging test with an ephemeral public key, **not a release artifact**. A release ZIP cannot be made until the installation public key is supplied.

## Protocol and trust

Consent URL: `/wp-admin/tools.php?page=anka-pair&project_id=UUID&project_name=LABEL&mode=production|staging&code=64hex&challenge=64hex`. Only a logged-in site administrator can create/approve the immutable ten-minute record. Approval uses a code-bound WordPress nonce. `challenge = SHA256(verifier)`; neither verifier nor application password is put in the URL. The saved name is informational; project ID and mode are authoritative.

Server exchange: `POST /wp-json/anka-pair/v1/exchange`, exact JSON `{project_id,code,verifier,mode}`. The installation signs the exact raw JSON bytes with Ed25519. Headers: `X-Anka-Pairing-Time` (Unix seconds), `X-Anka-Pairing-Signature` (base64). Signed message is `anka-pair-v1\n<TIME>\n<CANONICAL_HTTPS_ORIGIN>\n<RAW_JSON>`. The receiver verifies its bundled public key, ±60 seconds, project/mode, consent, current approving owner's authority, and the original challenge. An atomic unique claim consumes the proof before issuing any credential. Lost responses require checking saved connections then fresh consent, never automatic exchange replay.

The receiver creates/reuses only `anka_pair_<project+mode hash>` with the exact role/capability pair: production `anka_publication_agent`/`anka_publish_packages`; staging `anka_staging_agent`/`anka_stage_packages`. Only `read` accompanies that receiver capability. Extra user or role privileges are rejected. Application passwords are generated at exchange time, returned only on the signed server exchange with `Cache-Control: no-store`, and stored by existing server credential routines. They are never returned by the Anka frontend route. Revocation: delete the dedicated account's application password in WordPress Users. Re-pairing can create an additional password; revoke superseded passwords after checking the current saved connection. Key rotation requires a new trusted connector ZIP before switching the installation signer.

## Shared implementation contract

`exchangeWordPressPair({origin,projectId,code,verifier,mode:'production'|'staging'}, {env,fetcher,resolver}) → {username,applicationPassword}`.

The live route remains `website-publication`, action `pair`, with organization/project/engagement IDs and `base_url,code,verifier`. Its response is `{data:{project_id,base_url,site_id,connection_id}}`. The staging action uses the same request fields and its existing enriched connection response. Both authenticate project authority before exchange and validate receiver identity before saving. The live adapter, first-private-draft bootstrap, exact SEO/readback and live publishing remain owned by the coordinating developers; this package includes their current `wordpress/anka-publication` tree without rewriting it.

## Isolated checks

- `deno test --allow-env supabase/functions/_shared/wordpressPairing.test.ts supabase/functions/website-staging/pair.test.ts supabase/functions/website-staging/index.test.ts`
- `node --test src/data/wordpressPairing.test.js`
- `php tools/test-wordpress-pairing.php` (enable sodium)
- `node node_modules/vite/bin/vite.js build --configLoader runner`

The PHP test uses isolated WordPress doubles and temporary trust material; it does not claim a real installed-WordPress acceptance run. Combined release must additionally install the release ZIP on disposable production/staging WordPress fixtures, pair from signed-in Project Settings, verify reopen and first private page draft, and check desktop/mobile. No customer project or production service was changed by these checks.
