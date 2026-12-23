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

You can use this connector in **Agent Builder** and **Workflows**. Actions marked _(Workflows only)_ aren't available to agents. Use them in workflows, or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

## Prerequisites [vmray-prerequisites]

* An Enterprise license in {{kib}}.
* A VMRay Cloud account or a self-hosted (on-premises) VMRay appliance, and a VMRay user whose API key the connector uses. The actions can do what this user can do.
* {{kib}} must reach the VMRay instance over HTTPS. With {{ech}} and {{serverless-full}}, a self-hosted appliance must be reachable from the internet over HTTPS. Otherwise the connector test and every action fail to connect.

## Create connectors in {{kib}} [define-vmray-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [vmray-api-credentials]

The connector authenticates with a VMRay API key. The key has the permissions of the VMRay user who creates it.

1. Sign in to the VMRay web interface with the VMRay user that the connector acts as.
2. Select **Analysis Settings** → **API Keys**, then create an API key. Give it a name that says what it's for, for example `Kibana`.
3. Copy the key. In the connector, you enter it after the word `api_key` and a space.

### Connector configuration [vmray-connector-configuration]

VMRay connectors have the following configuration properties:

VMRay URL
:   The address of your VMRay instance, including `https://`. For VMRay Cloud, use the host of your account, for example `https://cloud.vmray.com`. For a self-hosted appliance, use its address. The connector accepts only `https`. Don't include a path.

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

The VMRay connector provides the following actions. Each action sends one request to VMRay and returns VMRay's answer as it is.

### Submit and follow an analysis [vmray-submit]

`submitSample` _(Workflows only)_
:   Submit a file (`fileContent` in base64, with `fileName`) or a `url` for sandbox analysis. Give one of the two, not both. Returns the new submission and sample IDs. Each call creates a new submission and uses analysis quota. Agents can't run this action, because a submission uses quota, can't be deleted, and sends the file or URL to VMRay.

    Optionally add a `comment`, comma-separated `tags`, and an `archivePassword` for a password-protected archive. {{kib}} stores the archive password in the workflow step. Anyone who can view the step can read the password. If VMRay refuses the sample (it answers with errors and creates no submission), the action fails with VMRay's error text.

`getSubmission`
:   Get a submission by its ID: whether it's finished (`submission_finished`), its status, its verdict (`submission_verdict`, set once it's finished), its score, its sample ID, and its tags.

`addTag`
:   Add one tag to a submission, for example to mark it as triaged. To see the tags, use `getSubmission`. The connector has no action to remove a tag.

### Read analysis results [vmray-results]

`getSampleByHash`
:   Look up the samples VMRay already knows by MD5, SHA1, or SHA256 hash. Returns their records, with the sample ID and the verdict. An empty `data` list means VMRay has never seen the hash.

`getSampleIOCs`
:   Get the indicators of compromise extracted from the analyses of a sample, grouped by type (domains, IP addresses, URLs, files, file names, emails, email addresses, mutexes, processes, and registry keys), each with its verdict. To return only the IOCs with one verdict, set `verdict` to `malicious`, `suspicious`, or `clean`.

`getSampleMitreAttack`
:   Get the MITRE ATT&CK techniques observed while analyzing a sample: the technique ID and name, its tactics, the matrix version, the analyses that showed it, and the matching threat indicators.

`listAnalyses`
:   List the analyses VMRay ran on a sample across all its submissions, each with the analysis ID, the verdict, the VM name, and the submission ID. Returns one page. Set `limit`, from 1 to 100, to cap the number of analyses. Without it, VMRay's default page size applies.

## Usage notes [vmray-usage-notes]

* Analysis is asynchronous. After `submitSample`, call `getSubmission` until `submission_finished` is `true`. Then read the verdict, the IOCs, and the ATT&CK techniques with the sample ID. IOCs and techniques are empty while the analysis runs.
* Before you submit a file, look it up with `getSampleByHash` to reuse an earlier analysis. The connector has no reanalyze option. The analysis caching on the VMRay **Analysis Settings** page decides whether VMRay reuses earlier results.
* VMRay publishes no upload size limit. `fileContent` takes a file of at most 32 MiB once decoded (44,739,244 base64 characters), because {{kib}} requires a maximum on every text input. The limit is {{kib}}'s, not VMRay's. VMRay refuses a file it can't take, and the action fails with VMRay's answer.
* When VMRay refuses a request, the error names the action, the HTTP status, and VMRay's error text.
