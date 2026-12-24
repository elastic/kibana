---
navigation_title: "CAPE Sandbox"
type: reference
description: "Use the CAPE Sandbox connector to detonate files and URLs in a CAPE malware sandbox, get the analysis report, network capture, and dropped files, look up earlier analyses by hash, and delete tasks."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# CAPE Sandbox connector [cape-sandbox-action-type]

Use the CAPE Sandbox connector to analyze files and URLs in [CAPE](https://capev2.readthedocs.io/en/latest/), an open source malware sandbox. The connector works with a self-hosted (on-premises) CAPE server and with the hosted instance at `https://capesandbox.com`, through the [CAPE REST API](https://capev2.readthedocs.io/en/latest/usage/api.html) (`/apiv2/`). It submits a file or a URL for detonation in an analysis virtual machine, follows the task, and reads the results: the JSON report, the network capture (PCAP), and the files the sample dropped. It can also find earlier analyses of a sample by hash, list the analysis machines, read the instance status, and delete a task.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data, except the file downloads. The actions that start an analysis or delete data in CAPE (`submitFile`, `submitUrl`, and `deleteTask`) and the actions that return a whole file (`getPcap` and `getDroppedFiles`) aren't available to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector.
::::

## Prerequisites [cape-sandbox-prerequisites]

* An Enterprise license in {{kib}}.
* A CAPE user with an API token. The CAPE administrator sets the API options in the `api.conf` file of the CAPE server:
    * `listMachines`, `getStatus`, and `deleteTask` are turned off in a default CAPE installation. They need `enabled = yes` in the `[machinelist]`, `[cuckoostatus]`, and `[taskdelete]` sections. A staff user can delete tasks without `[taskdelete]`.
    * CAPE checks the token only when `token_auth_enabled = yes` is set in the `[api]` section. Otherwise CAPE accepts any token.
    * With token authentication and rate limiting on, CAPE limits each user to a number of requests per minute (5 by default). Staff users aren't limited.
* For `getReport`, `getPcap`, and `getDroppedFiles`, the CAPE user needs permission to download reports, or the CAPE server must allow report downloads for all users.
* `getReport` returns the lite report by default. It needs `enabled = yes` in the `[litereport]` section of the `reporting.conf` file of the CAPE server, set before the analysis runs.

## Create connectors in {{kib}} [define-cape-sandbox-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cape-sandbox-api-credentials]

1. Sign in to the CAPE web interface.
2. Open the API key page and create a key, or ask your CAPE administrator for a token.
3. In the connector's **API token** field, enter the word `Token`, a space, and the key. For example, `Token 1a2b3c4d`.

### Connector configuration [cape-sandbox-connector-configuration]

CAPE Sandbox connectors have the following configuration properties:

CAPE URL
:   The address of the CAPE web server, with its scheme and port, without `/apiv2`. For example, `https://capesandbox.com`, or `http://cape.example.internal:8000` for a self-hosted server. A default CAPE installation serves the web interface and the API over `http` on port 8000. The connector accepts `http` and `https` addresses.

API token
:   The whole value of the `Authorization` header: `Token` followed by a space and the CAPE API key. The connector sends it as you enter it.

### Connector networking configuration [cape-sandbox-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the CAPE URL must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [cape-sandbox-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test searches CAPE tasks for an MD5 hash that no sample has, which confirms the address and the API. A 401 or 403 error means the token isn't valid. An error that says CAPE answered an HTML page means the address points to a page that isn't the CAPE API. When CAPE doesn't check tokens, the test passes with any token.

## Connector actions [cape-sandbox-connector-actions]

The CAPE Sandbox connector exposes the following actions:

`submitFile`
:   Uploads a file to CAPE for analysis. Pass the file as `content` (padded standard base64, at most 40,000,000 characters, which is a 30 MB file) and `fileName` (at most 255 characters). CAPE uses the file name extension to choose the analysis package when you don't set `package`. Returns the new task ID in `data.task_ids`. Each call creates a new task. Not available to agents.

    * Optional analysis settings: `machine` (a label from `listMachines`), `platform` (for example `windows` or `linux`), `package`, `timeout` (1 to 86,400 seconds), `priority` (1 to 3), `options` (comma-separated `key=value` pairs), `tags` (machine tags, set with `platform`), `custom`, `memory` (take a full memory dump), and `enforceTimeout` (run for the full timeout). CAPE uses its own defaults for the settings you don't set.
    * A CAPE server can have a lower upload limit than 30 MB. It then refuses the file with its own error.

`submitUrl`
:   Submits a URL for analysis: an analysis machine opens the URL and CAPE records what happens. `url` is an `http` or `https` URL of at most 2,048 characters. Takes the same optional analysis settings as `submitFile`. Returns the new task ID in `data.task_ids`. Each call creates a new task. Not available to agents.

`getTaskStatus`
:   Gets the status of a task by `taskId`. Returns `data`, the status (for example `pending`, `running`, `completed`, `reported`, `failed_analysis`, or `failed_processing`), and `has_errors`. The results are ready when the status is `reported`.

`getReport`
:   Gets the analysis report of a task in status `reported` as JSON: `info`, `target`, `malscore`, `signatures`, `behavior`, `network`, `dropped`, `CAPE`, and `ttps`. `reportFormat` is `litereport` (a smaller report, default) or `json` (the full report). The full `json` report of a real analysis is usually tens of MB, larger than the {{kib}} response limit (see **Response size** below), so the action fails with it in most cases. `maxBytes` (1 to 10,485,760, default 51,200) is the largest report in bytes that the action accepts: 50 KB by default, at most 10 MB. The action refuses a larger report. With the default {{kib}} response limit, the action returns at most 1 MB.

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

* **Analysis takes time.** `submitFile` and `submitUrl` return at once. Call `getTaskStatus` until the status is `reported` before you call `getReport`, `getPcap`, `getDroppedFiles`, or `deleteTask`. Before that, these actions fail with `Task is still being analyzed`, and `deleteTask` fails with `Task(s) ID(s) N failed to remove`.
* **Errors.** When CAPE reports an error, the action fails with the CAPE message, for example `Task does not exist` or `Machine list API is disabled`. `deleteTask` fails with `Task(s) ID(s) N failed to remove` both for an unknown task and for a task that isn't in status `reported`. Other failed requests fail the action with the HTTP status of CAPE (for example 401 for a token that isn't valid, or 429 when CAPE limits the requests).
* **Response size.** {{kib}} refuses any connector response larger than the setting `xpack.actions.maxResponseContentLength` (1 MB by default). The action then fails with a message that names this limit. With the default setting, `getReport`, `getPcap`, and `getDroppedFiles` return at most 1 MB, whatever `maxBytes` or `maxSizeMb` allow. The setting applies to every connector.
* **File size.** Through the Run a connector API, the {{kib}} setting `server.maxPayload` (1 MB by default) limits the request body. With the default setting, the largest file that `submitFile` can send that way is about 750 KB.

## Usage notes [cape-sandbox-usage-notes]

* The connector doesn't stop or reschedule a running task, and it doesn't read the other CAPE downloads, such as memory dumps or screenshots.
