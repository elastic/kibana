# Nightshift PR #309121 investigation — 2026-12-04

Tested detached PR head `9902732015d55c049f8b22b4feb63458584561c3`, then created report branch `nightshift-e2e/47329434547`. Earlier `nightshift-e2e/*` branches deleted: **0**. `git ls-remote --heads origin 'refs/heads/nightshift-e2e/*'` found four branches; `gh api repos/elastic/kibana/commits/<sha> --jq .commit.committer.date` dated every tip 2026-12-04, within three days. The protected `-47329434547` suffix rule was respected.

## Stack and test setup

Saved the supplied appendix as `/tmp/stack-up.sh` and launched it with `setsid nohup /tmp/stack-up.sh > /tmp/stack-up.log 2>&1 < /dev/null &`. `/tmp/stack-up.log` reported: River proxy 0 s; stop default services 1 s; Elasticsearch 42 s; EIS 4 s; config 8 s; Kibana 50 s; connector 28 s; availability 1 s. The stack reported ready. `/tmp/stack/kibana.log` says `Compilation complete [20.3s]` at 11:58:38 and `Kibana is now available` at 11:59:01. RSPack had completed its 216-bundle build before Kibana's ready response; it was watching for changes, not compiling at that moment.

Set `genAiSettings:defaultAIConnectorOnly` through `POST /internal/kibana/settings`, with basic auth `elastic_serverless:changeme`, `kbn-xsrf: true`, `x-elastic-internal-origin: kibana`, and JSON `{"changes":{"genAiSettings:defaultAIConnectorOnly":true|false}}`. Each setting change returned HTTP 200 in about 0.24 s. In each fresh `agent-browser` session, logged in through the mock IdP as numeric user `12345` with role `admin`; viewport was 1280×800. The stack supplied an assigned `orcabench-es` telemetry connector.

## Browser runs

| Run | Setting | Observation after Add data **Proceed** |
| --- | --- | --- |
| A, first fresh session | On | At 12:00:22, **Proceed** changed the heading to **Connect other sources** in the same second. Banner stayed visible; GitHub connector card and **Skip this step** appeared. [Screenshot](screenshots/on-connect-sources.png). |
| B, control in a new session | Off | At 12:01:59, **Proceed** changed to **Connect other sources** in the same second, with the GitHub connector card and **Skip this step**. No banner. |
| C, new session with up to 3 minutes allowed | On | At 12:02:32, **Proceed** changed to **Connect other sources** in the same second. Banner stayed visible. It reached the next step immediately, so the three-minute allowance was unnecessary. |

Commands included `agent-browser snapshot`, `agent-browser click @e32` (A/C), and `agent-browser --session control click @e30` (B). In A and C, `agent-browser network requests` after the click showed HTTP 200 for `/api/agent_builder/agents/nightshift.investigation`, `/internal/nightshift/sandbox_connector_types`, `/internal/nightshift/sandbox_connectors`, and `/internal/investigations/investigations?...`. `agent-browser errors` showed no page errors; `agent-browser console` showed no click-related error. A standard CSP inline-script message and navigation warnings appeared in console output. In C, an OFREP initialization warning also appeared during page load, but the step still changed immediately.

A separate **reload** of the original session, after switching the setting off, stalled before Add data for over 80 seconds. The page showed **Enable Elastic nightshift**, a loading spinner, and the shell's **Loading content** progress bar. [Screenshot](screenshots/control-reload-spinner.png). `agent-browser network requests --filter '/internal/nightshift'` listed pending GETs for `/internal/nightshift/onboarding`, `/internal/nightshift/investigations/service_account`, `/internal/nightshift/sandbox_connector_types`, `/internal/nightshift/sandbox_connectors`, and `/internal/nightshift/automations`; the same tab had earlier completed connector requests with 200. `agent-browser errors` showed no page error. A fresh control session loaded Add data and completed **Proceed** while that original tab remained stalled.

## Evidence while the tab was stalled

