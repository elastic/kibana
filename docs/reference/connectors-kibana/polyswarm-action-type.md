---
navigation_title: "PolySwarm"
type: reference
description: "Use the PolySwarm connector to look up file and URL verdicts, scan and detonate samples, search indicators and metadata, download samples, and run YARA hunts."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# PolySwarm connector [polyswarm-action-type]

PolySwarm is a cloud threat intelligence service that scans files and URLs with many anti-malware engines. It combines their verdicts into a PolyScore, a score from 0 to 1 of how likely a file is to be malware. With the PolySwarm connector, you can look up the verdict of a file hash or URL, read the indicators that PolySwarm sandboxes observed for a sample, and search indicators of compromise and sample metadata. You can also scan or rescan files and URLs, download samples, and detonate (run in an isolated environment) a file, URL, or known sample in a sandbox. For live and historical hunts, you can manage rulesets written in YARA, a rule language that matches malware by patterns. The connector uses the PolySwarm REST API v3 at `https://api.polyswarm.network`.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only actions that read data. The actions marked _(Not exposed to agents)_ start scans, detonations, downloads, or hunts, change rulesets and hunt results, or return sandbox reports that are too large for an agent. You can run these actions in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run them, including a workflow that an agent starts. Scans, detonations, downloads, and hunts use the quota of your PolySwarm plan.
::::

## Prerequisites [polyswarm-prerequisites]

To use the PolySwarm connector, you need:

* On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
* A PolySwarm account with an API key.

### Required plan features [polyswarm-plan-features]

Every call uses the API quota of your PolySwarm plan, and features such as scanning might have their own monthly or daily quota. The free Community plan includes only a few features and has low quotas. Most actions in this connector need a paid plan, such as an Enterprise plan. The following table shows which plan feature each action needs.

| Action | Plan feature | Community plan |
| --- | --- | --- |
| `getAccountFeatures`, `searchHash`, `searchUrl`, `getScanResult` | Hash and URL search, scan results | Included |
| `scanFile`, `scanUrl`, `rescanHash`, `rescanById` | Scan | Included |
| `searchMetadata` | Metadata search | Included, with a monthly quota |
| `searchIoc`, `getIocsByHash` | IOC lookups | Not included |
| `downloadArtifact` | Download | Not included |
| `createRuleset`, `getRuleset`, `listRulesets`, `updateRuleset`, `deleteRuleset`, `startLiveHunt`, `stopLiveHunt`, `getLiveHuntResults`, `deleteLiveFeed`, `startHistoricalHunt`, `getHistoricalHunt`, `getHistoricalHuntResults` | Hunting | Not included |
| `listSandboxProviders`, `sandboxFile`, `sandboxUrl`, `sandboxArtifact`, `sandboxTaskStatus`, `sandboxTaskLatest` | Sandbox | Not included |

## Create connectors in {{kib}} [define-polyswarm-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [polyswarm-api-credentials]

