---
navigation_title: "VMRay"
type: reference
description: "Use the VMRay connector to submit files and URLs for sandbox analysis and read verdicts, IOCs, and MITRE ATT&CK techniques from VMRay."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# VMRay connector [vmray-action-type]

The VMRay connector connects {{kib}} to VMRay, a malware sandbox that detonates files and URLs and reports what they do. Use it to submit a suspicious file or URL for analysis, check whether VMRay already knows a file by its hash, and read the verdict, the indicators of compromise (IOCs), and the MITRE ATT&CK techniques of an analysis. The connector works with VMRay Cloud and with a self-hosted VMRay appliance.

You can use this connector in **Agent Builder** and **Workflows**. Actions marked _(Not exposed to agents)_ aren't available to agents. Use them in workflows, or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

## Prerequisites [vmray-prerequisites]

* On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
* A VMRay Cloud account or a self-hosted (on-premises) VMRay appliance.
* A VMRay user for the connector. To read analyses and submit samples, this user's role needs the **View shared submission, analysis and sample** and **Submit sample, manage own jobs, reanalyse old analyses and regenerate analysis reports** permissions.
* Network access from {{kib}} to your VMRay instance over HTTPS. With {{ech}} and {{serverless-full}}, a self-hosted appliance must be reachable from the internet.

## Create connectors in {{kib}} [define-vmray-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [vmray-api-credentials]

The connector authenticates with a VMRay API key. The key has the permissions of the VMRay user who creates it.

1. Sign in to the VMRay web interface with the VMRay user that the connector acts as.
2. Select **Analysis Settings** → **API Keys**, then create an API key. Give it a name that says what it's for, for example `Kibana`.
3. Copy the key. You need it for the **API key** field of the connector.

### Connector configuration [vmray-connector-configuration]

VMRay connectors have the following configuration properties:

VMRay URL
:   The address of your VMRay instance, starting with `https://`. {{kib}} refuses an address with a user name, a password, a path, a query, or a fragment. For VMRay Cloud, use the host of your account, for example `https://cloud.vmray.com`. For a self-hosted appliance, use its address.

API key
:   The word `api_key`, a space, and your VMRay API key, for example `api_key 1a2b3c4d5e`. VMRay refuses a key without the `api_key` prefix with HTTP 401.

CA certificate (PEM)
:   Optional. For a self-hosted appliance with a private or self-signed certificate, upload the PEM certificate of the authority that issued it, as a `.pem` or `.crt` file.

Verification mode
:   Optional. `full` checks the certificate and the host name, `certificate` checks only the certificate, and `none` turns off verification (not recommended). When you leave it empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [vmray-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your VMRay instance.

### Test connectors [vmray-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads one analysis to check the URL, the certificate settings, and the API key.

## Connector actions [vmray-connector-actions]

The VMRay connector provides the following actions. Each action returns VMRay's response unchanged.

### Submit and follow an analysis [vmray-submit]

`submitSample` _(Not exposed to agents)_
:   Submit a file (`fileContent` in base64, with `fileName`) or a `url` for sandbox analysis. Give one of the two, not both. Returns the new submission and sample IDs. Each call sends the file or URL to VMRay, uses analysis quota, and creates a new submission that the connector can't delete. For these reasons, agents can't run this action.

    VMRay [states](https://www.vmray.com/privacy-first-malware-sandbox/) that it doesn't share submitted files, URLs, and reports with third parties or other customers.

    Optionally add a `comment`, comma-separated `tags`, and an `archivePassword` for a password-protected archive.

    In a workflow, {{kib}} stores the step's input with the execution, including the whole file (`fileContent`) and the archive password. Anyone who can view the execution can read them.

    If VMRay refuses the sample, the action fails with VMRay's error text.

`getSubmission`
:   Get a submission by its `submissionId`: whether it's finished (`submission_finished`), its status, its verdict (`submission_verdict`, set once it's finished), its score, its sample ID, and its tags.

`addTag` _(Not exposed to agents)_
:   Add one `tag` to a submission (`submissionId`), for example to mark it as triaged. To see the tags, use `getSubmission`.

`removeTag` _(Not exposed to agents)_
:   Remove one `tag` from a submission (`submissionId`), for example to undo `addTag`.

### Read analysis results [vmray-results]

`getSampleByHash`
:   Look up the samples VMRay already knows by MD5, SHA1, or SHA256 `hash`. Returns their records, with the sample ID and the verdict. An empty `data` list means VMRay has never seen the hash.

`getSampleIOCs`
:   Get the indicators of compromise extracted from the analyses of a sample (`sampleId`), grouped by type (domains, IP addresses, URLs, files, file names, emails, email addresses, mutexes, processes, and registry keys), each with its verdict. To return only the IOCs with one verdict, set `verdict` to `malicious`, `suspicious`, or `clean`.

`getSampleMitreAttack`
:   Get the MITRE ATT&CK techniques observed while analyzing a sample (`sampleId`): the technique ID and name, its tactics, the matrix version, the analyses that showed it, and the matching threat indicators.

`listAnalyses`
:   List the analyses VMRay ran on a sample (`sampleId`) across all its submissions, each with the analysis ID, the verdict, the VM name, and the submission ID. Returns a single page, and the connector can't fetch later ones. Set `limit`, from 1 to 100, to cap the number of analyses. Without it, VMRay's default page size applies.

## Usage notes [vmray-usage-notes]

* `submitSample` doesn't wait for the analysis to finish. Call `getSubmission` until `submission_finished` is `true`, then read `submission_verdict`. For the IOCs and ATT&CK techniques, pass the sample ID to `getSampleIOCs` and `getSampleMitreAttack`. Their results are empty while the analysis runs.
* Before you submit a file, look it up with `getSampleByHash` to reuse an earlier analysis. The connector has no reanalyze option. The analysis caching setting of your API key, on the VMRay **Analysis Settings** page, decides whether VMRay reuses earlier results.
* `fileContent` takes a file of at most 32 MiB once decoded (44,739,244 base64 characters). This limit comes from {{kib}}. Through the Run a connector API, the [`server.maxPayload`](/reference/configuration-reference/general-settings.md#server-maxpayload) setting also limits the size of the whole request. With its default of 1 MiB, the largest file is a little under 768 KB.
* When VMRay refuses a request, the error names the action, the HTTP status, and VMRay's error text.