At about 12:00:56, `tail -n 100 /tmp/stack/kibana.log` contained no `/internal/nightshift` access-duration or error line around the Add data click or stalled reload; the development log did not emit successful request durations. It did contain unrelated startup errors, including `Task ProductDocBase:InstallAll ... failed: TypeError: fetch failed`. Direct route calls below were fast during the stall.

`top -b -n1 | head -20` at 12:00:56 showed load averages 1.68/2.08/0.99 and 90.2% CPU idle. `free -m` showed 32,102 MiB total, 6,960 MiB free, 15,051 MiB available, no swap. `docker stats --no-stream` listed the four serverless containers and did not show one exhausting the host; its per-container memory figures were about 6.39 GiB. `curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -u elastic_serverless:changeme http://localhost:5601/api/status` returned `200 0.012288`.

Using `curl -sS -o /tmp/route-response.json -w '%{http_code} %{time_total}\n' -u elastic_serverless:changeme -H 'kbn-xsrf: true' -H 'x-elastic-internal-origin: kibana' http://localhost:5601<route>` while the tab was stalled gave:

| Route | HTTP | Seconds |
| --- | ---: | ---: |
| `/internal/nightshift/onboarding` | 200 | 0.657294 |
| `/internal/nightshift/sandbox_connector_types` | 200 | 0.009959 |
| `/internal/nightshift/sandbox_connectors` | 200 | 0.039682 |
| `/internal/nightshift/investigations/service_account` | 200 | 0.036595 |
| `/internal/nightshift/automations` | 200 | 0.013649 |
| `/api/agent_builder/agents/nightshift.investigation` | 200 | 0.056881 |
| `/internal/investigations/investigations?sort_field=created_at&sort_order=desc&page=1&per_page=1` (with `elastic-api-version: 1`) | 200 | 0.078406 |

## What Proceed invokes

In `public/pages/landing/onboarding/onboarding.tsx`, Add data **Proceed** calls `setStepOverride('connectSources')`: a local state update, with no mutation or LLM/ORCA call. `OnboardingConnectSourcesStep` renders `ConnectSourcesGrid`. Its `useConnectorsByType` hook reads `/internal/nightshift/sandbox_connector_types`, `/internal/nightshift/sandbox_connectors`, and the investigation agent through Agent Builder. The parent onboarding component also uses `useOnboarding` (`GET /internal/nightshift/onboarding`) and the service-account and automation hooks. `useOnboardingVisibility` reads the latest investigation through `/internal/investigations/investigations`. Those routes returned 200 in the fresh browser sessions and by curl during the stalled reload.

The **separate** action on Connect other sources calls `useStartOnboardingSuggestions`, which POSTs `/internal/nightshift/onboarding/suggestions`. To check its downstream workflow, `curl -X POST ... --data '{}'` returned HTTP 200 in 1.987680 s with the setting on, then `GET /internal/nightshift/onboarding` showed a failed execution. The log at 12:02:46 showed `NightshiftModelBlockedError: Nightshift can't use model ... the GenAI setting "Default connector only" ... only allows ...`; this is the banner's stated restriction. With the setting off, the POST returned 200 in 1.137737 s; the execution ran from 12:02:57.730 to 12:04:04.092 (about 66 s) and `GET /internal/nightshift/onboarding` returned `status: "succeeded"` with six suggestions. The log showed a sandbox obtained. This proves the suggestions workflow completed in this sandbox with the restriction off; I did not separately call an ORCA endpoint or perform a full investigation.

## Conclusion and limits

The reported Add data **Proceed** stall did **not** reproduce in three fresh browser runs. The exact Add data transition is local, and all of its next step's observed routes returned quickly. The stalled reload also happened with the setting off, while the same routes and Kibana status were fast by curl and a fresh browser session worked. I have **high confidence** that the observed spinner is not caused by this PR's banner change or by an LLM/ORCA wait in the Add data action. The evidence favors a stuck headless-browser tab/session, but it does not identify the browser's underlying failure, so that environmental attribution is **moderate confidence**. The separate suggestions workflow's on-setting model block is expected behavior and its off-setting path succeeded. No issue file was written, per the investigation instruction. No production deployment, full investigation, or independent ORCA call was covered.
