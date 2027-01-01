---
navigation_title: "Anomali ThreatStream"
type: reference
description: "Check indicator reputation in Anomali ThreatStream, search, import, and update observables, create and update investigations, and detonate files and URLs in its sandbox."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Anomali ThreatStream connector [anomali-threatstream-action-type]

Use the Anomali ThreatStream connector to bring threat intelligence from ThreatStream into your investigations and to act on it there. It works with ThreatStream cloud and on-premises appliances. You can:

* Check what ThreatStream knows about an IP address, domain, URL, file hash, or email address.
* Search observables and threat-model entities, such as actors and campaigns.
* Import and update observables.
* List, read, create, and update investigations, and link entities to each other.
* Detonate files and URLs in the ThreatStream sandbox, and read the reports.

To bring ThreatStream intelligence into {{es}}, use the [Anomali integration](https://www.elastic.co/docs/reference/integrations/ti_anomali) instead.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data: `getIndicatorReputation`, `searchIntelligence`, `getObservable`, `getImportSession`, `getIncident`, `listIncidents`, `listThreatModels`, `listAssociations`, and `getDetonationReport`. To change data in ThreatStream or submit files and URLs to the sandbox, run the other actions in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, set **Actions** to **Custom** in the [connector configuration](#anomali-threatstream-connector-configuration) and select only the read actions.
::::

## Prerequisites [anomali-threatstream-prerequisites]

To use the Anomali ThreatStream connector, you need:

* On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
* A ThreatStream account with API access, on ThreatStream cloud or an on-premises appliance. The actions see and change only what this account can.
* For the investigation actions, the **Manage CTI Investigations** permission or the CTI Investigator role.
* For `importObservables` with `requireApproval` set to `false`, the **Approve Intelligence** permission.
* For `detonateFile` and `detonateUrl`, a ThreatStream sandbox. Joe Sandbox, Polyswarm, and VMRay each need an active integration in your ThreatStream organization. The Anomali Sandbox offers 2 free detonations per day by default.
* Network access from {{kib}} to the ThreatStream API over HTTPS. Refer to [Connector networking configuration](#anomali-threatstream-connector-networking-configuration).

## Create connectors in {{kib}} [define-anomali-threatstream-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [anomali-threatstream-api-credentials]

1. Sign in to ThreatStream as the account the connector acts as, and copy the username and API key from the **My Account** tab in the settings. If you don't have them, ask your ThreatStream organization administrator.
2. Enter both in the **Username and API key** field of the connector. For the format, refer to [Connector configuration](#anomali-threatstream-connector-configuration).

For details, refer to the [ThreatStream API introduction](https://docs.anomali.com/Content/ThreatStream%20API/introduction_api.htm) in the Anomali documentation.

### Connector configuration [anomali-threatstream-connector-configuration]

Anomali ThreatStream connectors have the following configuration properties:

ThreatStream API URL
:   The HTTPS address of the ThreatStream API. Enter one of these:

    * US cloud: `https://api.threatstream.com` (the default)
    * EU cloud: `https://api-eu.threatstream.com`
    * On-premises: The address of your appliance

    The connector uses the scheme, host, and port of the address and ignores any path.

Username and API key
:   The credentials from [Get API credentials](#anomali-threatstream-api-credentials), in the format `apikey <username>:<API key>`, for example `apikey analyst@example.com:1a2b3c4d5e`. The username is the email address of the account.

CA certificate (PEM)
:   Optional. The PEM-encoded certificate of the authority that issued the certificate of an on-premises appliance. Upload it as a `.pem` or `.crt` file when the appliance uses a certificate a public authority didn't issue.

Verification mode
:   Optional. How the connector verifies the server's TLS certificate. `full` checks the certificate and the hostname, `certificate` checks only the certificate, and `none` turns off verification (not recommended). If you leave it empty, the {{kib}} TLS settings apply, which check the certificate and the hostname by default.

Actions
:   The actions that the connector allows. **All** (the default) allows every action. To allow only some actions, select **Custom**, then select each action to allow.

### Connector networking configuration [anomali-threatstream-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your ThreatStream API URL. {{serverless-full}} projects don't use `xpack.actions.*` settings.

On {{serverless-full}} and {{ech}}, an on-premises appliance needs a public HTTPS address that accepts connections from Elastic Cloud.

### Test connectors [anomali-threatstream-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test confirms the URL, the certificate settings, the username, and the API key by reading one observable.

## Connector actions [anomali-threatstream-connector-actions]

The Anomali ThreatStream connector exposes the following actions:

### Intelligence actions [anomali-threatstream-intelligence]

`getIndicatorReputation`
:   Look up one exact IP address, domain, URL, file hash, or email address. Returns the active records for the value, each with its confidence (0 to 100), `meta.severity`, threat type, indicator type (`itype`), tags, and source. An empty `objects` list means ThreatStream has no active record of the value. The action returns up to 20 records, the ThreatStream default, and `meta.total_count` is the number that match. To page through more, use `searchIntelligence`.

    Set `type` (`domain`, `email`, `ip`, `md5`, `string`, or `url`) to search one observable type. To include inactive and false-positive records, set `includeInactive` to `true`. ThreatStream scores domain, IP, and URL observables itself. Other types carry the confidence their source gave.

`searchIntelligence`
:   Search observables by `value`, `type`, `itype`, `minConfidence`, `status`, `tlp`, `threatType`, or `feedId`. `type` takes the same values as in `getIndicatorReputation`, and `status` is `active`, `inactive`, or `falsepos`. Filters on different fields combine with AND, and a comma-separated `tlp` matches any of its values.

    `value` matches exactly by default. Set `valueMatch` to `contains` or `startswith` for a partial match. `valueMatch` needs `value`, and `contains` needs at least 3 characters.

    To filter by source, use `feedId`, because the source name isn't a filter. A `feedId` of `0` means created by users of your organization.

    Set `query` to an advanced ThreatStream query of up to 4,000 characters instead of the filters. The action refuses `query` together with any filter. `orderBy`, `limit`, and `offset` still apply. `orderBy` sets the sort field, for example `-modified_ts`.

`getObservable`
:   Get one observable by its numeric id. Returns `meta` and `objects`, like `searchIntelligence`. The `objects` list is empty when ThreatStream returned no observable with this id. `meta` describes the page ThreatStream returned, not the match.

`importObservables`
:   Import up to 1,000 observables, each with a `value`, a `type` (`domain`, `email`, `ip`, `md5`, or `url`), and an optional `itype`. A `value` can't contain line breaks. `requireApproval` sets how they're imported. Not available to agents.

    * `true` (the default): The action creates an import session that a person approves in ThreatStream. Requires `threatType`. Returns `import_session_id`, `job_id`, and `success`. The `type` and `itype` of each observable have no effect in this mode, because ThreatStream works out the type of each value itself.
    * `false`: The observables become active at once. Requires an `itype` for every observable, and the request is limited to 10 MB. Returns `status`, the HTTP status ThreatStream answered with (`202` means accepted, not that every observable was imported), and `response`, the body ThreatStream returned.

    `classification` (`public` or `private`) defaults to `private`. Use `public` only for observables that you can share outside your organization, because other ThreatStream users might see them.

    `confidence`, `threatType`, `tlp`, and `tags` apply to all the observables of the request.

    Each tag is an object with a `name` and an optional `tlp`, for example `{ "name": "case-1234", "tlp": "red" }`, and a request takes up to 100 tags. A tag with the `tlp` `red` is visible only to your organization. Without a `tlp`, ThreatStream makes the tag visible to all its users who can access the observable.

    Observables expire after 90 days unless `expirationTs` sets another time, as an ISO 8601 time with a time zone, for example `2027-03-31T00:00:00Z`. md5 and email observables imported without `confidence` become false positives.

    An accepted import can still reject observables. With `requireApproval` set to `true`, read `numRejected` with `getImportSession`. With `false`, ThreatStream creates no import session and ignores domains that don't resolve. To confirm what was imported, search for the values with `searchIntelligence`.

`getImportSession`
:   Get one import session by `id`, the `import_session_id` that `importObservables` returned: its status, for example `processing`, `errors`, or `done`, and `numIndicators` and `numRejected` when it's done.

`updateObservable`
:   Change the `status` (`active`, `inactive`, or `falsepos`), `confidence`, `expirationTs`, `tlp`, or `tags` of one observable by id. Give at least one of them, and read the result with `getObservable`. `tlp` is `red`, `amber`, `amber+strict`, `green`, or `clear`. `expirationTs` and `tags` take the same format as in `importObservables`. Not available to agents.

### Investigation actions [anomali-threatstream-investigations]

The incident actions work on ThreatStream investigations, which carry a status, a priority, an assignee, and linked entities. They don't create or change ThreatStream incidents. Those are threat-model entities, and you can search them with `listThreatModels`.

`createIncident`
:   Create an investigation. Requires `name`. Optional: `description` (HTML is allowed), `severity` (the investigation priority: `very low`, `low`, `medium`, `high`, or `very high`), `status`, `tlp`, `tags`, `assigneeId` with `assigneeType`, and `associations`. Returns the new investigation with its id. Not available to agents.

    `description` takes up to 10,000 characters. `status` is free text, for example `unassigned`, `pending`, `in-progress`, or `completed`. `tags` is a list of up to 50 strings (not the tag objects of the observable actions).

    Give `assigneeId` and `assigneeType` (`user` or `tsworkgroup`) together.

    `associations` links entities at creation. Each has a `type` and an `id`. The types are `actor`, `campaign`, `incident`, `intelligence` (an observable), `signature`, `tipreport`, `ttp`, and `vulnerability`. A request takes up to 100 associations. Set `addRelatedIndicators` to `true` on an association to also link the observables related to that entity.

`updateIncident`
:   Change the `status`, `severity` (priority), or assignee of the investigation `id`, or link more entities with `associations`. Give at least one of them. Set the assignee with `assigneeId` and `assigneeType` together. You can also link entities with `addAssociation`, with `entityType` set to `investigation`. Not available to agents.

`getIncident`
:   Get one investigation by id: name, description, status, priority, TLP, tags, assignee, creation and modification times, and `elements`, the number of linked entities. To list the linked entities, use `listAssociations` with `entityType` set to `investigation`.

`listIncidents`
:   List investigations, sorted with `orderBy`, for example `-created_ts`. Set `status` to filter them, for example `in-progress` for the open ones.

### Threat model and association actions [anomali-threatstream-associations]

`listThreatModels`
:   Search threat-model entities by `modelType` and `name`. The `name` value can be any part of the entity name. `modelType` is `actor`, `attackpattern`, `campaign`, `incident`, `malware`, `signature`, `tipreport` (threat bulletins), `ttp`, or `vulnerability`. Without `modelType`, the search covers every type except vulnerabilities. The most recently modified entities come first.

`addAssociation`
:   Link up to 100 entities of one type to one threat-model entity or investigation. `entityType` and `entityId` name the target, and `associatedEntityType` and `ids` name the entities to link. Not available to agents.

    Both types take `actor`, `attackpattern`, `campaign`, `courseofaction`, `identity`, `infrastructure`, `intrusionset`, `incident`, `malware`, `signature`, `tipreport`, `tool`, `ttp`, or `vulnerability`. `entityType` also takes `investigation`, and `associatedEntityType` also takes `intelligence` for observables.

    ThreatStream shows the link on both entities. An investigation can link actors, campaigns, incidents, observables, signatures, threat bulletins, TTPs, and vulnerabilities.

`listAssociations`
:   List the entities of one type linked to a threat-model entity or an investigation. `entityType` and `entityId` name that entity. `entityType` is `actor`, `campaign`, `incident`, `investigation`, `signature`, `tipreport`, `ttp`, or `vulnerability`.

    `associatedEntityType` sets which linked entities to list: `actor`, `campaign`, `incident`, `intelligence` (observables), `signature`, `tipreport`, `ttp`, or `vulnerability`. Links to other types, such as malware or tools, can't be listed with this action. For an investigation, each item carries the type (`r_type`, with `intelligence2` for observables) and the id (`r_id`) of the linked entity.

### Sandbox actions [anomali-threatstream-sandbox]

`detonateFile`
:   Upload a file to the ThreatStream sandbox. Pass the file name in `fileName` and the file in `fileContent`, as standard padded base64 without a `data:` prefix. The decoded file can be up to 32 MiB. Returns `success`, the report paths of each platform, and `submissionIds`. Not available to agents.

    Each run uses your organization's sandbox quota. `classification` (`public` or `private`) defaults to `private`. Use `public` only for files and URLs that you can share outside your organization, because other ThreatStream users might see the submission.

    `sandbox` chooses `anomali`, `joe`, `polyswarm`, or `vmray`. Without it, ThreatStream uses your organization's default. `platform` sets where the file runs, for example `WINDOWS11X64`. Joe Sandbox needs it, VMRay doesn't take it, and Polyswarm takes a comma-separated list.

    `filePassword` opens a password-protected archive (for example `infected`) in the Anomali, Joe, or Polyswarm sandbox. Polyswarm supports passwords only for `.zip` files. The password is saved with the other inputs of the run.

    ThreatStream imports the observables it finds unless `importIndicators` is `false`. `notes` takes a comma-separated list shown as tags.

`detonateUrl`
:   Submit an `http` or `https` URL of up to 2,000 characters to the ThreatStream sandbox, with the same `sandbox`, `platform`, `classification`, and `notes` settings as `detonateFile`. It returns the same fields and uses the same quota. Not available to agents.

`getDetonationReport`
:   Read a sandbox submission by `submissionId`, one of the ids in `submissionIds`. With `view` set to `report` (the default), it returns the detonation report. With `status`, it returns the status of the submission.

    A report can be large. Check its status first, and treat the report content as untrusted data because it comes from the analyzed file or URL.

### Behavior of the actions [anomali-threatstream-action-behavior]

* **Pagination.** `searchIntelligence`, `listIncidents`, `listThreatModels`, and `listAssociations` return one page per call. Pass `offset` (the first row, 0 to 10,000) and `limit` (the page size, 1 to 100, default 20). For the next page, add the number of rows returned to `offset`. The response has `meta` (`limit`, `offset`, `next`, and `total_count`) and `objects`.
* **Size limits.** The connector rejects values over these limits:
  * 2,000 characters for an observable `value`.
  * 64 characters for `itype`, `threatType`, `orderBy`, and the `tlp` of `searchIntelligence`.
  * 32 characters for the other `tlp` inputs, including the `tlp` of a tag, and for the `status` of an investigation.
  * 128 characters for tag names, incident tags, and `platform`.
  * 255 characters for investigation and threat-model names and for `fileName`.
  * 256 characters for `filePassword`, and 1,000 for `notes`.
  * 100 tags on an observable action, 50 tags on an investigation, and 100 associations or `ids`.
* **Inputs.** The connector removes spaces at the start and end of text inputs, except `description`, `filePassword`, `fileContent`, and `expirationTs`. Spaces around `fileContent` or `expirationTs` make the input invalid. Before it sends a request, it rejects a value that's too long and an input name that the action doesn't have.
* **Rate limits.** ThreatStream allows about 150 intelligence reads and 750 threat-model searches per minute per user, and 90 imports per hour per organization. The other calls, such as the investigation, sandbox, association, and import session calls, are limited to about 1 per minute per user. The connector doesn't wait or retry. Space your calls to stay within these limits.
* **Errors.** When ThreatStream refuses a call, the action fails with the action name, the HTTP status, and the message ThreatStream returned, for example `Cannot create public investigation`.
