---
navigation_title: "Palo Alto Strata Cloud Manager"
type: reference
description: "Use the Palo Alto Strata Cloud Manager connector to block addresses, domains, and URLs with objects and security rules, quarantine devices, and push or roll back the configuration."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Palo Alto Strata Cloud Manager connector [palo-alto-scm-action-type]

The Palo Alto Strata Cloud Manager connector calls the configuration API of a Strata Cloud Manager tenant. It creates, changes, and deletes address objects, address groups, tags, external dynamic lists, security rules, and custom URL categories. It also adds devices to the quarantined devices list and pushes the candidate configuration or an earlier configuration version. To find what to change and confirm a change, it reads folders, configuration versions, push jobs, predefined URL categories, and directory users. It signs in with a Strata Cloud Manager service account.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change Strata Cloud Manager aren't available to agents: run them as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{warning}
Changes stay in the candidate configuration until `pushCandidateConfig` runs. A push sends the pending changes that the administrators and service accounts in `admin` made in the named folders. `rollbackRunningConfig` replaces the running configuration with an earlier version. The connector can do anything the role of its service account allows.
::::

## Prerequisites [palo-alto-scm-prerequisites]

* A Strata Cloud Manager tenant and its tenant service group (TSG) ID.
* Access to **Identity & Access** in Strata Cloud Manager, to create a service account and give it a role.
* For `quarantineHost`, device quarantine set up for Prisma Access with GlobalProtect.
* For `getUser`, a directory connected to Cloud Identity Engine.

## Create connectors in {{kib}} [define-palo-alto-scm-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [palo-alto-scm-permissions]

Give the service account a role on the tenant service group. The role decides which actions the connector can run:

| Actions | Role |
| --- | --- |
| Connection test, list and read actions, `getConfigJob`, `getUser` | A role that can view the configuration |
| Create, update, and delete actions, `quarantineHost`, `releaseQuarantinedHost` | A role that can edit the configuration, such as Superuser |
| `pushCandidateConfig`, `rollbackRunningConfig` | A role that can push the configuration, such as Superuser |

### Get API credentials [palo-alto-scm-api-credentials]

1. In Strata Cloud Manager, go to **Settings** → **Identity & Access** and add a service account for this connector.
2. Copy the client ID and the client secret.
3. Give the service account a role on the tenant service group. A role that can view and edit the configuration, such as Superuser, covers every action. Read-only roles cover only the read actions. A service account without a role gets a token, but every call fails with HTTP 403.
4. Note the TSG ID of the tenant service group.

### Connector configuration [palo-alto-scm-connector-configuration]

Palo Alto Strata Cloud Manager connectors have the following configuration properties:

Client ID
:   The client ID of the service account.

Client secret
:   The client secret of the service account.

Scope
:   `tsg_id:` followed by the TSG ID of your tenant service group, for example `tsg_id:1234567890`. The token is issued for that tenant.

The connector gets its token from the Palo Alto Networks identity service (`auth.apps.paloaltonetworks.com`) and calls the API at `api.strata.paloaltonetworks.com`. Neither address can be changed.

### Connector networking configuration [palo-alto-scm-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add both hosts to it: `auth.apps.paloaltonetworks.com` (token URL) and `api.strata.paloaltonetworks.com` (API). Without them, the connector test and every action fail.

### Test connectors [palo-alto-scm-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test gets a token and lists the tenant folders. It confirms the client ID, the client secret, the TSG ID, and that the service account has a role.

## Connector actions [palo-alto-scm-connector-actions]

The connector has the following actions.

::::{note}
The limit on agents doesn't apply to people or workflows. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action of the connector, including the ones that change Strata Cloud Manager, and a workflow can run them too. To keep these actions from running, give the service account a read-only role.
::::

Most actions take a `folder`, such as `Shared`, `Mobile Users`, `Remote Networks`, or `Service Connections`. `listFolders` returns the folders of your tenant. `Shared`, the folder whose objects every other folder can use, can be missing from that list.

### Folders and configuration [palo-alto-scm-configuration-actions]

`listFolders`
:   Lists the tenant folders with their parent. `name` returns only the folder with that exact name, and an unknown name fails with HTTP 404.