1. Sign in to the [PolySwarm portal](https://polyswarm.network).
2. Open the API keys of your account, and create a key or copy an existing one.
3. Enter the key in the **API key** field of the connector.

The features of your PolySwarm plan decide which actions work. [Required plan features](#polyswarm-plan-features) lists the feature each action needs.

### Connector configuration [polyswarm-connector-configuration]

PolySwarm connectors have the following configuration properties:

Community
:   The PolySwarm community that lookups, scans, downloads, and sandbox tasks use when their `community` input is empty. Select `default` for the public community, or `private` for your private community if your plan has one. This setting is required and has no default, so choose it on purpose. In the public community, the files and URLs that you submit and their metadata are open to the wider PolySwarm community. Only `private` keeps them within your community. The `searchMetadata`, ruleset, and hunt actions don't use this setting.

API key
:   The API key of your PolySwarm account. The connector sends it in the `Authorization` header.

### Connector networking configuration [polyswarm-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host `api.polyswarm.network` must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`). The upload actions (`scanFile`, `scanUrl`, `sandboxFile`, and `sandboxUrl`) also send the content to the storage host named in the upload link that PolySwarm returns. Add that host to the list too. The PolySwarm API reference shows `s3.us-east-2.amazonaws.com`, but PolySwarm can change this host without notice. If an upload is refused, check the host of the failing link in your proxy or network logs. The connector sends the content only to an `https` link.

### Test connectors [polyswarm-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. To confirm the API key, the test reads the features and quotas of your PolySwarm account.

## Connector actions [polyswarm-connector-actions]

The PolySwarm connector exposes the following actions:

### Account and lookups [polyswarm-actions-lookups]


`getAccountFeatures`
:   Returns the features and quotas of the PolySwarm plan behind the API key in `features`, as PolySwarm sends them. Use it when an action fails with a 401 or 403 error.

`searchHash`
:   Looks up the existing verdict of a file by `hash`, which can be a sha256 (64 hexadecimal characters), sha1 (40), or md5 (32). No new scan is started. Returns `found` and `artifacts` (the records as PolySwarm sends them, including the PolyScore, detections, malware family, and first and last seen dates). `found` is `false`, and not an error, when PolySwarm has no record.

    If a sha1 or md5 matches several samples, PolySwarm returns a 400 error that lists the candidate sha256 values. Search again with one of them.

    For a sample that was detonated in a sandbox, the records can be several MB and exceed the {{kib}} response limit. Refer to **Size of the answers** in [Behavior of the actions](#polyswarm-action-behavior).

`searchUrl`
:   Looks up the existing verdict of a `url`. Send the plain URL. Defanged values (URLs altered so they can't be opened by mistake), such as `hxxp` or `[.]`, don't match. Returns `found` and `artifacts`. `found` is `false`, and not an error, when PolySwarm has no record.

### Scans [polyswarm-actions-scans]


`scanFile` _(Not exposed to agents)_
:   Uploads a file for a new multi-engine scan. Provide `fileName` and the file content in `contentBase64` (standard base64 with padding). For a `zip` or `7zip` archive that holds a single file, or for a password-protected PDF, set `archiveType` (`zip`, `7zip`, or `pdf`). If the file has a password, also set `archivePassword`. PolySwarm then opens the file before the scan. `scanConfig` (`default`, `more-time`, or `most-time`) sets how long the engines get. Returns `scanId` for `getScanResult` and the started scan in `result`.

`scanUrl` _(Not exposed to agents)_
:   Submits a `url` for a new multi-engine scan. Every call starts a new scan. To read an existing verdict, use `searchUrl`. Returns `scanId` for `getScanResult` and the started scan in `result`.

`getScanResult`
:   Returns one scan by `scanId` as PolySwarm sends it, with `scanState` added. `scanState` is `failed` when `failed` is `true`, `finished` when `window_closed` is `true`, and `running` otherwise. While the scan is `running`, call the action again later. Act on a result only when `scanState` is `finished`.

`rescanHash` _(Not exposed to agents)_
:   Starts a new scan of a file PolySwarm already holds, by sha256, sha1, or md5, with the current engines. It rescans files only. To rescan a URL, use `rescanById`. PolySwarm doesn't scan files that it already knows are safe (Known Good), and the rescan actions return a 404 error for them. Returns `scanId` and `result`.

`rescanById` _(Not exposed to agents)_
:   Starts a new scan from an earlier `scanId` of a file or a URL. Returns `scanId` and `result`.

### Indicators, metadata, and samples [polyswarm-actions-indicators]


`searchIoc`
:   Searches the sandbox indicator index (indicators of compromise, IOCs) by at least one of `ip`, `domain`, `imphash` (32 hexadecimal characters), or `ttp` (a MITRE ATT&CK technique such as `T1059` or `T1059.001`). Returns the matching sample sha256 values in `results`, or the artifact records when `withArtifacts` is `true`, with `hasMore` and `offset`.

`searchMetadata`
:   Searches the metadata index with a `query` in Elasticsearch query string syntax, for example `polyunite.malware_family:Emotet`. Field names are case-sensitive. `include` and `exclude` pick the fields of each record. Returns `results`, `hasMore`, and `offset`.

`getIocsByHash`
:   Returns, in `iocs`, the indicators that PolySwarm sandboxes observed for a sample by sha256, sha1, or md5: `ips`, `urls`, `ttps` (MITRE techniques), and `imphash` (the import hash, an empty string when there is none). An empty result is normal for a sample that was never detonated. If a sha1 or md5 matches several samples, PolySwarm returns a 400 error that lists the candidate sha256 values. Search again with one of them.

`downloadArtifact` _(Not exposed to agents)_
:   Downloads a sample by sha256, sha1, or md5 and returns it as base64 text in `contentBase64`, with `size` in bytes. The connector returns the content as text and never runs it. A sample larger than the {{kib}} response limit fails with `status none`, and no content is returned. To download a larger sample in a workflow, refer to **Size of the answers** in [Behavior of the actions](#polyswarm-action-behavior). The error of a failed download holds only the HTTP status, because the download link is signed. A 404 status means that the sample isn't in PolySwarm's collection of samples, or that PolySwarm withholds it because it's known-good.

### Rulesets and hunts [polyswarm-actions-hunts]


`createRuleset` _(Not exposed to agents)_
:   Creates a YARA ruleset from a `name`, the YARA rules text in `yara`, and an optional `description`. Returns `rulesetId` and `result`. PolySwarm doesn't check the name for duplicates. Two rulesets can have the same name.

`getRuleset`
:   Returns one ruleset by `rulesetId` with its name, description, YARA text, and `livescan_id`, which isn't `null` while a live hunt runs on the ruleset.

`listRulesets`
:   Lists the rulesets of the account, optionally filtered by part of the `name`, `status` `active` (a live hunt runs), or `favoritesOnly`. Each row has `id`, `livescan_id`, `rule_count`, `historical_hunt_count`, and `new_results_count`. Returns `rulesets`, `hasMore`, and `offset`. `offset` is an opaque cursor that PolySwarm returns. Pass it back unchanged. A made-up value, such as `0` or `1`, returns a 400 error.

`updateRuleset` _(Not exposed to agents)_
:   Changes the `name`, `yara` text, or `description` of a ruleset. Only the fields you give are sent, at least one is required, and the other fields keep their values. PolySwarm keeps no earlier version. If you might need it again, read the ruleset with `getRuleset` first. Returns `rulesetId` and `result`.

`deleteRuleset` _(Not exposed to agents)_
:   Deletes a ruleset by `rulesetId`. Returns `rulesetId` and `result`, the whole ruleset as it was with `deleted` set to `true`. The delete can't be undone. The action doesn't stop a running live hunt first. If PolySwarm refuses the delete, the action returns an error.

`startLiveHunt` _(Not exposed to agents)_
:   Starts a live hunt for a ruleset. New samples submitted to PolySwarm are matched against its YARA rules. PolySwarm might replace the live hunt that's already running on your account when you start another one. Check `listRulesets` first. Returns `rulesetId`, `liveHuntId` (the `livescan_id` of the ruleset), and `result`.

`stopLiveHunt` _(Not exposed to agents)_
:   Stops the live hunt of a ruleset. The ruleset and its results are kept. Returns `rulesetId` and `result`.

`getLiveHuntResults`
:   Lists live hunt matches, optionally for one `liveHuntId`, for the last `since` seconds (`0` or empty returns all retained results), and for a malware `family`. Each row has `id`, `livescan_id`, `sha256`, `rule_name`, and `created`. Returns `results`, `hasMore`, and `offset`.

`deleteLiveFeed` _(Not exposed to agents)_
:   Deletes live hunt results by the `id` values of rows from `getLiveHuntResults`, given in `resultIds`. Deleted results can't be restored.

`startHistoricalHunt` _(Not exposed to agents)_
:   Starts a historical hunt of a ruleset over the samples that PolySwarm already holds. `windowDays` sets how many days back the hunt searches: `30`, `60`, `90`, or `180`. If you leave it empty, PolySwarm uses the maximum of your plan. Returns `huntId` for `getHistoricalHunt` and `getHistoricalHuntResults`, and `result`.

`getHistoricalHunt`
:   Returns a historical hunt by `huntId` as PolySwarm sends it, with `status`, `window_days`, `rule_id`, and `source_rule_changed`.

`getHistoricalHuntResults`
:   Lists the matches of a historical hunt, optionally filtered by malware `family`. The PolySwarm API documents a rule name and PolyScore bounds for this call, but PolySwarm didn't apply them when tested: every row of the hunt was still returned. The connector doesn't offer them, so filter the rows by rule or score in your workflow. Each row has `id`, `historicalscan_id`, `sha256`, `rule_name`, and `created`. Returns `results`, `hasMore`, and `offset`.

### Sandbox [polyswarm-actions-sandbox]


`listSandboxProviders`
:   Lists the sandbox providers and their virtual machines that are available to the account, in `providers`. The providers differ by account, for example `cape` and `polyswarm-sandbox`. The sandbox actions take `providerSlug` and `vmSlug` from this list.

`sandboxFile` _(Not exposed to agents)_
:   Uploads a file (`fileName` and `contentBase64`) and detonates it in a sandbox, given by `providerSlug` and `vmSlug`. Set `archiveType` (`zip` or `pdf`) and `archivePassword` for an archive that holds a single file, or for a password-protected PDF. Returns `sandboxTaskId` for `sandboxTaskStatus`, and `result`.

`sandboxUrl` _(Not exposed to agents)_
:   Detonates a `url` in a sandbox, given by `providerSlug` and `vmSlug`. `browser` accepts `edge`. Returns `sandboxTaskId` and `result`.

`sandboxArtifact` _(Not exposed to agents)_
:   Detonates a sample that PolySwarm already holds, without uploading it. To detonate a sample by its hash, run `searchHash` first, then pass the `id` of a record in `artifacts` as `artifactId`. Set the sandbox with `providerSlug` and, optionally, `vmSlug`. `networkEnabled` turns internet access in the virtual machine on or off. If you leave it empty, PolySwarm turns internet access on for the public community and off for a private community. Returns `sandboxTaskId` and `result`.

`sandboxTaskStatus` _(Not exposed to agents)_
:   Returns a sandbox task by `sandboxTaskId` as PolySwarm sends it, without the upload link: `status` (`PENDING`, `STARTED`, `DELAYED`, `COLLECTING_DATA`, `SUCCEEDED`, `FAILED`, `TIMEDOUT`, `FAILED_REIMBURSED`, or `TIMEDOUT_REIMBURSED`) and, once finished, the whole report in `report`. The fields of the task are at the top level of the output, with no `result` member. A finished report of a file can be larger than the {{kib}} response limit. Before you read one, refer to **Size of the answers** in [Behavior of the actions](#polyswarm-action-behavior).

`sandboxTaskLatest` _(Not exposed to agents)_
:   Returns the most recent sandbox task for a `sha256` in the named `sandbox`, for example `cape`, in the same form as `sandboxTaskStatus`. The same response limit applies to a finished report of a file.

## Behavior of the actions [polyswarm-action-behavior]

* **Hashes and IDs.** A `hash` input accepts a sha256, sha1, or md5 value, and the connector detects the type from its length. Scan, ruleset, hunt, result, and sandbox task IDs contain only digits and are returned as strings. Pass them back as strings to keep every digit.
* **Input limits.** The connector enforces the following maximums:
  * Numbers: `limit` 1 to 100, `polyscoreLower` and `polyscoreUpper` 0 to 1, `since` 31,536,000 seconds (365 days).
  * IDs: 20 digits each, and 100 IDs in `resultIds`.
  * Characters:
    * `yara`: 1,048,576
    * `query`: 4,096
    * `url` and `offset`: 2,048
    * `description`: 2,000
    * `archivePassword`: 256
    * `name` and `fileName`: 255
    * `domain`: 253
    * `family`, `ruleName`, `include`, `exclude`, `providerSlug`, `vmSlug`, and `sandbox`: 128
* **Files.** `contentBase64` takes standard base64 with padding and without line breaks, up to 10,485,760 characters (a file of about 7.5 MB). This is the connector's limit, sized for a workflow step input. PolySwarm also limits file size by plan, and `getAccountFeatures` shows your limit. An archive that PolySwarm opens must hold a single file. If any part of an upload fails, the action fails and the connector doesn't start the scan or sandbox task.
* **Files from Elastic.** When a workflow passes a file that it took from Elastic Security, such as an Elastic Defend quarantine file or a case attachment, first check the **Community** setting: in the public community, the file and its metadata are open to the wider PolySwarm community. Then convert the file to base64 in the step that comes right before the upload action. A wait or approval step in between loses the file. An Elastic Defend quarantine file is a password-protected zip. Set `archiveType` to `zip` and `archivePassword` to its password.
* **Asynchronous work.** Scans, sandbox tasks, and historical hunts keep running in PolySwarm after the action returns, and the connector doesn't wait for them. Check their state with `getScanResult`, `sandboxTaskStatus`, or `getHistoricalHunt`. In a workflow, set a maximum number of checks to avoid an endless loop. PolySwarm suggests checking a sandbox task every 30 seconds.
* **Pagination.** `searchIoc`, `searchMetadata`, `listRulesets`, `getLiveHuntResults`, and `getHistoricalHuntResults` return one page per call with `hasMore` and `offset`. Pass `offset` back unchanged to read the next page. `limit` sets the page size, at most 100. The default is 25.
* **Size of the answers.** {{kib}} limits the size of a connector response (`xpack.actions.maxResponseContentLength`, 1 MB by default), and an answer larger than it fails the action. A finished sandbox report of a file can be several MB (7.0 to 7.5 MB measured), so to read it with `sandboxTaskStatus` or `sandboxTaskLatest` in a workflow, set `max-step-size: 10mb` on that step. Workflows passes it on as the response limit of that one call, so the {{kib}} setting stays as it is for every other connector. The same applies to `downloadArtifact` for a large sample, and to `searchHash`, which can return an answer of several MB for a sample that was detonated. Without `max-step-size`, the step fails with the error `ActionsResponseContentLengthExceeded`, which names `max-step-size` as the fix. Outside a workflow, for example in a test run of the action, it fails with an error such as `maxContentLength size of 1048576 exceeded` or `read ECONNRESET`. Agent Builder has no per-call option, and an answer of several MB doesn't fit an agent turn, so don't raise the global setting for `searchHash`. A finished report of a URL is small and needs no change.
* **Errors.** A failed request fails the action with the HTTP status that PolySwarm returned. For a 400, 404, 409, or 422 error, the message includes the text that PolySwarm sent. `searchHash` and `searchUrl` return `found: false` for a 404 error or an answer without records. A failed upload or download reports only its status, because the link is signed. A 429 error means that a quota or rate limit was reached. A 401 or 403 error means that the API key isn't valid or that your plan doesn't include the feature. To check the key and see your features and quotas, run `getAccountFeatures`.
