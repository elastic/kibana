---
navigation_title: "CAPE Sandbox"
type: reference
description: "Use the CAPE Sandbox connector to detonate files and URLs, get analysis reports, network captures, and dropped files, and look up earlier analyses by hash."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# CAPE Sandbox connector [cape-sandbox-action-type]

Use the CAPE Sandbox connector to analyze suspicious files and URLs in [CAPE](https://capev2.readthedocs.io/en/latest/), an open source malware sandbox. After a sample runs in an analysis virtual machine, you get the report, the network capture (PCAP), and the files the sample dropped. Earlier analyses of a sample are also searchable by hash. The connector uses the [CAPE REST API](https://capev2.readthedocs.io/en/latest/usage/api.html) and works with a self-hosted CAPE server.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the actions that read data, except the file downloads. The actions that start an analysis or delete data in CAPE (`submitFile`, `submitUrl`, and `deleteTask`) and the file downloads (`getPcap` and `getDroppedFiles`) aren't available to agents. Run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector.
::::

## Prerequisites [cape-sandbox-prerequisites]

* On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
* Network access from {{kib}} to the CAPE server. With {{ech}} or {{serverless-full}}, a self-hosted CAPE server must be reachable from the internet.
* A CAPE user with an API token. The CAPE administrator sets the API options in the `api.conf` file of the CAPE server:
    * `listMachines`, `getStatus`, and `deleteTask` are turned off in a default CAPE installation. They need `enabled = yes` in the `[machinelist]`, `[cuckoostatus]`, and `[taskdelete]` sections. A staff user can delete tasks without `[taskdelete]`.
    * CAPE doesn't check API tokens by default, and it accepts requests with any token. To require a valid token, set `token_auth_enabled = yes` in the `[api]` section. The **API token** field needs a value either way.
    * With token authentication and rate limiting on, CAPE limits each user to a number of requests per minute (5 by default). Staff users aren't limited.
* If the CAPE server limits report downloads (`reports_dl_allowed_to_all = no` in `web.conf`), `getReport` needs a CAPE user with permission to download reports.
* `getReport` returns the lite report by default, which a default CAPE installation doesn't create. Set `enabled = yes` in the `[litereport]` section of the `reporting.conf` file of the CAPE server before the analysis runs.

## Create connectors in {{kib}} [define-cape-sandbox-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cape-sandbox-api-credentials]

1. Sign in to the CAPE web interface.
2. Open the API key page at `/accounts/api-keys/` on your CAPE server and create a key. CAPE shows a new key only once. If you can't open the page, ask your CAPE administrator for a token.
3. In the connector's **API token** field, enter the word `Token`, a space, and the key. For example, `Token 1a2b3c4d`.

### Connector configuration [cape-sandbox-connector-configuration]

CAPE Sandbox connectors have the following configuration properties:

CAPE URL
:   The address of your CAPE web server, without `/apiv2`. Include `http://` or `https://`, and the port if the server doesn't use the standard one, for example `https://capesandbox.com` or `http://cape.example.internal:8000`. The address can't contain credentials, a query, or a fragment, and it is at most 2,048 characters. A default CAPE installation serves the web interface and the API over `http` on port 8000. Over `http`, the API token and the files you submit travel unencrypted.

API token
:   The whole value of the `Authorization` header: `Token` followed by a space and the CAPE API key. The connector sends it as you enter it.

CA certificate (PEM)
:   Optional. The certificate authority that signed the certificate of a self-hosted CAPE server that uses `https` with a private certificate.

Verification mode
:   Optional. How {{kib}} checks the TLS certificate of the CAPE server: `full`, `certificate`, or `none`. Use `none` only for a lab server with a self-signed certificate.

### Connector networking configuration [cape-sandbox-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your CAPE URL.

### Test connectors [cape-sandbox-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test checks the CAPE URL, the API, and the token. A 401 or 403 error means the token isn't valid. An error that says CAPE answered an HTML page means the URL points to a page that isn't the CAPE API. If CAPE doesn't check tokens, the test passes with any token.

## Connector actions [cape-sandbox-connector-actions]

The CAPE Sandbox connector exposes the following actions:

`submitFile`
:   Uploads a file to CAPE for analysis. Pass the file as `content` (padded standard base64, at most 40,000,000 characters, which is a 30 MB file) and `fileName` (at most 255 characters). CAPE uses the file name extension to choose the analysis package when you don't set `package`. In a workflow, `content` must come from an earlier step as base64, and {{kib}} stores it with the step input. Returns the new task IDs in `data.task_ids`. Each call creates new tasks, and an archive can produce more than one. Not available to agents.

    * Optional analysis settings: `machine` (a label from `listMachines`), `platform` (for example `windows` or `linux`), `package`, `timeout` (1 to 86,400 seconds), `priority` (1 for low to 3 for high), `options` (comma-separated `key=value` pairs), `tags` (machine tags, set with `platform`), `custom` (free text for the CAPE processing modules), `memory` (take a full memory dump), and `enforceTimeout` (run for the full timeout). CAPE uses its own defaults for the settings you don't set.
    * A CAPE server can have a lower upload limit than 30 MB. It then refuses the file with its own error.

`submitUrl`
:   Submits a URL for analysis. An analysis machine opens the URL, and CAPE records what happens. `url` is an `http` or `https` URL of at most 2,048 characters. Takes the same optional analysis settings as `submitFile`. Returns the new task ID in `data.task_ids`. Each call creates a new task. Not available to agents.

`getTaskStatus`
:   Gets the status of a task by `taskId`. Returns `data`, the status (for example `pending`, `running`, `completed`, `reported`, `failed_analysis`, or `failed_processing`), and `has_errors`. The results are ready when the status is `reported`.

`getReport`
:   Gets the analysis report of a task in status `reported` as JSON: `info`, `target`, `malscore`, `signatures`, `behavior`, `network`, `dropped`, `CAPE`, and `ttps`. `reportFormat` is `litereport` (a smaller report, default) or `json` (the full report).

    `maxBytes` sets the largest report that the action accepts, from 1 to 204,800 bytes (200 KB). The default is 51,200 bytes (50 KB), and the action refuses a larger report.

    The full `json` report of a real analysis is usually tens of MB. That's over both the `maxBytes` limit and the default {{kib}} response limit of 1 MB, so use `litereport`. For details, refer to [Behavior of the actions](#cape-sandbox-action-behavior).

`getFileByHash`
:   Finds earlier analysis tasks of a sample by `hashType` (`md5` or `sha256`) and `hash` (32 or 64 hexadecimal characters). Returns `total`, `truncated`, and `data`: at most 100 tasks with their ID, status, file name, machine, and dates, and the sample's hashes, size, and type. An unknown hash returns an empty list.

`listMachines`
:   Lists the analysis machines with their name, label, platform, tags, IP address, status, and whether they're locked. Use a `label` as the `machine` of `submitFile` or `submitUrl`.

`getStatus`
:   Gets the status of the CAPE server: `version`, `hostname`, `machines` (`total` and `available`), and `tasks` (`total`, `pending`, `running`, `completed`, and `reported`).

`getPcap`
:   Gets the network capture of a task in status `reported`. Returns `contentBase64` (the PCAP file as base64), `fileName`, `sizeBytes`, `contentType`, and `taskId`. The action refuses a capture larger than 10 MB. Not available to agents.

`getDroppedFiles`
:   Gets the files that the sample wrote during the analysis of a task in status `reported`, as one password-protected zip archive. Returns `contentBase64` (the archive as base64), `fileName`, `sizeBytes`, `contentType`, and `taskId`. `maxSizeMb` (1 to 10, default 10) is the largest archive the action accepts. The archive password is the download password of the CAPE server (`infected` by default). Not available to agents.

`deleteTask`
:   Deletes a task in status `reported` and everything CAPE stored for it: the report, the network capture, and the dropped files. You can't undo it. Takes one `taskId`. Returns `data`, the confirmation text of CAPE. Not available to agents.

### Behavior of the actions [cape-sandbox-action-behavior]

* **Analysis takes time.** `submitFile` and `submitUrl` return at once. Call `getTaskStatus` until the status is `reported` before you call `getReport`, `getPcap`, `getDroppedFiles`, or `deleteTask`. Stop waiting if the status starts with `failed_`, because `getReport`, `getPcap`, and `getDroppedFiles` then fail with `Task failed`. While an analysis is still running, they fail with `Task is still being analyzed`.
* **Errors.** When CAPE reports an error, the action fails with the CAPE message, for example `Task does not exist` or `Machine list API is disabled`. `deleteTask` fails with `Task(s) ID(s) N failed to remove` both for an unknown task and for a task that isn't in status `reported`. Other failed requests fail the action with the HTTP status of CAPE (for example 401 for a token that isn't valid, or 429 when CAPE limits the requests).
* **Response size.** {{kib}} refuses any connector response larger than the setting `xpack.actions.maxResponseContentLength` (1 MB by default). The action then fails with the error `maxContentLength size of 1048576 exceeded`. With the default setting, `getPcap` and `getDroppedFiles` return at most 1 MB, whatever `maxSizeMb` allows. The setting applies to every connector.
* **File size.** Through the Run a connector API, the {{kib}} setting `server.maxPayload` (1 MB by default) limits the request body. With the default setting, the largest file that `submitFile` can send that way is about 750 KB.
* **Tasks and downloads.** The connector doesn't stop or reschedule a running task, and it can't download memory dumps or screenshots.
