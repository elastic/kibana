---
navigation_title: "ThreatConnect"
type: reference
description: "Look up and manage ThreatConnect indicators, create groups, and create and update cases with notes, artifacts, and tasks."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# ThreatConnect connector [threatconnect-action-type]

Use the ThreatConnect connector to bring threat intelligence from ThreatConnect into your investigations and to manage cases there. It works with cloud, dedicated, and on-premises instances. You can:

* Look up and list indicators of compromise, such as IP addresses, host names, URLs, email addresses, and file hashes, with their rating and confidence.
* Create, update, tag, and delete indicators, create groups, and associate indicators with groups.
* List, read, create, and update cases, add notes and artifacts, and add or update tasks.

The connector doesn't run Playbooks or read ThreatConnect threat intelligence feeds.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data: `lookupIndicator`, `listIndicators`, `getCase`, and `listCases`. To change data in ThreatConnect, run the other actions in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, set **Actions** to **Custom** in the [connector configuration](#threatconnect-connector-configuration) and select only the read actions.
::::

## Prerequisites [threatconnect-prerequisites]

To use the ThreatConnect connector, you need:

* On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
* A ThreatConnect instance with the REST API v3. The connector was tested with ThreatConnect 8.1.0 (cloud). Dedicated and on-premises instances use the same REST API v3.
* Organization Administrator access in ThreatConnect, to create the API user and its token. The API user needs a role in each owner (Organization, Community, or Source) that the connector reads or changes.
* For the case actions, case management enabled for your Organization with the **Enable Workflow** permission.
* Network access from {{kib}} to your ThreatConnect instance over HTTPS. On {{serverless-full}} and {{ech}}, a dedicated or on-premises instance needs a public HTTPS address. Refer to [Connector networking configuration](#threatconnect-connector-networking-configuration).

## Create connectors in {{kib}} [define-threatconnect-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [threatconnect-api-credentials]

The connector authenticates with the API token of a ThreatConnect API user.

1. Sign in to ThreatConnect as an Organization Administrator.
2. Go to **Settings** → **Org Settings** → **Membership** and create an API user, or open an existing one.
3. Give the API user a system role, an Organization role, and the Community and Source roles it needs. The write actions need a role that can create and edit intel, and `deleteIndicator` needs a role that can delete intel. To create or update cases and their notes, artifacts, or tasks, the Organization role must be Organization Administrator.
4. Generate an API token for the API user and copy it. The token expires after the number of days that your administrator set.
5. Enter `TC-Token`, a space, and the token in the connector's **API token** field.

### Connector configuration [threatconnect-connector-configuration]

ThreatConnect connectors have the following configuration properties:

ThreatConnect URL
:   The HTTPS URL of your ThreatConnect instance. The default is `https://app.threatconnect.com`. For a dedicated or on-premises instance, enter the URL of your own host.

    The connector always calls the API under `/api/v3` on that host and ignores any path in the URL. The URL can't contain credentials, query parameters, or a fragment, and can have up to 2,048 characters.

API token
:   The API user's token with its prefix: `TC-Token <token>`. The connector sends the value as entered in the `Authorization` header. Without the `TC-Token ` prefix, ThreatConnect answers 401.

CA certificate (PEM)
:   Optional. Upload the PEM certificate of the certificate authority that signed your instance's certificate, for dedicated and on-premises instances with a private certificate authority.

Verification mode
:   Optional. How the connector verifies the instance's TLS certificate. `full` (default) checks the certificate and the hostname, `certificate` checks only the certificate, and `none` turns off verification (not recommended).

Actions
:   The actions that the connector allows. **All** (the default) allows every action. To allow only some actions, select **Custom**, then select each action to allow.

### Connector networking configuration [threatconnect-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your ThreatConnect URL. {{serverless-full}} projects don't use `xpack.actions.*` settings.

{{kib}} must reach your ThreatConnect instance over HTTPS. On {{serverless-full}} and {{ech}}, a dedicated or on-premises instance needs a public HTTPS address that accepts connections from Elastic Cloud. Otherwise the connector test and every action fail with a connection error.

### Test connectors [threatconnect-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test lists the owners that the API user can see, which confirms the URL and the API token. A 401 error means the token isn't valid, has expired, or was entered without the `TC-Token ` prefix.

## Connector actions [threatconnect-connector-actions]

The ThreatConnect connector exposes the following actions. Every ThreatConnect ID (`indicatorId`, `groupId`, `caseId`, `taskId`) is a number.

### Indicator actions [threatconnect-indicator-actions]

`lookupIndicator`
:   Looks up an indicator by `value` (the indicator summary, for example `1.2.3.4`, a host name, a URL, or a hash) or by `indicatorId`. Give exactly one of them. Narrow the match with `type` and `owner`. `value` is up to 2,048 characters.

    * Without `owner`, the connector searches every owner that the API user can read. Each owner that holds the indicator returns one item, with the rating, confidence, tags, attributes, and associated groups.
    * A `File` indicator can hold an MD5, a SHA1, and a SHA256 hash. Give any one of them as `value` to find it.
    * An empty `data` list means that no active indicator matched.

`listIndicators`
:   Lists active indicators, filtered by `type`, `tag`, `owner`, and a ThreatConnect Query Language (TQL) expression in `tql` (for example `rating > 3 AND confidence > 70`). The connector combines the filters with `AND`. To list inactive indicators instead, include `indicatorActive EQ false` in `tql`. Sort with `sorting` (for example `dateAdded DESC`). Returns one page: see [Behavior of the actions](#threatconnect-action-behavior).

`createIndicator`
:   Creates an indicator of one of these types: `Address`, `EmailAddress`, `File`, `Host`, `URL`, `ASN`, `CIDR`, `Email Subject`, `Hashtag`, `Mutex`, `Registry Key`, `User Agent`, or `IT Asset`. Your instance must have the type enabled. Otherwise, ThreatConnect answers `400 Invalid Indicator Type`. Not available to agents.

    * `value` is the indicator: an IP address, an email address, a host name, a URL, one MD5, SHA1, or SHA256 hash for `File`, `ASN12345` for `ASN`, a CIDR block, or the subject, hashtag, mutex, registry key name, user agent, or IT asset text.
    * `Registry Key` also needs `registryValueName` and `registryValueType` (`REG_NONE`, `REG_BINARY`, `REG_DWORD`, `REG_DWORD_LITTLE_ENDIAN`, `REG_DWORD_BIG_ENDIAN`, `REG_EXPAND_SZ`, `REG_LINK`, `REG_MULTI_SZ`, `REG_QWORD`, `REG_QWORD_LITTLE_ENDIAN`, or `REG_SZ`). The connector rejects them for other types.
    * Optional: `rating` (0 to 5), `confidence` (0 to 100), `active`, `tags`, `attributes` (each with `type`, `value`, and `default`), `securityLabels` (for example `TLP:AMBER`), `description` (stored as the default Description attribute), and `owner`.
    * If the indicator already exists in that owner, ThreatConnect updates it with the values you give instead of failing. Returns the indicator with its `id`.
    * Setting `active` needs the permission to set the indicator status. Without it, ThreatConnect answers with a 403 error.
    * ThreatConnect refuses a value on the owner's exclusion list with a 403 error.

`updateIndicator`
:   Updates an indicator by `indicatorId`: `rating`, `confidence`, `active`, and `falsePositiveFlag`. Give at least one of them. Only the fields you give change. If you set `active` to `false`, `lookupIndicator` no longer returns the indicator, and `listIndicators` returns it only when `tql` contains `indicatorActive EQ false`. As with `createIndicator`, changing `active` needs the permission to set the indicator status. Not available to agents.

`tagIndicator`
:   Adds, removes, or replaces the `tags` of an indicator in one request. `mode` is `append` (the default: adds the tags), `delete` (removes them), or `replace` (swaps every existing tag for the given ones). Give at least one tag. Returns the indicator with its tags. ThreatConnect converts a tag that matches a tag normalization rule or an ATT&CK tag, and the returned tags can then differ from the ones you sent. Not available to agents.

`addIndicatorAttribute`
:   Adds one attribute to an indicator: `type` (for example `Source` or `Description`), `value`, and optionally `source` and `default`. The attribute type must be valid for the indicator's type on your instance, and each attribute type has its own size limit. The connector accepts a `value` of up to 102,400 characters, and ThreatConnect's limit for the type can be lower. Not available to agents.

`deleteIndicator`
:   Deletes an indicator by `indicatorId`. A second delete of the same ID fails with a 404 error. Not available to agents.

### Group actions [threatconnect-group-actions]

`createGroup`
:   Creates a group of type `Incident`, `Event`, `Threat`, `Campaign`, or `Adversary` with a `name` (up to 500 characters) and optionally `tags`. Incident and Event groups also take a `status` and an `eventDate` (ISO 8601 with a time zone, for example `2026-12-31T12:00:00Z`). Each call creates a new group, even with the same type and name. Returns the group with its `id`. Not available to agents.

    * Incident statuses: `New`, `Open`, `Stalled`, `Containment Achieved`, `Restoration Achieved`, `Incident Reported`, `Closed`, `Rejected`, and `Deleted`.
    * Event statuses: `New`, `In Progress`, `Needs Review`, `Escalated`, `False Positive`, `No Further Action`, `Completed`, and `Reopened`.
    * Use a status that matches the group type. ThreatConnect refuses an Incident status on an Event group, and the reverse.

`associateIndicatorToGroup`
:   Associates an indicator (`indicatorId`) with a group (`groupId`). The group's other associations stay. Associating an indicator that is already associated succeeds. Not available to agents.

### Case actions [threatconnect-case-actions]

`createCase`
:   Creates a case in the API user's Organization. Requires `name`, `status` (`Open` or `Closed`), and `severity` (`Low`, `Medium`, `High`, or `Critical`). Optional: `description` (up to 4,000 characters), `tags`, `resolution` (`Containment Achieved`, `Deferred / Delayed`, `Escalated`, `False Positive`, `In Progress / Investigating`, `Not Specified`, `Rejected`, or `Restoration Achieved`), and `assignee`. Returns the case with its `id`. Not available to agents.

`updateCase`
:   Updates a case by `caseId`: `name`, `status`, `severity`, `resolution`, `description`, or `assignee`. Give at least one of them. Only the fields you give change. Not available to agents.

`getCase`
:   Gets a case by `caseId` with its status, severity, resolution, assignee, artifacts, tasks, and notes.

`listCases`
:   Lists cases, filtered by `status`, `severity`, `tag`, `assignee` (a user name), and a TQL expression in `tql`. The connector combines the filters with `AND`. Sort with `sorting` (for example `dateAdded DESC`). An `assignee` that isn't a user name in your instance fails with a `400 TQL Parse Error`. Returns one page: see [Behavior of the actions](#threatconnect-action-behavior).

`addCaseNote`
:   Adds a note (`text`, up to 65,500 characters) to a case. Not available to agents.

`addCaseArtifact`
:   Adds an artifact to a case: `type` as your instance names it (for example `Email Address`, `URL`, `Host`, or `File Hash`), `summary` (the value, up to 500 characters), and optionally `source` and a `note`. `type` and `source` have up to 100 characters. If the type isn't valid, ThreatConnect lists the valid types in its error. Not available to agents.

`addCaseTask`
:   Adds a task to a case. Requires `name`. Optional: `description`, `dueDate` (ISO 8601 with a time zone, for example `2026-12-31T12:00:00Z`), `required`, `assignee`, `status` (`Pending`, `Open`, `Reopened`, or `Closed`), `workflowPhase` (0 to 127), and `workflowStep` (1 to 127). A new task is `Open` unless you give a status. Returns the task with its `id`. Not available to agents.

`updateTask`
:   Updates a case task by `taskId`: `status`, `assignee`, `dueDate` (ISO 8601 with a time zone), or `required`. Give at least one of them. Only the fields you give change. `Reopened` is valid only for a `Closed` task. For any other task, ThreatConnect answers with a 400 error. Not available to agents.

### Behavior of the actions [threatconnect-action-behavior]

* **Pagination.** `listIndicators` and `listCases` return one page per call. Pass `resultStart` (the offset, default 0) and `resultLimit` (the page size, 1 to 10,000, ThreatConnect's default 100). The response has a `next` link when more items exist. For agents, keep `resultLimit` at 100 or less, because a page of 100 indicators is about 60 KB.
* **Owners.** The indicator and group actions accept `owner`, and the case actions don't. `owner` takes the owner name that the API accepts, which can differ from the name in the ThreatConnect UI (for example a short name instead of the full Organization name shown in the UI). An owner name that doesn't exist, or that the token can't read, fails with a 401 error, not 403. Without `owner`, the write actions act in the API user's Organization.
* **Assignees.** When you create or update a case or task, `assignee` is `{"type": "User", "name": "<user name>"}` or `{"type": "Group", "name": "<group name>"}`. `updateCase` and `updateTask` also take `{"type": "None"}` to clear the assignee. `listCases` takes a user name instead.
* **TQL.** Quotes and backslashes in `value`, `tag`, and `assignee` need no escaping. The connector sends `tql` as you write it, in parentheses, and escapes nothing in it.
* **Input limits.** Tags can have up to 128 characters, and lists up to 1,000 items. The connector trims every text input. Before it sends a request, it rejects an empty value, a value that's too long, and an input name that the action doesn't have.
* **Errors.** A failed request fails the action with the HTTP status and ThreatConnect's message, for example `createIndicator: 400 <message>`. A 401 error means the token isn't valid, or the API user lacks a permission on that owner or object. A 404 error means the indicator, group, case, or task doesn't exist.
* **Busy or unavailable instance.** When ThreatConnect answers with a rate limit (429) or a server error (5xx), the action fails with that error. Run it again later.
