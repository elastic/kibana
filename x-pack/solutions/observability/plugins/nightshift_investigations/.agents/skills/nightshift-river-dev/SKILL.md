---
name: nightshift-river-dev
description: Run Nightshift investigations against ORCA-bench data from a River sandbox, where there is no Vault and only credential placeholders, by starting a stateful or serverless stack with EIS through River's relay and running `setup_local_dev.js --river`. Use in a River session when setting up Nightshift, when `eis.js` fails, when investigations report `available:false`, when ORCA queries return 401, or when taking screenshots of the Nightshift app. Outside River, use the `nightshift-local-dev` skill.
---

# Nightshift in a River session

This is the River variant of the [`nightshift-local-dev` skill](../nightshift-local-dev/SKILL.md).
Read that one for what ORCA-bench is, what the setup script changes, how to run ORCA questions and
how to troubleshoot outside River. This skill covers only what differs in a River sandbox.

A River session has no Vault access and holds no real credential. The EIS key lives in Access
Broker, the sandbox-api and ORCA keys on River's control plane, and each is attached on the way
out. The session only sees placeholders:

- **EIS:** Elasticsearch reaches EIS through the River daemon's EIS relay on port 3002 with a
  placeholder CCM key, `river-eis-relay`. Use `http://127.0.0.1:3002` for stateful Elasticsearch,
  which runs on the sandbox itself, and `http://host.docker.internal:3002` for serverless, whose
  nodes run in Docker containers where `127.0.0.1` is the container itself.
- **sandbox-api:** Kibana calls sandbox-api at its real address through the daemon's HTTPS proxy
  and trusts the proxy's CA, with a placeholder `xpack.sandbox.api_key`. Kibana picks the proxy up
  from `grpc_proxy`, so start it with that set. `river proxy` prints `RIVER_PROXY_URL` and
  `RIVER_PROXY_CA`; the setup script reads the same output.
- **ORCA:** the `orcabench-es` connector holds `ApiKey river-secret:orca-es`. When a command runs
  in the sandbox, River replaces the placeholder with the real key, and only if the connector's
  hosts are the ones River has registered for that key.

## Start the stack

Stateful (stop the River `elasticsearch` service first, since it starts Elasticsearch without EIS):

```bash
eval "$(river proxy)"
river service stop elasticsearch
node scripts/es snapshot --license trial -E xpack.inference.elastic.url=http://127.0.0.1:3002   # terminal 1
KIBANA_EIS_CCM_API_KEY=river-eis-relay node scripts/eis.js                              # once it is green
grpc_proxy=$RIVER_PROXY_URL node scripts/kibana --dev                                     # terminal 2
node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/setup_local_dev.js --river
```

Serverless (the images are pre-pulled in River's prepared image; stop `elasticsearch` and `kibana`
first, they use the same ports):

```bash
eval "$(river proxy)"
river service stop elasticsearch; river service stop kibana
node scripts/es serverless --projectType observability --productTier complete -E xpack.inference.elastic.url=http://host.docker.internal:3002
KIBANA_EIS_CCM_API_KEY=river-eis-relay node scripts/eis.js
grpc_proxy=$RIVER_PROXY_URL node scripts/kibana --dev --serverless=oblt --no-base-path --server.publicBaseUrl=http://localhost:5601
node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/setup_local_dev.js --river
```

On serverless, basic auth uses `elastic_serverless:changeme`; `eis.js` and the setup script find
it on their own.

`--river` reads nothing from Vault. It writes the sandbox settings and the placeholder key to the
managed block in `config/kibana.dev.yml`, with `xpack.sandbox.ssl.certificate_authorities` set to
the proxy's CA bundle, creates the connector with the placeholder, and checks sandbox-api through
the proxy. It skips the direct ORCA count, which needs the real key. The ORCA URL defaults to the
evals cluster; override it with `--orca-url`.

Run the node scripts, not `pnpm es` or `pnpm start`. A branch that pins another pnpm version than the one
in River's image makes the `pnpm` shim download and verify that version, and the verification fails in
the sandbox because sigstore is not reachable. `node scripts/jest` and `node scripts/type_check` are the
same kind of call.

## Order matters

Kibana reads the managed block only at startup, and the script's last check needs EIS. A run that
avoids restarts:

1. Start Elasticsearch and run `eis.js`. If it fails, stop and fix EIS first (see below).
2. Run `setup_local_dev.js --river --skip-connector` to write the config block.
3. Start Kibana with `grpc_proxy` set.
4. Run `setup_local_dev.js --river --connector-only` for the Kibana steps and the checks.

