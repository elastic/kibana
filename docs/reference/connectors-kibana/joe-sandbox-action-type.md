---
navigation_title: "Joe Sandbox"
type: reference
description: "Use the Joe Sandbox connector to submit files and URLs for sandbox analysis, check analysis status and verdicts, search earlier analyses, and download analysis reports."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Joe Sandbox connector [joe-sandbox-action-type]

Use the Joe Sandbox connector to find out whether a file or URL is malicious. You can send it to Joe Sandbox, which analyzes it on an isolated machine, then follow the analysis until it's finished, read its verdict, and download its reports. The connector also searches earlier analyses by file hash or URL, lists the analyses that your account can see, and shows your remaining Joe Sandbox Cloud quota.

This connector works with Joe Sandbox Cloud and with on-premises Joe Sandbox appliances, through the Joe Sandbox Web API v2.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
`submitSample`, `submitUrl`, `downloadReport`, and `deleteAnalysis` aren't available to agents. This limit applies to agents only. Workflows can still run these actions, including a workflow that an agent starts, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

## Prerequisites [joe-sandbox-prerequisites]

Before you create a Joe Sandbox connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need a Joe Sandbox Cloud account with Web API access, or an on-premises Joe Sandbox appliance that {{kib}} can reach over HTTPS.
- On Joe Sandbox Cloud, the account owner needs to agree to the Joe Sandbox terms and conditions. `submitSample` and `submitUrl` accept them on the owner's behalf.

:::{warning}
Joe Sandbox Cloud Basic publishes every submitted file and URL with its analysis results. Anyone can see them and download the file. Before you run `submitSample` or `submitUrl` with a Cloud Basic account, make sure that you're allowed to share the file or URL publicly. Refer to the [Cloud Basic terms and conditions](https://www.joesandbox.com/tandc). For private analyses, use Joe Sandbox Cloud Pro or an on-premises appliance.
:::

## Create connectors in {{kib}} [define-joe-sandbox-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [joe-sandbox-api-credentials]

To get a Joe Sandbox API key:

1. Sign in to Joe Sandbox Cloud, or to the web interface of your on-premises appliance.
2. Open your user settings and copy the API key.

The connector has the rights of the Joe Sandbox user that the key belongs to.

### Connector configuration [joe-sandbox-connector-configuration]

Joe Sandbox connectors have the following configuration properties:

Joe Sandbox API URL
:   The Joe Sandbox Web API URL. Keep the default, `https://jbxcloud.joesecurity.org/api`, for Joe Sandbox Cloud Pro. For Cloud Basic, enter `https://www.joesandbox.com/api`. For an on-premises appliance, enter its Web API URL, which ends in `/joesandbox/index.php/api`, for example `https://sandbox.example.com/joesandbox/index.php/api`.

    The connector accepts only HTTPS URLs without credentials, query parameters, or a fragment. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host to it.

    On {{serverless-full}} and {{ech}}, {{kib}} reaches an on-premises appliance only at a public HTTPS address. If the appliance isn't reachable from the internet, every action and the connector test fail with a connection error.

API key
:   The Joe Sandbox API key.

### Connector networking configuration [joe-sandbox-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [joe-sandbox-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test sends your API key to Joe Sandbox and fails if Joe Sandbox rejects it. It also tells you when the server is in maintenance mode.

## Connector actions [joe-sandbox-connector-actions]

The Joe Sandbox connector exposes the following actions.

### Submissions [joe-sandbox-submission-actions]

`submitSample`
:   Uploads a file for analysis and returns `submission_id`. Each call creates a new submission and uses analysis quota.

    * `file`: The file content as base64, up to 10 MiB (10,485,760 bytes) once decoded. In a workflow, this input is stored with the workflow execution, like every step input.
    * `filename`: The name shown in the analysis, `sample` by default.
    * `documentPassword` and `archivePassword`: The password of an encrypted document or archive.
    * `commandLineArgument`: The command line to start the file with, on Windows analysis systems.
    * The optional analysis settings, which `submitUrl` also takes, are `systems` (for example `w10x64`), `internetAccess`, `internetSimulation`, `analysisTime` (1 to 3,600 seconds), `deleteAfterDays` (Joe Sandbox Cloud only), `tags`, `comments`, `reportCache`, `fastMode`, `secondaryResults`, `localizedInternetCountry`, `languageAndLocale`, `encryptWithPassword`, and `priority` (on-premises only). An omitted setting uses the server default. Joe Sandbox returns an error when you use a Cloud-only option on an appliance, or an on-premises option on Joe Sandbox Cloud.
    * `otherParams`: Further submission options as key and value pairs, also available on `submitUrl`. The keys are `hybrid-code-analysis`, `hybrid-decompilation`, `ssl-inspection`, `vba-instrumentation`, `js-instrumentation`, `java-jar-tracing`, `dotnet-tracing`, `email-notification`, `start-as-normal-user`, `system-date`, `archive-no-unpack`, `hypervisor-based-inspection`, `apk-instrumentation`, `amsi-unpacking`, `powershell-logging`, `disable-chained-runs`, `live-interaction`, `analyze-on-reverser`, and, on Joe Sandbox Cloud only, `url-reputation` and `proxy-mode-config`.

