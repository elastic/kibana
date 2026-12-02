---
navigation_title: "Google Workspace Admin"
type: reference
description: "Use the Google Workspace Admin connector in Agent Builder and Workflows to search audit logs, look up users and OAuth grants, and review groups, admin roles, and devices."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Google Workspace Admin connector [google-workspace-admin-action-type]

The Google Workspace Admin connector lets AI agents in **Agent Builder** query the Google Admin SDK Directory API and Reports API, so they can investigate a Google Workspace account without opening the Google Admin console. Use it to triage suspicious sign-ins, review the third-party apps a user has authorized, or check who holds admin roles. Agents can:

- Read audit events, such as sign-ins, admin changes, and OAuth grants
- Look up users and their third-party app grants, app passwords, and 2-Step Verification backup codes
- Review group memberships, admin roles and who holds them, and managed mobile devices

The connector calls the Admin SDK as a Google Workspace administrator, who authorizes it through Quick Connect OAuth 2.0 or your own OAuth 2.0 client. Both authentication types are per user: each {{kib}} user authorizes the connector separately, and each call uses the Google token of the {{kib}} user that the call runs as.

In a workflow, that user is the identity the step runs as, which isn't always the person who started or tested the workflow. A scheduled step runs as the user who scheduled the workflow. After a person approves a step that waits for input, the steps that follow run as that approver. Make sure that every user a step can run as has authorized the connector, or that step fails with an error that asks for OAuth authorization. A workflow that runs without a {{kib}} user profile can't use these authentication types.

You can use this connector in **Agent Builder** and **Workflows**. Agents can call only the read actions. The actions that change an account, such as suspending a user, revoking an OAuth grant, or removing a group member, are available as workflow steps.

## Prerequisites [google-workspace-admin-prerequisites]