If Kibana was already running when the block was written, restart it before step 4. When EIS
comes up late, rerun only `eis.js` and `--connector-only`; Elasticsearch and Kibana keep running.

The script ends with "Nightshift is ready for ORCA investigations" and
`GET /internal/nightshift/investigations/availability` returns `{"available":true}`. Model
warnings in the Kibana log (`NightshiftModelNotFoundError`) from before EIS was registered are
stale and can be ignored.

## Scripted bring-up

`stack_up.sh`, next to this file, runs the serverless flow above in the order that avoids restarts and
prints one `STEP OK` or `STEP FAIL` line per step, with the tail of the relevant log on a failure.
Run it from the Kibana checkout in a session:

```bash
bash x-pack/solutions/observability/plugins/nightshift_investigations/.agents/skills/nightshift-river-dev/stack_up.sh
```

It stops the default services, removes leftover containers, starts Elasticsearch and Kibana in the
background (`setsid nohup`, logs in `/tmp/stack`), registers EIS, writes the config block, starts
Kibana with `grpc_proxy`, runs `--connector-only`, and waits for
`/internal/nightshift/investigations/availability` to answer `{"available":true}`. It takes about two
to three minutes on a warm image. Elasticsearch and Kibana keep running afterwards.

The script passes `--xpack.sandbox.host` and `--xpack.sandbox.port` to Kibana (default
`sandbox-api.zt.qa.elastic.cloud:443`, overridable with `SANDBOX_API_HOST` and `SANDBOX_API_PORT`),
so a branch whose config names an older sandbox-api host still works. River's proxy relays only the
address its control plane is configured for; for any other host the call fails within seconds with
`14 UNAVAILABLE` while the stack still looks healthy.

It also writes two helpers and ends with a line such as
`CAPABILITIES: telemetry=yes (/tmp/ebt-events) slack-stub=yes (/tmp/slack-stub)`:

- `/tmp/ebt-events <event-type>...` prints the server-side telemetry events Kibana emitted so far, from
  the analytics test plugin (`analytics_ftr_helpers`) that the script loads with `--plugin-path` and opts
  in. Event types are dashed, for example `nightshift-investigation-ended`. Branches that predate the
  plugin report `telemetry=no`.
