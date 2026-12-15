# Anka OS Lab

Run [Anka OS Lab](https://github.com/sobanahmad001-hash/anka-os/actions/workflows/anka-lab.yml) on GitHub Actions or open the HTML file from its **Anka-OS-Lab** artifact in a current desktop browser. Choose all checks, project checks or AI draft checks. **Save results** exports JSON to your machine. Reopen the latest artifact for new test logic. The HTML file is a snapshot.

## Boundaries

Each run creates an empty in-memory PostgreSQL database with fictional staff and projects. It loads the scoped Sphere test migrations and fixture schemas. Setup uses artificial identities, billing stubs and an in-memory HTTP queue. Production permissions and connections are never needed. GitHub installs pinned dependencies before starting the rehearsal. The test container has no network, no workspace secrets, and read-only inputs. Closing the page or ending the job discards the database.

The default tests run the actual first-draft worker. An injected transport directs database calls to PGlite and supplies a simulated model response. The same job is offered twice and the scheduler runs again with a second assignment waiting. The lab checks that there is only one paid-attempt simulation, a single saved draft, retained review flags and no approval. Other cases exercise disabled execution, insufficient funds, manager removal, a changed assignment, malformed output and timeout. The simulated cost is unrelated to live provider prices.

The initial coverage is Sphere project operations and draft preparation. This is a test harness for regression checks. It does not replicate production login, all migrations, Sales or Diversify. Never use a production export or copy a production credential into the lab. A successful run cannot verify provider access, external publication or real staff operation.

## Local use

From this directory with Node 24 installed, run the following.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node run.mjs
node offline/build.mjs ./Anka_OS_Lab.html
```

Use an ordinary web browser to open the generated file. It needs no web server. It contains executable code and the database engine. Only use trusted builds. The test results file can contain fictional draft copy.

## Extending the lab

1. Add a fixture or suite to the array in `tests/sphere-portfolio.mjs`. Include the relevant test migrations. Each suite runs inside its own savepoint.
2. For another worker, provide a test-only transport with an exact list of expected requests. Reject unrecognized routes. Test the real handler before simulating the external reply. Add a negative case and a replay test.
3. Run the offline checks and review the job summary. The CI trigger watches the lab, Sphere worker, shared functions, tests and migrations. Add other worker directories to the trigger and Docker mounts when extending coverage.
4. Store only synthetic inputs and redacted evidence. Keep any separately authorized provider trial outside the offline workflow and artifact.

## One approved provider trial

The [manual trial](https://github.com/sobanahmad001-hash/anka-os/actions/workflows/anka-lab-trial.yml) is separate from the offline lab. Each new run requires the repository owner to choose main, enter **ONE DRAFT** and approve the deployment. Check the exact revision and confirm it contains only the approved fictional trial. Never approve an unrelated workflow that requests this environment.

Create the GitHub environment **anka-lab** with the repository owner as sole required reviewer. Allow self-review for this single-owner workflow. Use **Selected branches and tags** with exactly one branch rule for **main** and no tag rules. Disable administrator bypass where available. Use only an environment secret named **ANKA_LAB_OPENAI_KEY** for a restricted test project. Never place this key in repository secrets, the browser, logs or chat. The workflow checks the public configuration before and after approval and stops if verification fails.

The provider bridge uses Node built-ins only. It accepts one request from an isolated Docker child, validates the model, inputs, tools, output limit and allowance, and forwards only to OpenAI Responses. The container cannot reach the network or read the key. GitHub reruns are rejected. If a request times out, check usage before authorizing anything else. Each separate manual run requires a new decision. The $1 allowance is a per-trial request guard. Costs are based on provider usage and the versioned rates in [policy.mjs](trial/policy.mjs). Refresh those rates against [published pricing](https://developers.openai.com/api/docs/pricing) within 30 days. A stale price blocks the provider call.

The repository is public. The trial summary includes token counts, estimated cost and a receipt fingerprint. It excludes the key, prompt, generated text and raw provider receipt. The isolated database is discarded after checking draft version, review state and replay protection.
