---
navigation_title: "PolySwarm"
type: reference
description: "Use the PolySwarm connector to look up file and URL verdicts, scan and detonate samples, search indicators and metadata, download samples, and run YARA hunts."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# PolySwarm connector [polyswarm-action-type]

Use the PolySwarm connector to look up the multi-engine verdict of a file hash or a URL, read the indicators that PolySwarm sandboxes observed for a sample, and search the indicator and metadata indexes. Actions that start work in PolySwarm can scan a file or URL, rescan a sample, detonate (run in an isolated environment) a file, URL, or known sample in a sandbox, download a sample, and manage YARA rulesets (YARA is a rule language that matches malware by patterns) with live and historical hunts. The connector works with PolySwarm, the cloud (SaaS) service, through its REST API v3 at `https://api.polyswarm.network`.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions marked _(Not exposed to agents)_ start scans, detonations, downloads, or hunts, or change rulesets and hunt results: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run them, including a workflow that an agent starts. Scans, detonations, downloads, and hunts use the quota of your PolySwarm plan.
::::

## Create connectors in {{kib}} [define-polyswarm-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [polyswarm-api-credentials]

1. Sign in to the PolySwarm portal.
2. Open the API keys of your account, and create a key or copy an existing one.
3. Paste the key into the connector.