`submitUrl`
:   Submits a website URL (`url`, HTTP or HTTPS, up to 2,048 characters) for browser analysis and returns `submission_id`. Each call uses analysis quota. Use `browser` to set the browser that opens the URL. The action takes the same optional analysis settings as `submitSample`.

`getSubmissionInfo`
:   Returns the state of one submission (`submissionId`). The result has its `status` (`finished`, or a state in progress such as `submitted`, `accepted`, or `running`) and its `analyses`, each with `webid` (the analysis ID), `sha256`, and `filename`. One submission can produce several analyses.

### Analyses [joe-sandbox-analysis-actions]

`getAnalysisInfo`
:   Returns the status and verdict of one analysis by `webid`. The result has `status` (`finished` when the report is ready), `detection` (for example `clean`, `suspicious`, or `malicious`), `score`, file names, hashes, and the analysis runs. A `webid` isn't the submission ID. Get it from `getSubmissionInfo`, a search, or `listAnalyses`.

`downloadReport`
:   Downloads one report or artifact of a finished analysis by `webid` and `type`. Examples of types are `html`, `json`, `jsonfixed`, `irjsonfixed`, `lightjson`, `xml`, `iocjson`, `pdf`, `pcap`, `pcapunified`, `bins`, `unpackpe`, and `memdumps`. To get the report of a specific run, set `run` to its index (0 to 100). Agents can't use this action, because whole reports are too large for them.

    Returns `content`, `encoding`, `filename`, `contentType`, and `sizeBytes`. The encoding is `utf-8` for text, JSON, and XML types and `base64` for other types.

    You can't download the analyzed file itself (type `sample`). The download stops at 5 MB (5,000,000 bytes), or at the {{kib}} response limit when that's lower (1 MB by default, refer to **Sizes** in the usage notes), and fails with the error `maxContentLength size of <limit> exceeded`. If you submitted the analysis with `encryptWithPassword`, its reports stay encrypted.

`deleteAnalysis`
:   Deletes one analysis by `webid`, with its reports and the analyzed file, and returns the Joe Sandbox answer. You can't undo it. An unknown `webid`, or an analysis that the account isn't allowed to delete, fails with the Joe Sandbox error. Joe Sandbox Cloud Basic doesn't support deleting analyses and returns error code 8 (`Api endpoint does not exist`). Agents can't use this action.

`listAnalyses`
:   Returns one page of the analyses that the account can see in `analyses`, each with only `webid` and `analysis_type`. On Joe Sandbox Cloud Basic, these are the public analyses. When there's another page, the result has `paginationNext`. Pass that value back as `paginationNext` to read the next page. Joe Sandbox sets the page size. On Joe Sandbox Cloud, a page holds 500 analyses.

`searchByHash`
:   Searches earlier analyses for a file hash (`hash`: MD5, SHA-1, or SHA-256, in hex). Returns `total`, the full number of matches that Joe Sandbox found, and the matches in `analyses`, each with `webid`, `status`, `detection`, `score`, the file name, hashes, and runs. An empty list means that no analysis the account can see matched. `limit` (1 to 100) returns only the first matches in `analyses`. `total` stays the full count. Without `limit`, all matches are returned.

`searchByUrl`
:   Searches earlier analyses for a URL (`url`, up to 2,048 characters). It returns the same result and takes the same `limit` as `searchByHash`.

### Account [joe-sandbox-account-actions]

`getAccountQuota`
:   Returns the Joe Sandbox Cloud account information in `account`, including the submission quota and what remains of it. The action works on Joe Sandbox Cloud only. On an on-premises appliance, or on a plan without this information, it returns a permission error.

`isOnline`
:   Returns `online`. The value is `true` when the Joe Sandbox servers are running and `false` in maintenance mode.

## Usage notes [joe-sandbox-usage-notes]

* **Analysis is asynchronous.** Joe Sandbox sends no notification when an analysis is finished. After `submitSample` or `submitUrl`, pass the returned `submission_id` to `getSubmissionInfo` as `submissionId` to get the analysis IDs (`webid`). Then call `getAnalysisInfo` until `status` is `finished`. When the report is ready, call `downloadReport`. How long an analysis takes depends on the sample and the analysis settings.
* **Sizes.** By default, {{kib}} limits are lower than the connector limits of 10 MiB for each file and 5 MB for each report, and they apply first:

  * A file that you send with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API counts toward the request body size limit (`server.maxPayload`, 1 MB by default). Base64 encoding makes the file a third larger.
  * A report over the response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default) fails the request. In a workflow, set `max-step-size` on the `downloadReport` step (for example `5mb`) to raise this limit for that step only.

  On a self-managed deployment or {{ech}}, an administrator can also raise these settings in `kibana.yml`. They apply to every connector. You can't change them on {{serverless-full}}.
* **Archives.** Send an archive as it is, with `archivePassword` when it's protected. Joe Sandbox unpacks it.
* **Search results.** The Joe Sandbox search also matches file names and comments. Check that each match is the file or URL that you searched for. A common value, such as the hash of an empty file, can match many analyses. Set `limit` to keep the result small enough for an agent.
* **Errors.** When Joe Sandbox rejects a request, the action fails with the HTTP status code and the Joe Sandbox error code and message. For example, an API key that isn't valid returns HTTP 403 with code 4.
* **Plan limits.** Some submission options and report types aren't available on every plan. For example, Joe Sandbox Cloud Basic rejects the `comments` setting (error code 3) and the `lightjson` report type (error code 1).