- An Enterprise license in {{kib}}.
- A Google Workspace administrator account with the admin privileges listed in [Required permissions](#google-workspace-admin-required-permissions). A super administrator has all of them.
- For Quick Connect OAuth 2.0 and OAuth 2.0 authorization code, `server.publicBaseUrl` set in `kibana.yml` to the URL you open {{kib}} with. {{kib}} builds the OAuth callback URI from it, and without it authorization fails with "Kibana public URL not configured" before it reaches Google.

## Create connectors in {{kib}} [define-google-workspace-admin-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [google-workspace-admin-api-credentials]

#### Quick Connect OAuth 2.0 [google-workspace-admin-quick-connect]

No setup is required. Select **Quick Connect OAuth 2.0** when you create the connector in {{kib}}, then authorize access while signed in as a Workspace administrator. Your Google Workspace administrator might need to approve the Elastic app. Refer to [Quick Connect OAuth 2.0](/reference/connectors-kibana/quick-connect-oauth.md).

Quick Connect OAuth 2.0 grants read-only access. The actions that change data are not available with it, and neither are `listUserTokens`, `listAppPasswords`, and `listVerificationCodes`: use [OAuth 2.0 authorization code](#google-workspace-admin-oauth) for them.

#### OAuth 2.0 authorization code [google-workspace-admin-oauth]

1. In the [Google Cloud Console](https://console.cloud.google.com/), select or create a project. Select **APIs & Services** → **Library** and enable the **Admin SDK API**.
2. Select **APIs & Services** → **OAuth consent screen** and enter the app name and support email. For a client used only inside your organization, select the **Internal** user type.
3. Select **APIs & Services** → **Credentials** and create an OAuth client ID of type **Web application**. Under **Authorized redirect URIs**, add the {{kib}} connector OAuth callback. Copy the exact URI from the {{kib}} connector creation form, or use this pattern with your public {{kib}} host and any configured `server.basePath`:

   ```text
   https://<your-kibana-host>/api/actions/connector/_oauth_callback
   ```

   {{kib}} builds this URI from `server.publicBaseUrl`, as described in [Prerequisites](#google-workspace-admin-prerequisites).

4. Copy the **Client ID** and **Client secret**.
5. In {{kib}}, create the connector and select **OAuth 2.0 authorization code**. In the **Client ID** and **Client secret** fields, enter the values you copied.
6. Authorize the connector while signed in as a Workspace administrator who has the admin privileges listed in [Required permissions](#google-workspace-admin-required-permissions). Google asks the administrator to grant the scopes listed there.

#### Bearer token [google-workspace-admin-bearer]

The bearer token option is a legacy authentication type. It isn't offered when you create a connector in {{kib}}, and it stays available for existing connectors. For a short test, you can create the connector with the [Create a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id) API. Put `authType` and `token` in the request's `secrets` object, with `token` set to an OAuth 2.0 access token of a Workspace administrator:

```console
POST kbn:/api/actions/connector
{
  "name": "Google Workspace Admin",
  "connector_type_id": ".google_workspace_admin",
  "secrets": {
    "authType": "bearer",
    "token": "<OAuth 2.0 access token>"
  }
}
```

You can get a token, for example, in the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground/) for the scopes listed in [Required permissions](#google-workspace-admin-required-permissions). The token expires after about one hour.

### Connector configuration [google-workspace-admin-connector-configuration]

Google Workspace Admin connectors have no URL setting. Google has one Admin SDK host, so the connector always calls `https://admin.googleapis.com`. They have the following configuration properties:

Authentication
:   Select one of the following:
    - **Quick Connect OAuth 2.0** (recommended, read-only): Elastic's managed OAuth flow. No app setup is required. **Actions that change data are not available** with this authentication type, and neither are `listUserTokens`, `listAppPasswords`, and `listVerificationCodes`. Each {{kib}} user authorizes the connector with their own Workspace administrator account, and actions run with that user's authorization.
    - **OAuth 2.0 authorization code**: Enter the **Client ID** and **Client secret** of your own OAuth web application client, then authorize the connector as a Workspace administrator. The connector requests the scopes listed in [Required permissions](#google-workspace-admin-required-permissions) and refreshes the access token automatically. With **Personal credentials**, each {{kib}} user authorizes the connector with their own Workspace administrator account, and actions run with that user's authorization. A user who hasn't authorized it gets an error that asks them to complete the OAuth authorization.
    - **Bearer token** (legacy): Available for existing connectors and through the API only. An OAuth 2.0 access token of a Workspace administrator with the scopes listed in [Required permissions](#google-workspace-admin-required-permissions). Google access tokens expire after about one hour, so the connector stops working until you enter a new token. Refer to [Bearer token](#google-workspace-admin-bearer).

### Required permissions [google-workspace-admin-required-permissions]

With OAuth 2.0 authorization code, the connector requests these OAuth scopes:

- `https://www.googleapis.com/auth/admin.directory.user`
- `https://www.googleapis.com/auth/admin.directory.user.security`
- `https://www.googleapis.com/auth/admin.directory.group.readonly`
- `https://www.googleapis.com/auth/admin.directory.group.member`
- `https://www.googleapis.com/auth/admin.directory.rolemanagement.readonly`
- `https://www.googleapis.com/auth/admin.directory.device.mobile.action`
- `https://www.googleapis.com/auth/admin.reports.audit.readonly`

With Quick Connect OAuth 2.0, it requests only `admin.directory.user.readonly`, `admin.directory.group.readonly`, `admin.directory.rolemanagement.readonly`, `admin.directory.device.mobile.readonly`, and `admin.reports.audit.readonly`.

The administrator who authorizes the connector, or whose token you enter, also needs the admin privileges of the actions you use. A super administrator has all of them.

The scope each action needs depends on the authentication type. The read actions work with a read-only scope, so a write-capable scope isn't a prerequisite for read-only access.

| Actions | Admin privilege | OAuth 2.0 authorization code or bearer token scope | Quick Connect OAuth 2.0 scope |
| --- | --- | --- | --- |
| `listActivities` | Reports | `admin.reports.audit.readonly` | `admin.reports.audit.readonly` |
| `listUsers`, `getUser` | Users: Read | `admin.directory.user` | `admin.directory.user.readonly` |
| `suspendUser`, `unsuspendUser`, `updateUser` | Users: Update | `admin.directory.user` | Not available |
| `signOutUser`, `listUserTokens`, `revokeUserToken`, `listAppPasswords`, `revokeAppPasswords`, `listVerificationCodes`, `invalidateVerificationCodes` | Users: Manage user security | `admin.directory.user.security` | Not available |
| `listGroups` | Groups: Read | `admin.directory.group.readonly` | `admin.directory.group.readonly` |
| `listGroupMembers` | Groups: Read | `admin.directory.group.readonly` or `admin.directory.group.member` | `admin.directory.group.readonly` |
| `addGroupMember`, `removeGroupMember` | Groups: Update | `admin.directory.group.member` | Not available |
| `listRoleAssignments`, `listRoles` | Admin roles: Read | `admin.directory.rolemanagement.readonly` | `admin.directory.rolemanagement.readonly` |
| `listMobileDevices` | Services: Mobile device management: Manage devices and settings | `admin.directory.device.mobile.action` | `admin.directory.device.mobile.readonly` |
| `actionMobileDevice` | Services: Mobile device management: Manage devices and settings | `admin.directory.device.mobile.action` | Not available |

A missing scope or privilege makes the action fail with HTTP 403.

### Connector networking configuration [google-workspace-admin-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you restrict `xpack.actions.allowedHosts`, allow `admin.googleapis.com` for the actions, and the hosts of the authentication type you use:

- **Quick Connect OAuth 2.0**: the host of Elastic's authorization service (`xpack.actions.auth.ears.url`). Quick Connect OAuth 2.0 is available only when {{kib}} is configured with that service.
- **OAuth 2.0 authorization code**: `accounts.google.com` and `oauth2.googleapis.com`, for the authorization and the token exchange.
- **Bearer token**: no other host.

### Test connectors [google-workspace-admin-action-configuration]

**Test connector** reads one user of the account. It checks the access token, the `admin.directory.user` scope (`admin.directory.user.readonly` with Quick Connect OAuth 2.0), and the administrator's privilege to read users. The test fails when the response isn't a Directory API user list, for example an HTML page from a proxy.

## Connector actions [google-workspace-admin-connector-actions]

Actions identify a user by `userKey`: the primary email, an alias email, or the unique user ID. They identify a group by `groupKey`: the group email, an alias, or the group ID. `customer` and `customerId` default to `my_customer`, the account of the authorized administrator.

Every list action except `listUserTokens`, `listAppPasswords`, and `listVerificationCodes` returns one page and `nextPageToken` when more results exist. To read the next page, call the action again with the same filters and `pageToken` set to that value.

### Audit events [google-workspace-admin-audit]

`listActivities`
:   List audit events of one application, optionally narrowed to one user, actor IP address, event name, event-parameter filter, or time range. Returns `items` and `nextPageToken`.
    - `applicationName` (required): The application, for example `login`, `admin`, `token`, `user_accounts`, `drive`, `mobile`, or `saml`. Also accepted (every application of the Google Reports API, lowercase as listed): `access_transparency`, `calendar`, `chat`, `gcp`, `gmail`, `gplus`, `groups`, `groups_enterprise`, `jamboard`, `meet`, `rules`, `context_aware_access`, `chrome`, `data_studio`, `keep`, `vault`, `gemini_in_workspace_apps`, `classroom`, `assignments`, `cloud_search`, `tasks`, `data_migration`, `meet_hardware`, `directory_sync`, `ldap`, `profile`, `access_evaluation`, `admin_data_action`, `contacts`, `takeout`, `graduation`, `voice`, `chrome_sync`, `workspace_studio`, and `gemini_notebook`.
    - `userKey` (optional): The primary email or user ID of one user. Defaults to `all`.
    - `startTime`, `endTime` (optional): The time range in RFC 3339 format, for example `2026-11-01T00:00:00Z`. For `gmail`, both are required and can be at most 30 days apart.
    - `eventName` (optional): An event name, for example `login_failure`.
    - `filters` (optional): Comma-separated event-parameter conditions with `==`, `<>`, `<`, `<=`, `>`, or `>=`, for example `login_type==exchange`. Each parameter can appear once.
    - `actorIpAddress` (optional): The IPv4 or IPv6 address of the user who performed the action.
    - `maxResults` (optional): Page size, 1–50. Defaults to 25.
    - `pageToken` (optional): `nextPageToken` from the previous page.

### Users [google-workspace-admin-users]

`listUsers`
:   Search directory users. Returns `nextPageToken` and `users`, each with `id`, `primaryEmail`, `fullName`, `suspended`, `suspensionReason`, `archived`, `orgUnitPath`, `isAdmin`, `isDelegatedAdmin`, `isEnrolledIn2Sv`, `isEnforcedIn2Sv`, `lastLoginTime`, and `creationTime`.
    - `customer` (optional): The customer ID, or `my_customer`. Used when `domain` isn't set.
    - `domain` (optional): Only users of this domain.
    - `query` (optional): A user search query, for example `isSuspended=true` or `orgUnitPath=/Sales`. `lastLoginTime` isn't a search field, and Google rejects a query that uses it with HTTP 400. To find users by last sign-in, filter the returned `lastLoginTime` values.
    - `orderBy` (optional): `email`, `familyName`, or `givenName`.
    - `maxResults` (optional): Page size, 1–100. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

`getUser`
:   Get the full directory record of one user, including suspension status and reason, organizational unit, 2-Step Verification enrollment and enforcement, last sign-in time, admin flags, and recovery email and phone.
    - `userKey` (required): The user.
    - `projection` (optional): `basic` (default) or `full`. `full` adds custom schema fields.
    - `viewType` (optional): `admin_view` (default) or `domain_public`.

`suspendUser`
:   Suspend a user account so it can no longer sign in. A user who is already suspended stays suspended, and the call succeeds. Returns `id`, `primaryEmail`, `suspended`, and `suspensionReason`.
    - `userKey` (required): The user.

`unsuspendUser`
:   Restore a suspended user account so it can sign in again. A user who isn't suspended stays active, and the call succeeds. Returns `id`, `primaryEmail`, and `suspended`.
    - `userKey` (required): The user.

`signOutUser`
:   Sign a user out of all web and device sessions. The account stays active, so the user can sign in again. To block that, suspend the account. The call also succeeds when the user has no active session. Returns `userKey` and `signedOut: true`.
    - `userKey` (required): The user.

`updateUser`
:   Update selected fields of a user. Only the fields you set change. Set at least one. Returns `id`, `primaryEmail`, `orgUnitPath`, `changePasswordAtNextLogin`, `recoveryEmail`, `recoveryPhone`, and `updatedFields`. A field that is empty or that Google's response leaves out is `null`. `updatedFields` lists the fields the connector sent.
    - `userKey` (required): The user.
    - `orgUnitPath` (optional): The full organizational unit path, starting with `/`, for example `/Quarantine`.
    - `changePasswordAtNextLogin` (optional): Whether the user must change the password at the next sign-in.
    - `recoveryEmail` (optional): The recovery email address, or `null` to remove the current one, for example a recovery address that an attacker added.
    - `recoveryPhone` (optional): The recovery phone in E.164 format, for example `+16505550100`, or `null` to remove it.

### Account security [google-workspace-admin-security]

`listUserTokens`
:   List the third-party apps a user granted OAuth access to. Returns `items`, each including `clientId`, `displayText`, and `scopes`.
    - `userKey` (required): The user.

`revokeUserToken`
:   Revoke a user's OAuth grant for one app, cutting that app's access to the account. Returns `userKey`, `clientId`, and `status: revoked`. Google also accepts a client ID that the user never granted, so `revoked` doesn't prove that a grant existed. To check, call `listUserTokens` before revoking.
    - `userKey` (required): The user.
    - `clientId` (required): The app's OAuth client ID, from `listUserTokens`.

`listAppPasswords`
:   List a user's app passwords. Returns `items`, each including `codeId`, `name`, `creationTime`, and `lastTimeUsed`.
    - `userKey` (required): The user.

`revokeAppPasswords`
:   Delete one app password, so apps that use it can no longer sign in. Returns `userKey`, `codeId`, and `status: revoked`. Google rejects a code ID that the user doesn't have with HTTP 400.
    - `userKey` (required): The user.
    - `codeId` (required): The app password's code ID, from `listAppPasswords`.

`listVerificationCodes`
:   Count the 2-Step Verification backup codes that are valid for a user. Returns `count` and one entry with `userId` per code. The action never returns the code values.
    - `userKey` (required): The user.

`invalidateVerificationCodes`
:   Invalidate all current 2-Step Verification backup codes of a user, for example when they might be exposed. The user needs new codes afterward. Returns `userKey`, `invalidated: true`, and `status: invalidated`. Google rejects the call with HTTP 400 when the user has no valid codes left, for example on a repeat call.
    - `userKey` (required): The user.

### Groups [google-workspace-admin-groups]

`listGroups`
:   List groups of the account or of one domain, or only the groups a user belongs to. Returns `nextPageToken` and `groups`, each including `id`, `email`, `name`, `description`, and `directMembersCount`.
    - `userKey` (optional): Only the groups this user is a member of, given as the email or user ID. Can't be combined with `customer` or `query`.
    - `customer` (optional): The customer ID, or `my_customer`. Used when neither `userKey` nor `domain` is set.
    - `domain` (optional): Only groups of this domain.
    - `query` (optional): A group search query, for example `email:admins*`. Can't be combined with `userKey`.
    - `maxResults` (optional): Page size, 1–100. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

`listGroupMembers`
:   List members of a group. Returns `members`, each including `email`, `role`, `type`, and `status`, and `nextPageToken`.
    - `groupKey` (required): The group.
    - `roles` (optional): Only members with these roles: `OWNER`, `MANAGER`, `MEMBER`.
    - `includeDerivedMembership` (optional): Include members of nested groups. Defaults to `false`.
    - `maxResults` (optional): Page size, 1–200. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

`addGroupMember`
:   Add a user or group to a group. Returns `groupKey`, `email`, `role`, `requestedRole`, `id`, `type`, and `status`: `added`, or `alreadyMember` when the email is already a member. An existing member keeps their role, so `requestedRole` isn't applied, and `id`, `role`, and `type` are then `null`. To read the current role, use `listGroupMembers`.
    - `groupKey` (required): The group.
    - `email` (required): The email of the user or group to add.
    - `role` (optional): `MEMBER` (default), `MANAGER`, or `OWNER`.

`removeGroupMember`
:   Remove a user or group from a group. Returns `groupKey`, `memberKey`, and `status: removed`.
    - `groupKey` (required): The group.
    - `memberKey` (required): The email, alias, or ID of the member to remove.

### Admin roles [google-workspace-admin-roles]

`listRoleAssignments`
:   List admin role assignments, optionally for one user or one role. Returns `nextPageToken` and `items`, each including `roleAssignmentId`, `roleId`, `assignedTo`, `assigneeType`, `scopeType`, and `orgUnitId`. To get the name of a `roleId`, use `listRoles`.
    - `customer` (optional): The customer ID, or `my_customer` (default).
    - `userKey` (optional): Only the assignments of this user or group: the primary email, an alias email, or the user or group ID. Can't be combined with `roleId`.
    - `roleId` (optional): Only the assignments of this numeric role ID. Can't be combined with `userKey`.
    - `includeIndirectRoleAssignments` (optional): Include roles held through groups. Requires `userKey`.
    - `maxResults` (optional): Page size, 1–200. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

`listRoles`
:   List the admin roles of the account, for example to find which `roleId` values from `listRoleAssignments` are super admin roles. Returns `nextPageToken` and `items`, each with `roleId`, `roleName`, `roleDescription`, `isSuperAdminRole`, and `isSystemRole`. The privileges of each role aren't returned.
    - `customer` (optional): The customer ID, or `my_customer` (default).
    - `maxResults` (optional): Page size, 1–100. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

### Mobile devices [google-workspace-admin-devices]

`listMobileDevices`
:   List managed mobile devices. Returns `nextPageToken` and `mobiledevices`, each with `resourceId`, `deviceId`, `email`, `name`, `model`, `os`, `type`, `status`, `lastSync`, and `firstSync`.
    - `customerId` (optional): The customer ID, or `my_customer` (default).
    - `query` (optional): A mobile device search query, for example `email:user@example.com`.
    - `orderBy` (optional): `deviceId`, `email`, `lastSync`, `model`, `name`, `os`, `status`, or `type`.
    - `sortOrder` (optional): `ASCENDING` or `DESCENDING`. Requires `orderBy`.
    - `maxResults` (optional): Page size, 1–100. Defaults to 100.
    - `pageToken` (optional): `nextPageToken` from the previous page.

`actionMobileDevice`
:   Apply an action to a managed mobile device. A wipe can't be undone. To unblock a blocked device, approve it in the Google Admin console. Returns `resourceId`, `action`, and `status: requested`. Google answers a `resourceId` that isn't a managed device of the account with HTTP 500. In that case, check the `resourceId` with `listMobileDevices`.
    - `customerId` (optional): The customer ID, or `my_customer` (default).
    - `resourceId` (required): The device's `resourceId`, from `listMobileDevices`.
    - `action` (required): `block`, `wipe`, or `account_wipe`. `wipe` erases the whole device and `account_wipe` removes the work account from it. Neither can be undone.

## Usage notes [google-workspace-admin-usage-notes]

- The connector sends every request to `https://admin.googleapis.com` and doesn't retry failed calls itself. With OAuth 2.0 authentication, {{kib}} refreshes an expired access token and repeats the request once. An error includes the HTTP status and Google's message.
- Google returns HTTP 503 instead of HTTP 400 for a malformed or outdated `pageToken`. Pass the `nextPageToken` of the previous page of the same request.
- After a server error or a timeout, a change might already be applied, so read the current state before you run an action that changes data again.
- Each request times out after 30 seconds, or after the {{kib}} actions timeout when that is shorter.
- Actions that change data reject unknown input fields, so a mistyped field fails instead of being ignored.
- A response larger than `xpack.actions.maxResponseContentLength` (1 MB by default) fails. Request a smaller page with `maxResults`, narrow the query, or raise the setting.