`pushCandidateConfig`
:   Pushes the candidate configuration of the folders in `folders` (at least one). `All` can't be pushed: name its child folders.

    `admin` (at least one) names the administrators or service accounts whose changes are pushed. The other pending changes of the folders stay in the candidate configuration. To push only what this connector changed, give the client ID of its service account, the same value as in the connector's **Client ID** field, for example `kibana-connector@1234567890.iam.panserviceaccount.com`. It's also the display name of the service account in **Settings** → **Identity & Access**, and `listConfigVersions` returns it in `admin` for the versions that the service account pushed.

    `description` is saved with the push. The response has `success`, a `message`, and the `job_id` of the push job as a string. To follow the job, call `getConfigJob` until `status_str` is `FIN`, then check that `result_str` is `OK`. Not available to agents.

`getConfigJob`
:   Reads a configuration job by `jobId`, a numeric string such as `115`. The result has `data` with `status_str` (`ACT`, `PEND`, or `FIN`), `result_str` (`OK`, `FAIL`, and others), `percent`, and `summary`. Each entry also has `type_str` (`CommitAndPush` for a push), `uname` (who started the job), and `details`, a JSON string with `info`, `errors`, and `warnings` of the job. Call the action again until `status_str` is `FIN`, then check that `result_str` is `OK`. For an unknown job ID, Strata Cloud Manager responds with status 500 and the message that the list of jobs can't be loaded, and the action fails with that message.

`listConfigVersions`
:   Lists configuration versions (pushed configurations) with their version number, date, and administrator. `total` counts only the versions on the returned page, so to read them all, increase `offset` by `limit` until a page is empty.

`rollbackRunningConfig`
:   Pushes an earlier configuration `version` from `listConfigVersions` and returns the `job_id` of the push job. `containers` takes folder names and `devices` takes firewall serial numbers (14 or 15 digits). When you give neither, Strata Cloud Manager decides the target. Follow the job with `getConfigJob` and check that `result_str` is `OK`. The rollback restores on-premises firewalls only: for a version that wasn't pushed to a device, or a tenant without on-premises firewalls, the job ends with `result_str` `FAIL` and a message that says so. Not available to agents.

### Addresses and address groups [palo-alto-scm-address-actions]

`listAddresses`
:   Lists the address objects of a `folder`. `name` returns only the object with that exact name. Use it to find the `id` of an object.

`createAddress`
:   Creates an address object and returns it with its `id`. Give `folder`, `name` (up to 63 characters), and exactly one of `ipNetmask` (an address or a CIDR (Classless Inter-Domain Routing) block), `ipRange` (`start-end`), `ipWildcard` (an address and wildcard mask), each up to 128 characters, or `fqdn` (a domain name, up to 255 characters). `description` (up to 1,023 characters) and `tag` (up to 64 tag names) are optional. A name that already exists in the folder fails with HTTP 400. Not available to agents.

`updateAddress`
:   Replaces an address object by `id` with the object you send, using the same inputs as `createAddress`. Strata Cloud Manager has no partial update: a field you leave out is removed. Read the object with `listAddresses` first and send every field to keep. Not available to agents.

`deleteAddress`
:   Deletes an address object by `id`. An object that a group or rule still uses can't be deleted (HTTP 409): remove it there first. Not available to agents.

`listAddressGroups`
:   Lists the address groups of a `folder` with their `static` members or `dynamic` filter. `name` returns only the group with that exact name.

`createAddressGroup`
:   Creates an address group in a `folder` and returns it with its `id`. `name` is up to 63 characters: letters, digits, spaces, `.`, `-`, and `_`. Give exactly one of `static` (1 to 10,000 address or group names) for a static group or `dynamicFilter` (a tag filter of up to 2,047 characters, such as `'malicious' and 'blocked'`) for a dynamic group. `description` and `tag` are optional. Not available to agents.

`updateAddressGroup`
:   Adds the names in `addMembers` to the static members of a group (`id`) and removes the names in `removeMembers`. Each list takes up to 1,000 names, and at least one of them must have a name. Not available to agents.

    * Strata Cloud Manager only takes the whole group, so the action reads the group, changes its static members, and sends the whole group back. It keeps the other fields of the group. A change that someone else makes to the group between the read and the write is lost.
    * A name already in the group in `addMembers`, or not in the group in `removeMembers`, changes nothing. The result is the updated group.
    * A name in both `addMembers` and `removeMembers` is refused before any request.
    * A dynamic group fails with the error of Strata Cloud Manager: change its tag filter instead.
    * A name that isn't an address or address group in the folder fails with the error of Strata Cloud Manager.