The features of your PolySwarm plan decide which actions work. [Required plan features](#polyswarm-plan-features) lists the feature each action needs.

### Connector configuration [polyswarm-connector-configuration]

PolySwarm connectors have the following configuration properties:

Community
:   The PolySwarm community the actions use when an action doesn't name one: `default` (the public community, the default) or `private` (your private community, when your plan has one). Actions that take a `community` input use that value instead.

API key
:   The API key of your PolySwarm account. The connector sends it in the `Authorization` header.

### Connector networking configuration [polyswarm-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host `api.polyswarm.network` must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`). The upload actions (`scanFile`, `scanUrl`, `sandboxFile`, and `sandboxUrl`) also send the content to the storage host named in the upload link that PolySwarm returns, so that host must be allowed too.

### Test connectors [polyswarm-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the features and quotas of the account behind the API key, which confirms the key.

## Connector actions [polyswarm-connector-actions]

The PolySwarm connector exposes the following actions:

`getAccountFeatures`
:   Returns the features and quotas of the PolySwarm plan behind the API key in `features`, as PolySwarm sends them. Use it when an action fails with a 401 or 403 error.

`searchHash`
:   Looks up the existing verdict of a file by `hash`: a sha256 (64 hexadecimal characters), sha1 (40), or md5 (32). No new scan is started. Returns `found` and `artifacts` (the records as PolySwarm sends them, including the PolyScore, detections, malware family, and first and last seen dates). `found` is `false`, and not an error, when PolySwarm has no record. PolySwarm refuses a sha1 or md5 that matches several samples as ambiguous: search with the sha256. For a sample that was detonated in a sandbox, the records can be several MB, and the action fails with the response size error described in [Behavior of the actions](#polyswarm-action-behavior).

`searchUrl`
:   Looks up the existing verdict of a `url`. Send the plain URL: defanged values (URLs altered so they can't be opened by mistake), such as `hxxp` or `[.]`, don't match. Returns `found` and `artifacts`. `found` is `false`, and not an error, when PolySwarm has no record.

`scanFile` _(Not exposed to agents)_
:   Uploads a file for a new multi-engine scan: `fileName` and the file content in `contentBase64` (standard base64 with padding). Set `archiveType` (`zip`, `7zip`, or `pdf`) and `archivePassword` when the file is an archive that holds a single file, or a password-protected PDF, that PolySwarm opens before the scan. `scanConfig` (`default`, `more-time`, or `most-time`) sets how long the engines get. Returns `scanId` for `getScanResult` and the started scan in `result`.

`scanUrl` _(Not exposed to agents)_
:   Submits a `url` for a new multi-engine scan. Every call starts a new scan: use `searchUrl` for an existing verdict. Returns `scanId` for `getScanResult` and the started scan in `result`.

`getScanResult`
:   Returns one scan by `scanId` as PolySwarm sends it, with `scanState` added. `scanState` is `failed` when `failed` is `true`, `finished` when `window_closed` is `true`, and `running` otherwise: ask again later. Act on a result only when `scanState` is `finished`.

`rescanHash` _(Not exposed to agents)_
:   Starts a new scan of a file PolySwarm already holds, by sha256, sha1, or md5, with the current engines. It rescans files only: rescan a URL with `rescanById`. Returns `scanId` and `result`.

`rescanById` _(Not exposed to agents)_
:   Starts a new scan from an earlier `scanId` of a file or a URL. Returns `scanId` and `result`.

`searchIoc`
:   Searches the sandbox indicator index (indicators of compromise, IOCs) by at least one of `ip`, `domain`, `imphash` (32 hexadecimal characters), or `ttp` (a MITRE ATT&CK technique such as `T1059` or `T1059.001`). Returns the matching sample sha256 values in `results`, or the artifact records when `withArtifacts` is `true`, with `hasMore` and `offset`. `community` sets the community to search; empty uses the connector's **Community** setting.

`searchMetadata`
:   Searches the metadata index with a `query` in Elasticsearch query string syntax, for example `polyunite.malware_family:Emotet`. Field names are case-sensitive. `include` and `exclude` pick the fields of each record. Returns `results`, `hasMore`, and `offset`.

`getIocsByHash`
:   Returns, in `iocs`, the indicators that PolySwarm sandboxes observed for a sample by sha256, sha1, or md5: `ips`, `urls`, `ttps` (MITRE techniques), and `imphash` (the import hash, an empty string when there is none). An empty result is normal for a sample that was never detonated. PolySwarm refuses a sha1 or md5 that matches several samples as ambiguous: search with the sha256.

`downloadArtifact` _(Not exposed to agents)_
:   Downloads a sample by sha256, sha1, or md5 and returns it as base64 text in `contentBase64`, with `size` in bytes. The connector returns the content as text and never runs it. {{kib}} limits the size of a connector response (`xpack.actions.maxResponseContentLength`, 1 MB by default): a larger sample fails with an error that names the setting, and no content is returned. To download larger samples, raise the setting, which applies to every connector. A 404 error means that the sample isn't in PolySwarm's collection of samples, or that PolySwarm withholds it because it's known-good. If PolySwarm answers with a JSON message instead of the file, the action fails.

`createRuleset` _(Not exposed to agents)_
:   Creates a YARA ruleset from a `name`, the YARA rules text in `yara`, and an optional `description`. Returns `rulesetId` and `result`. PolySwarm doesn't check the name for duplicates: two rulesets can have the same name.

`getRuleset`
:   Returns one ruleset by `rulesetId` with its name, description, YARA text, and `livescan_id`, which isn't `null` while a live hunt runs on the ruleset.

`listRulesets`
:   Lists the rulesets of the account, optionally filtered by part of the `name`, `status` `active` (a live hunt runs), or `favoritesOnly`. Each row has `id`, `livescan_id`, `rule_count`, `historical_hunt_count`, and `new_results_count`. Returns `rulesets`, `hasMore`, and `offset`. `offset` is an opaque cursor that PolySwarm returns: pass it back unchanged, and don't invent one (a number such as `0` or `1` is refused with a 400 error).

`updateRuleset` _(Not exposed to agents)_
:   Changes the `name`, `yara` text, or `description` of a ruleset. Only the fields you give are sent, at least one is required, and the other fields keep their values. PolySwarm keeps no earlier version: read the ruleset with `getRuleset` first if you may need it again. Returns `rulesetId` and `result`.

`deleteRuleset` _(Not exposed to agents)_
:   Deletes a ruleset by `rulesetId`. Returns `rulesetId` and `result`, the whole ruleset as it was with `deleted` set to `true`. A running live hunt isn't stopped first, and PolySwarm's refusal is returned as an error. This can't be undone.

`startLiveHunt` _(Not exposed to agents)_
:   Starts a live hunt for a ruleset: new samples submitted to PolySwarm are matched against its YARA rules. PolySwarm might replace the live hunt that is already running on the account when you start another, so check `listRulesets` first. Returns `rulesetId`, `liveHuntId` (the `livescan_id` of the ruleset), and `result`.

`stopLiveHunt` _(Not exposed to agents)_
:   Stops the live hunt of a ruleset. The ruleset and its results are kept. Returns `rulesetId` and `result`.

`getLiveHuntResults`
:   Lists live hunt matches, optionally for one `liveHuntId`, for the last `since` seconds (`0` or empty returns all retained results), and for a malware `family`. Each row has `id`, `livescan_id`, `sha256`, `rule_name`, and `created`. Returns `results`, `hasMore`, and `offset`.

`deleteLiveFeed` _(Not exposed to agents)_
:   Deletes live hunt results by the `id` values of rows from `getLiveHuntResults`, given in `resultIds`. Deleted results can't be restored.

`startHistoricalHunt` _(Not exposed to agents)_
:   Starts a historical hunt of a ruleset over the samples that PolySwarm already holds. `windowDays` is `30`, `60`, `90`, or `180` days back; empty uses the maximum of your plan. Returns `huntId` for `getHistoricalHunt` and `getHistoricalHuntResults`, and `result`.

`getHistoricalHunt`
:   Returns a historical hunt by `huntId` as PolySwarm sends it, with `status`, `window_days`, `rule_id`, and `source_rule_changed`.

`getHistoricalHuntResults`
:   Lists the matches of a historical hunt, optionally filtered by `ruleName`, malware `family`, `polyscoreLower`, and `polyscoreUpper`. Each row has `id`, `historicalscan_id`, `sha256`, `rule_name`, and `created`. Returns `results`, `hasMore`, and `offset`.

`listSandboxProviders`
:   Lists the sandbox providers and their virtual machines that are available to the account, in `providers`. The providers differ by account, for example `cape` and `polyswarm-sandbox`. The sandbox actions take `providerSlug` and `vmSlug` from this list.

`sandboxFile` _(Not exposed to agents)_
:   Uploads a file (`fileName` and `contentBase64`) and detonates it in a sandbox, given by `providerSlug` and `vmSlug`. Set `archiveType` (`zip` or `pdf`) and `archivePassword` for an archive that holds a single file, or for a password-protected PDF. Returns `sandboxTaskId` for `sandboxTaskStatus`, and `result`.

`sandboxUrl` _(Not exposed to agents)_
:   Detonates a `url` in a sandbox, given by `providerSlug` and `vmSlug`. `browser` accepts `edge`. Returns `sandboxTaskId` and `result`.

`sandboxArtifact` _(Not exposed to agents)_
:   Detonates a sample that PolySwarm already holds, without uploading it. Give its `artifactId`, the `id` of a record that `searchHash` returns in `artifacts`, and the sandbox with `providerSlug` and the optional `vmSlug`. `networkEnabled` turns internet access in the virtual machine on or off; empty uses the PolySwarm default. It makes one request. To detonate a sample by its hash, run `searchHash` first and pass the `id` of the record to `sandboxArtifact`. Returns `sandboxTaskId` and `result`.

`sandboxTaskStatus`
:   Returns a sandbox task by `sandboxTaskId`: `status` (`PENDING`, `STARTED`, `DELAYED`, `COLLECTING_DATA`, `SUCCEEDED`, `FAILED`, `TIMEDOUT`, `FAILED_REIMBURSED`, or `TIMEDOUT_REIMBURSED`) and, once finished, a summary of the report. The fields of the task are at the top level of the output, with no `result` member. The output is a summary of the report, not the whole report: the signatures (`name`, `description`, `severity`), the dropped files, a flat list of the first 50 processes (`pid`, `parent_id`, `name`, `commandLine`), the counts of the behavior summary (for example `keysTotal`), the counts of the network lists and the first hosts and domains, and the artifact list. The connector cuts texts to 300 characters (command lines and descriptions to 200) and lists to 25 entries, each with its real total next to it (for example `droppedTotal`). It removes the raw process traces and the upload link. These cuts are limits of this connector, not of PolySwarm. A finished detonation of a file is about 7.5 MB at PolySwarm, so a {{kib}} administrator must raise the response limit first: see Size of the answers in [Behavior of the actions](#polyswarm-action-behavior).

`sandboxTaskLatest`
:   Returns the most recent sandbox task for a `sha256` in the named `sandbox`, for example `cape`, with its status and, once finished, the same summary of the report as `sandboxTaskStatus`. A finished detonation of a file is about 7.5 MB at PolySwarm, so it needs the raised {{kib}} response limit.

### Behavior of the actions [polyswarm-action-behavior]

* **Community.** Actions with a `community` input use it, and the connector's **Community** setting when it's empty.
* **Hashes and identifiers.** A `hash` must be 32, 40, or 64 hexadecimal characters, and the connector picks md5, sha1, or sha256 from the length. Scan, ruleset, hunt, result, and sandbox task IDs contain digits only and are returned as strings, because PolySwarm IDs can be larger than a JavaScript number holds exactly.
* **Files.** `contentBase64` must be standard base64 with padding, without line breaks, and at most 10,485,760 characters, which is a file of about 7.5 MB. This is the connector's own limit, which fits a workflow step input, not a PolySwarm limit: the largest file that PolySwarm accepts depends on your plan, and `getAccountFeatures` shows it. An archive that PolySwarm opens must hold a single file. Every action makes one request to PolySwarm, except `scanFile`, `scanUrl`, `sandboxFile`, and `sandboxUrl`, which make three because the submission protocol of PolySwarm needs them: create the submission, upload the content to the link that PolySwarm returns, then start it. If one of the three fails, the action fails with its status and the connector doesn't start the submission that it created.
* **Files from Elastic.** When a workflow passes a file that it took from Elastic Security, such as an Elastic Defend quarantine file or a case attachment, convert the file to base64 in the step that comes right before the upload action. A wait or approval step in between loses the file. An Elastic Defend quarantine file is a password-protected zip: pass `archiveType` `zip` and its password.
* **Asynchronous work.** Scans, sandbox tasks, and historical hunts run in PolySwarm after the action returns. The connector never waits: read the state with `getScanResult`, `sandboxTaskStatus`, or `getHistoricalHunt`, and stop after a limited number of attempts so that a workflow never loops forever. PolySwarm suggests asking for a sandbox task every 30 seconds.
* **Pagination.** `searchIoc`, `searchMetadata`, `listRulesets`, `getLiveHuntResults`, and `getHistoricalHuntResults` return one page per call with `hasMore` and `offset`. Pass `offset` back unchanged to read the next page. `limit` sets the page size. When you don't set it, the connector asks for 25. This is a default of the connector, not a PolySwarm limit.
* **Size of the answers.** {{kib}} limits the size of a connector response (`xpack.actions.maxResponseContentLength`, 1 MB by default), and an answer larger than it fails the action with an error that names the setting, the limit, and the size when it's known. A finished file detonation is about 7.5 MB at PolySwarm (7.0 to 7.5 MB), and {{kib}} checks the size before the connector sees the answer, so `sandboxTaskLatest` and `sandboxTaskStatus` fail with that error until a {{kib}} administrator raises the setting to at least 10 MB, and `searchHash` can fail the same way for a sample that was detonated. For very large answers {{kib}} might close the connection before it reports the size, and the action then fails with a connection error such as `read ECONNRESET`; raising the setting fixes that too. The setting applies to every connector. With the setting raised, the two sandbox task actions return a summary of the report (see their entries); a finished URL detonation is small and needs no change. `downloadArtifact` reports the same error for a sample larger than the limit.
* **Errors.** A failed request fails the action with the HTTP status that PolySwarm returned, and the error includes the message from PolySwarm when it sends one. An empty answer from PolySwarm is an empty list. An answer that carries an `errors` member or the status `error` fails the action with the message from PolySwarm, for every action. A search for a hash or URL returns `found: false` only for an empty answer or a successful PolySwarm answer without results, and any other answer fails. Any other answer without the expected list of results, or without the ID of the ruleset, scan, hunt, or sandbox task that an action starts, also fails the action. A 429 error means that a quota or rate limit was reached. A 401 or 403 error means that the API key isn't valid or that your plan doesn't include the feature: run `getAccountFeatures` to check the key and see the features and quotas.

## Required plan features [polyswarm-plan-features]

Every call uses the API quota of your PolySwarm plan, and features such as scanning might have their own monthly or daily quota. The free Community plan includes only a few features and has low quotas, so most of the actions in this connector need a paid plan, such as an Enterprise plan. The following table shows which plan feature each action needs.

| Action | Plan feature | Community plan |
| --- | --- | --- |
| `getAccountFeatures`, `searchHash`, `searchUrl`, `getScanResult` | Hash and URL search, scan results | Included |
| `scanFile`, `scanUrl` | Scan | Included |
| `searchMetadata` | Metadata search | Included, with a monthly quota |
| `rescanHash`, `rescanById` | Scan | Included. PolySwarm doesn't scan files that it already knows are safe (Known Good), and answers 404 for them |
| `searchIoc`, `getIocsByHash` | IOC lookups | Not included |
| `downloadArtifact` | Download | Not included |
| `createRuleset`, `getRuleset`, `listRulesets`, `updateRuleset`, `deleteRuleset`, `startLiveHunt`, `stopLiveHunt`, `getLiveHuntResults`, `deleteLiveFeed`, `startHistoricalHunt`, `getHistoricalHunt`, `getHistoricalHuntResults` | Hunting | Not included |
| `listSandboxProviders`, `sandboxFile`, `sandboxUrl`, `sandboxTaskStatus`, `sandboxTaskLatest` | Sandbox | Not included |
| `sandboxArtifact` | Sandbox | Not included |

On a plan that doesn't include a feature, PolySwarm refuses the request with a 401 error, and the action fails with a message that says the API key isn't valid or that your plan doesn't include the feature. Run `getAccountFeatures` to see the features and quotas of your plan.
