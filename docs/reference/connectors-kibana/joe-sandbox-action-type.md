---
navigation_title: "Joe Sandbox"
type: reference
description: "Use the Joe Sandbox connector to submit files and URLs for sandbox analysis, check analysis status and verdicts, search earlier analyses, and download analysis reports."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Joe Sandbox connector [joe-sandbox-action-type]

Use the Joe Sandbox connector to send files and URLs to Joe Sandbox for analysis in an isolated analysis machine, follow each analysis until it's finished, read its verdict, and download its reports. It also searches earlier analyses by file hash or URL, lists the analyses of your account, and shows the remaining Joe Sandbox Cloud quota.

This connector works with Joe Sandbox Cloud and with on-premises Joe Sandbox appliances, through the Joe Sandbox Web API v2.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
`submitSample` and `submitUrl` start a new analysis that uses quota, and `downloadReport` returns whole reports that are too large for an agent, so these three actions aren't available to agents. This limit applies to agents only: workflows can still call these actions, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

## Prerequisites [joe-sandbox-prerequisites]

Before you create a Joe Sandbox connector:

- You need an Elastic Enterprise subscription or an Elastic Cloud Serverless project.
- You need a Joe Sandbox Cloud account with Web API access, or an on-premises Joe Sandbox appliance that {{kib}} can reach over HTTPS.
- On Joe Sandbox Cloud, `submitSample` and `submitUrl` accept the Joe Sandbox terms and conditions on behalf of the account owner.

## Create connectors in {{kib}} [define-joe-sandbox-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [joe-sandbox-api-credentials]

To get a Joe Sandbox API key:

1. Sign in to Joe Sandbox Cloud, or to the web interface of your on-premises appliance.
2. Open your user settings and copy the API key.

The connector has the rights of the Joe Sandbox user the key belongs to. Joe Sandbox doesn't publish separate permissions per call.

### Connector configuration [joe-sandbox-connector-configuration]

Joe Sandbox connectors have the following configuration properties:

Joe Sandbox API URL
:   The Joe Sandbox Web API URL. Keep the default, `https://jbxcloud.joesecurity.org/api`, for Joe Sandbox Cloud. For an on-premises appliance, enter its Web API URL, which ends in `/joesandbox/index.php/api`, for example `https://sandbox.example.com/joesandbox/index.php/api`. The connector accepts only HTTPS URLs, without credentials, query parameters, or a fragment. The host must be in the {{kib}} allowed hosts list.

    On {{serverless-full}} and {{ech}}, {{kib}} reaches an on-premises appliance only at a public HTTPS address. If the appliance isn't reachable from the internet, every action and the connector test fail with a connection error.

API key
:   The Joe Sandbox API key.

### Connector networking configuration [joe-sandbox-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [joe-sandbox-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test calls the Joe Sandbox server status check with the API key. It reports that the connection works, and whether the server is in maintenance mode. It fails when the status check fails, for example when the key is rejected.

## Connector actions [joe-sandbox-connector-actions]

The Joe Sandbox connector exposes the following actions.

### Submissions [joe-sandbox-submission-actions]

`submitSample`
:   Uploads a file for analysis and returns `submission_id`. Each call creates a new submission and uses analysis quota.

    * `file`: the file content as base64, up to 10 MiB (10,485,760 bytes) once decoded.
    * `filename`: the name shown in the analysis, `sample` by default.
    * `documentPassword` and `archivePassword`: the password of an encrypted document or archive.
    * `commandLineArgument`: the command line to start the file with, on Windows analysis systems.
    * Optional analysis settings, shared with `submitUrl`: `systems` (for example `w10x64`), `internetAccess`, `internetSimulation`, `analysisTime` (1 to 3,600 seconds), `deleteAfterDays`, `tags`, `comments`, `reportCache`, `fastMode`, `secondaryResults`, `localizedInternetCountry`, `languageAndLocale`, `encryptWithPassword`, and `priority`. An omitted setting uses the server default.
    * `otherParams`: further submission options as key and value pairs, with these keys: `hybrid-code-analysis`, `hybrid-decompilation`, `ssl-inspection`, `vba-instrumentation`, `js-instrumentation`, `java-jar-tracing`, `dotnet-tracing`, `email-notification`, `start-as-normal-user`, `system-date`, `archive-no-unpack`, `hypervisor-based-inspection`, `apk-instrumentation`, `amsi-unpacking`, `powershell-logging`, `disable-chained-runs`, `live-interaction`, `url-reputation`, `proxy-mode-config`, and `analyze-on-reverser`.

`submitUrl`
:   Submits a web site URL (`url`, HTTP or HTTPS, up to 2,048 characters) for browser analysis. Returns `submission_id`. `browser` picks the browser that opens the URL. It takes the same optional analysis settings as `submitSample` and also uses analysis quota.