`deleteAddressGroup`
:   Deletes an address group by `id`. A group that a rule or another group still uses can't be deleted (HTTP 409). Not available to agents.

### Tags [palo-alto-scm-tag-actions]

`listTags`
:   Lists the tags of a `folder`. `name` returns only the tag with that exact name.

`createTag`
:   Creates a tag with a `name` (up to 127 characters), an optional `color` from the Strata Cloud Manager color list (such as `Red`), and optional `comments` (up to 1,023 characters). Tags label objects and rules and drive dynamic address groups. Not available to agents.

`updateTag`
:   Replaces a tag by `id` with the tag you send. A field you leave out is removed. Not available to agents.

`deleteTag`
:   Deletes a tag by `id`. A tag still in use can't be deleted (HTTP 409). Not available to agents.

### External dynamic lists [palo-alto-scm-edl-actions]

`listExternalDynamicLists`
:   Lists the external dynamic lists of a `folder`. `name` returns only the list with that exact name.

`createExternalDynamicList`
:   Creates an external dynamic list in a `folder` and returns it with its `id`. `name` is up to 63 characters: letters, digits, spaces, `.`, `-`, and `_`. Not available to agents.

    * `type` is `ip`, `domain`, or `url` for a feed you host, `predefined_ip` or `predefined_url` for a list that Palo Alto Networks provides, or `imsi` or `imei` for mobile identifiers.
    * `url` is the address of the feed, or the name of the predefined list.
    * `recurring` (`five_minute`, `hourly`, `daily`, `weekly`, or `monthly`) is required for every type except the predefined ones, which don't take it. `at` is the hour (`00` to `23`) of a `daily`, `weekly`, or `monthly` refresh, `00` when you omit it, and is refused with `five_minute` or `hourly`. `weekly` needs `dayOfWeek` (`sunday` to `saturday`, in lowercase) and `monthly` needs `dayOfMonth` (`1` to `31`). Each of them is refused with any other schedule.
    * `description`, `exceptionList` (entries of the feed to ignore), and `certificateProfile` (not for predefined lists) are optional. `expandDomain` applies to `domain` lists only.
    * Feeds that need a username and password aren't supported, because the connector takes no secrets as action inputs.

`updateExternalDynamicList`
:   Replaces an external dynamic list by `id`, using the same inputs as `createExternalDynamicList`. A field you leave out is removed, including a feed username and password set in Strata Cloud Manager. Not available to agents.

`deleteExternalDynamicList`
:   Deletes an external dynamic list by `id`. A list still in use can't be deleted (HTTP 409). Not available to agents.

### Security rules and URL categories [palo-alto-scm-security-actions]

`listSecurityRules`
:   Lists the security rules of a `folder` in the `pre` rulebase (default) or the `post` rulebase (`position`). `name` returns only the rule with that exact name.

`createSecurityRule`
:   Creates a security rule in a `folder` at the top of the `pre` (default) or `post` rulebase and returns it with its `id`. `name` is up to 256 characters. `action` is `allow`, `deny`, `drop`, `reset-client`, `reset-server`, or `reset-both`. The zone, address, user, application, service, and category lists (`from`, `to`, `source`, `destination`, `sourceUser`, `application`, `service`, and `category`) are required. Pass `["any"]` to match all traffic. `negateSource` and `negateDestination` match every address except the listed ones. `profileGroup` sets the security profile group, such as `best-practice`, and `schedule` the schedule name. `sourceHip` and `destinationHip` set the source and destination Host Information Profiles, and `tenantRestrictions` the tenant restrictions. `enabledDevices` names the devices the rule applies to: Strata Cloud Manager accepts it only on a disabled rule and not in the `Shared` folder. `disabled: true` creates the rule disabled. `logSetting` sets the log forwarding profile, such as `Cortex Data Lake`, and `logStart` and `logEnd` log at session start and end. `tag` and `description` (up to 1,024 characters) are optional. Not available to agents.