- `/tmp/slack-stub post <text> | messages | calls` drives the Slack stub of the Relay dev container on
  `:3100` as a user in `#general`, and reads what the Relay posted and which Slack API calls it made. See
  [Drive the Slack stub](../nightshift-local-dev/SKILL.md#drive-the-slack-stub). Branches that predate the
  Relay setup report `slack-stub=no`.

## Run an investigation

Start and poll investigations as in the
[`nightshift-local-dev` skill](../nightshift-local-dev/SKILL.md#run-an-investigation), with
`elastic_serverless:changeme` on serverless. The dataset `nightshift/orca-sampled50-v4` with
ORCA's questions lives in the remote evals store and needs credentials a River session doesn't
have. Without it, ask a question in ORCA's style, with a stated current time inside the data
(2026-04-19T03:00Z to 2026-04-24T19:00Z). For example, checkout errors in the 30 minutes up to
`2026-04-22T21:15:00Z` lead to the `paymentFailure` flag. Such a run is not graded against a
reference answer.

The connector's own test (`POST /api/actions/connector/orcabench-es/_execute`) fails with
`getaddrinfo EAI_AGAIN`: Kibana's server has no route to ORCA, and the placeholder is replaced only
in sandbox commands. Check the connector by reading the agent's tool calls instead:

```bash
curl -s -u elastic_serverless:changeme -H 'x-elastic-internal-origin: kibana' \
  http://localhost:5601/api/agent_builder/conversations/<investigation_id>
```

Steps of type `tool_call` with `params.connector_id: "orcabench-es"` should return ORCA data
streams and counts, not a 401.

## Screenshots

The headless browser reaches the app through the mock IdP, so no password is needed:

```bash
agent-browser open http://localhost:5601/app/nightshift
agent-browser snapshot -i                    # mock IdP form: user 12345, pick the admin role
agent-browser click <role combobox ref>; agent-browser click <admin option ref>
agent-browser click <Log in ref>
agent-browser set viewport 1600 1000
agent-browser screenshot /tmp/nightshift.png
```

To share a screenshot outside the session, run `river artifact upload /tmp/nightshift.png`. It prints
a public URL (PNG, JPEG, GIF, WebP or Markdown, up to 10 MiB), and anyone with the URL can view the file.
The sandbox itself cannot open those URLs.

Open an investigation's details flyout by clicking its title in the list, or go to
`/app/nightshift?investigationId=<id>`.

## Troubleshooting

Run commands in a shell where `eval "$(river proxy)"` ran, and keep long-running processes out of
the foreground of your tool calls: start them with `setsid nohup ... &` and a log file. A
`pkill -f` pattern that matches your own command line kills that shell too.

- **`eis.js` hangs, then fails with `Failed to set CCM API key ... HTTP 400`:** call the CCM API
  yourself to see why:
  `curl -sk -u elastic_serverless:changeme -XPUT https://localhost:9200/_inference/_ccm -H 'Content-Type: application/json' -d '{"api_key":"river-eis-relay"}'`.
  `secret_read_failed` (also from `curl http://127.0.0.1:3002/`, answered with
  `could not read upstream credential`) means River could not read the real EIS key: Access Broker
  has no `kibana.eis` capability for this repository.
  Ask a River maintainer. Once it is fixed, the relay answers `404` on `/` and `eis.js` succeeds
  without restarting anything.
- **EIS calls fail with connection refused or time out (serverless):** the Elasticsearch
  containers cannot reach the relay; `docker logs es01` shows the failed calls to
  `host.docker.internal:3002`. Check with
  `docker exec es01 curl -s -o /dev/null -w '%{http_code}' http://host.docker.internal:3002/`;
  any HTTP status means the network path works.
- **`available:false`:** EIS is not registered yet, so the default model
  `.anthropic-claude-5.5-sonnet-chat_completion` is missing. List the endpoints with
  `GET /_inference/_all`, then rerun `eis.js` and `--connector-only`.
- **ORCA queries return 401 `API key: Illegal base64 character 2d`:** ORCA received the literal
  placeholder; the `-` in `river-secret:orca-es` is the rejected character. River has no ORCA key
  for this repository yet, or does not list `nightshift-orca.es.us-west2.gcp.elastic-cloud.com`,
  as a bare hostname, in its ORCA hosts. The investigation still finishes, with a verdict like
  "Cause not confirmed" and a proposal to reissue the key. Ask a River maintainer, then start a new
  investigation; nothing in Kibana needs to change.
- **`secret placeholder refused`:** the connector's host is not one River registered for
  `orca-es`.
- **`Unauthenticated` from sandbox-api:** River has no sandbox-api key for this repository; ask a
  River maintainer.
- **An investigation fails within seconds with `14 UNAVAILABLE`:** Kibana called a sandbox-api host
  that River does not relay (`xpack.sandbox.host` and `xpack.sandbox.port`). Use the address in the next
  item, which `stack_up.sh` passes on the command line.
- **`host is not allowed` or the call hangs:** River does not list the sandbox-api address for this
  repository, or `grpc_proxy` is not set on Kibana. River's `RIVER_SANDBOX_API_ADDRESS` must be
  exactly `sandbox-api.zt.qa.elastic.cloud:443`.
- **TLS verification fails after a resume:** River creates a new CA whenever its daemon restarts.
  Run `river proxy` again (it rewrites the bundle) and restart Kibana.
- **`UNIMPLEMENTED` from a command:** River does not relay `RunCommandBidi`, so commands that use
  `kbn-tool` callbacks fail; plain commands work.
- **A page in `agent-browser` hangs after a reload (spinner, requests pending):** the browser tab is
  stuck, not Kibana. `agent-browser network requests` lists the requests as pending while `curl` to the
  same `/internal/nightshift/*` routes answers in milliseconds and `/api/status` is fast. Do not wait or
  reload again: `agent-browser close` and open the page again, and if it still hangs start a new session
  (`agent-browser --session <name> open ...`, log in again). A fresh session loaded the same page
  immediately. Do not report a page problem until a fresh session shows it too.
- **Mock IdP login rejected (UIAM):** use a numeric username, such as `12345`.
- **`eis.js` or `setup_local_dev.js` print their success line but never exit:** they retry a CI stats
  endpoint that has a self-signed certificate. Set `CI_STATS_DISABLED=true` in the shell that runs
  them (`stack_up.sh` does), or stop the process once it has printed the success line.
- **A health check on `http://localhost:9200` returns an empty reply (serverless):** serverless
  Elasticsearch serves HTTPS. Use `curl -sk -u elastic_serverless:changeme https://localhost:9200/_cluster/health`.
- **`node scripts/es serverless` fails right after an earlier attempt:** containers from the first attempt are
  still there. Remove them with `docker rm -f $(docker ps -aq)` and start again.