`getSubmissionInfo`
:   Returns the state of one submission (`submissionId`): its `status` (`finished`, or a state in progress such as `submitted`, `accepted`, or `running`) and its `analyses`, each with `webid` (the analysis ID), `sha256`, and `filename`. One submission can produce several analyses.

### Analyses [joe-sandbox-analysis-actions]

`getAnalysisInfo`
:   Returns the status and verdict of one analysis by `webid`: `status` (`finished` when the report is ready), `detection` (for example `clean`, `suspicious`, or `malicious`), `score`, file names, hashes, and the analysis runs. A `webid` isn't the submission ID: get it from `getSubmissionInfo`, a search, or `listAnalyses`.

`downloadReport`
:   Downloads one report or artifact of a finished analysis by `webid` and `type`. Examples of types are `html`, `json`, `jsonfixed`, `irjsonfixed`, `lightjson`, `xml`, `iocjson`, `pdf`, `pcap`, `pcapunified`, `bins`, `unpackpe`, and `memdumps`. `run` picks the run index (0 to 100).

    Returns `content`, `encoding`, `filename`, `contentType`, and `sizeBytes`. The encoding is `utf-8` for text, JSON, and XML types and `base64` for other types.

    The type `sample`, the analyzed file itself, is refused before the request is sent. Reports over 5 MB (5,000,000 bytes) fail with an error that names the size. Reports of an analysis submitted with `encryptWithPassword` are returned encrypted, as Joe Sandbox sends them.

`listAnalyses`
:   Returns one page of the analyses that the account can see in `analyses`, each with only `webid` and `analysis_type`. On Joe Sandbox Cloud Basic, these are the public analyses. When there's another page, the result has `paginationNext`: pass it back as `paginationNext` to read that page. The server sets the page size: measured on Joe Sandbox Cloud, a page holds 500 analyses at about 50 bytes per item.

`searchByHash`
:   Searches earlier analyses for a file hash (`hash`: MD5, SHA-1, or SHA-256, in hex). Returns `total`, the full number of matches that Joe Sandbox found, and the matches in `analyses`, each with `webid`, `status`, `detection`, `score`, the file name, hashes, and runs. An empty list means that no analysis the account can see matched. `limit` (1 to 100) returns only the first matches in `analyses`. `total` stays the full count. Without `limit`, all matches are returned.

`searchByUrl`
:   Searches earlier analyses for a URL (`url`, up to 2,048 characters). It returns the same result and takes the same `limit` as `searchByHash`.

### Account [joe-sandbox-account-actions]

`getAccountQuota`
:   Returns the Joe Sandbox Cloud account information in `account`, including the submission quota and what remains of it. It works on Joe Sandbox Cloud. An on-premises appliance, or a plan without it, returns a permission error.

`isOnline`
:   Returns `online`: `true` when the Joe Sandbox servers are running, `false` in maintenance mode.

## Usage notes [joe-sandbox-usage-notes]

* **Analysis is asynchronous.** Joe Sandbox sends no notification when an analysis is finished. After `submitSample` or `submitUrl`, call `getSubmissionInfo` with the `submission_id` to get the analysis IDs (`webid`), call `getAnalysisInfo` until `status` is `finished`, then call `downloadReport`. The time an analysis takes depends on the sample and the analysis settings.
* **Sizes.** The 10 MiB file limit of `submitSample` and the 5 MB report limit of `downloadReport` are the connector's own: Joe Sandbox documents none. {{kib}} limits apply first. A file sent through the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API is bound by the {{kib}} request body size limit (`server.maxPayload`, 1 MB by default), and base64 makes a file a third larger. A report over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default) fails the request. To work with larger files and reports, an administrator of a self-managed deployment or {{ech}} raises these two settings in `kibana.yml`. On {{serverless-full}}, you can't change them.
* **Deployment-specific options.** `deleteAfterDays`, `getAccountQuota`, and the `url-reputation` and `proxy-mode-config` keys of `otherParams` work only on Joe Sandbox Cloud. `priority` works only on an on-premises appliance. On the other deployment type, Joe Sandbox returns an error.
* **Archives.** Send an archive as it is, with `archivePassword` when it's protected. Joe Sandbox unpacks it.
* **Search results.** The Joe Sandbox search also matches file names and comments, so check each match. Measured on Joe Sandbox Cloud, a match is about 800 bytes, and its largest fields are the file name and the runs. The MD5 of an empty file matched 92 analyses (about 73 KB), so set `limit` when an agent searches for a common value.
* **Errors.** A failed request fails the action with the HTTP status code and the Joe Sandbox error code and message, for example a 403 error with code 4 for an API key that isn't valid.
* **Plan limits.** Some submission options and report types aren't available on every plan. For example, Joe Sandbox Cloud Basic rejects the `comments` setting (error code 3) and the `lightjson` report type (error code 1). The error shows the message from Joe Sandbox.