`updateSecurityRule`
:   Replaces a security rule by `id` with the rule you send, using the same inputs as `createSecurityRule` without `position`. The zone, address, user, application, service, and category lists are required, as on `createSecurityRule`. `disabled` is required too: send `true` to keep a disabled rule disabled, as `false` enables it. Other omitted fields are removed, including `negateSource`, `negateDestination`, `profileGroup`, `schedule`, `sourceHip`, `destinationHip`, `tenantRestrictions`, `enabledDevices`, and `logStart`. Strata Cloud Manager sets an omitted `logSetting` and `logEnd` to its defaults, which can differ from the rule's earlier values. Send all of them again to keep them. Read the rule with `listSecurityRules` first to get its current values. Individual security profiles, which `profileGroup` doesn't cover, are removed too. Not available to agents.

`deleteSecurityRule`
:   Deletes a security rule by `id`. Not available to agents.

`listCustomUrlCategories`
:   Lists the custom URL categories of a `folder` with their entries. `name` returns only the category with that exact name.

`listUrlCategories`
:   Lists the predefined URL filtering categories, such as `malware` and `phishing`, as an array of `value` and `type`. Strata Cloud Manager returns the whole list in one response. `folder` is optional.

`createUrlCategory`
:   Creates a custom URL category in a `folder` and returns it with its `id`. `name` is up to 256 characters. The optional `list` takes up to 10,000 URLs or domains (`type: "URL List"`, the default) or predefined category names (`type: "Category Match"`), each up to 2,048 characters. `description` is optional. A rule that denies the category blocks its entries. Not available to agents.

`updateUrlCategory`
:   Replaces a custom URL category by `id`, using the same inputs as `createUrlCategory`, but `type` and `list` are required. Read the category with `listCustomUrlCategories` first and send its current `type`. To add a URL, send the current `list` with the new URL. Strata Cloud Manager refuses an empty `list`, so to remove every entry, delete the category. If you leave out `description`, it's removed. Not available to agents.

`deleteUrlCategory`
:   Deletes a custom URL category by `id`. A category still in use can't be deleted (HTTP 409). Not available to agents.

### Quarantined devices and users [palo-alto-scm-device-actions]

`listQuarantinedDevices`
:   Lists the quarantined devices as an array of `host_id` and `serial_number`. `hostId` and `serialNumber` filter the list.

`quarantineHost`
:   Adds a device to the quarantined devices list by `hostId`, the host ID that GlobalProtect reports for the endpoint, and an optional `serialNumber`. Strata Cloud Manager doesn't document whether a push is needed before the quarantine takes effect. Not available to agents.

`releaseQuarantinedHost`
:   Removes a device from the quarantined devices list by `hostId`. A host that isn't quarantined fails with HTTP 404. Not available to agents.

`getUser`
:   Looks up a user in a Cloud Identity Engine directory `domain` by an attribute (`attrName`: `User Principal Name`, `Common-Name`, `Name`, `Distinguished Name`, `SAM Account Name`, or `Unique Identifier`) and a value (`attrValue`). `match` is `equal` (default) or `textSearch`. `attrs` limits the attributes returned. `pageNum` (from 1) and `pageSz` (up to 1,000) select a page when a search matches many users. An unknown domain fails with HTTP 404.

## Behavior of the actions [palo-alto-scm-action-behavior]

* **Candidate configuration.** Every create, update, and delete changes the candidate configuration only. Nothing is enforced until `pushCandidateConfig` runs and its job ends with `result_str` `OK`.
* **Full replacement.** The update actions send the whole object in one request, as Strata Cloud Manager has no partial update. A field you leave out is removed.
* **Pagination.** The list actions return one page per call, with `data`, `offset`, `limit`, and `total`. Strata Cloud Manager returns 200 items when you omit `limit`, and the connector accepts a `limit` of up to 1,000. To read the next page, call the action again with `offset` increased by `limit`. With `name`, a list action returns that one object instead of a page, and a name that matches nothing fails with HTTP 404. `listUrlCategories` and `listQuarantinedDevices` return the whole list.
* **Identifiers.** Object, group, tag, list, rule, and category IDs are UUIDs, as the list actions return them.
* **Errors.** A failed request fails the action with the action name, the HTTP status, and the message that Strata Cloud Manager returned, such as `deleteTag: 409 Your configuration is not valid. Please review the error message for more details.` for a tag still in use. A name that already exists in the folder fails with HTTP 400, an object still in use with HTTP 409, and an unknown ID with HTTP 404. The connector doesn't retry a request.
