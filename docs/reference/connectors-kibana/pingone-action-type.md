---
navigation_title: "PingOne"
type: reference
description: "Look up PingOne users, sessions, group memberships, MFA devices, and audit activity."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# PingOne connector [pingone-action-type]

Use the PingOne connector to look up a user and review the user's sessions, group memberships, and multi-factor authentication (MFA) devices, and to search the audit log of a PingOne environment. Actions that change data can disable or enable a user, end sessions, and force a password change. They can also unlock a user, change group membership, and delete an MFA device. The connector uses the PingOne Platform API (v1) of your environment's region.

::::{note}
This connector is currently available in **Agent Builder** only. Agents can only read data. Actions that change data in PingOne are marked _(API only)_. Agents can't use them yet, but you can run them with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. This limit applies to agents only: a {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the API-only ones, if the worker application has write permissions. To keep the API-only actions from running, limit the actions enabled on the connector to the read actions, and for a connector that only agents should use, also give its worker application read-only roles.
::::

## Create connectors in {{kib}} [define-pingone-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [pingone-api-credentials]

The connector signs in as a PingOne worker application with the OAuth 2.0 client credentials grant.

1. Sign in to the PingOne admin console and open the environment whose users the connector manages.
2. Go to **Applications** → **Applications** and add an application of type **Worker**.
3. On the application's **Configuration** tab, set **Token Endpoint Authentication Method** to **Client Secret Basic**.
4. On the **Roles** tab, grant a role that holds the permissions of the actions you plan to use, scoped to this environment or to the populations of the users the connector manages. [Required permissions](#pingone-permissions) lists the permission of each action. A worker application without a role can't get an access token.
5. Enable the application.
6. Copy the **Client ID**, the **Client Secret**, the **Environment ID**, and the token endpoint (`https://auth.pingone.<region>/<environment ID>/as/token`) into the connector.

### Connector configuration [pingone-connector-configuration]

PingOne connectors have the following configuration properties:

Region API URL
:   The PingOne Platform API address of your region, from the following table, without `/v1`. The default is North America. The URL must use `https` and contain only the host: no path, query string, or fragment. The connector accepts `http` only for `localhost`, `127.0.0.1`, and `[::1]`. For the regional addresses, see [PingOne API requests](https://developer.pingidentity.com/pingone-api/foundations/conventions/pingone-api-requests.html).

| Region | API address | Token host |
| --- | --- | --- |
| North America | `https://api.pingone.com` (default) | `auth.pingone.com` |
| Canada | `https://api.pingone.ca` | `auth.pingone.ca` |
| European Union | `https://api.pingone.eu` | `auth.pingone.eu` |
| Australia | `https://api.pingone.com.au` | `auth.pingone.com.au` |
| Singapore | `https://api.pingone.sg` | `auth.pingone.sg` |
| Asia-Pacific | `https://api.pingone.asia` | `auth.pingone.asia` |

Environment ID
:   The ID (a universally unique identifier, UUID) of the PingOne environment whose users the connector manages. This is usually the environment of the worker application. It can differ when the application's role is assigned at the organization level or in another environment.

Token URL
:   The token endpoint of the environment where the worker application lives, for example `https://auth.pingone.com/<environment ID>/as/token`. Use the token host of your region from the table. The URL must use `https` (`http` only for `localhost`, `127.0.0.1`, and `[::1]`), and must end in `/as/token`.

Client ID
:   The client ID of the PingOne worker application.

Client secret
:   The client secret of the same worker application. The connector sends the client ID and secret with HTTP Basic authentication to the token URL and requests no scope: the application's role assignments decide what it may do.

### Connector networking configuration [pingone-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The hosts of the API address and of the token URL must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [pingone-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test gets an access token and reads one user of the environment. It confirms the token URL, the client credentials, the region API URL, the environment ID, and the `dir:read:user` permission. A 403 means the application's role is missing, or is scoped to another environment or population.

## Connector actions [pingone-connector-actions]

The PingOne connector exposes the following actions:

`getUser`
:   Looks up one user by exactly one of `userId`, `username`, or `email` (exact match). A `username` or `email` that matches no user fails with a not found error, and one that matches more than one user fails and asks for the `userId`.

    Returns:

    * `id`, `username`, `email`, `enabled`, `mfaEnabled`, and `population.id`.
    * `lifecycle.status`, `account.status` (`OK` or `LOCKED`), and `account.canAuthenticate`.
    * The password state in `credentialState.status` (`OK`, `NO_PASSWORD`, `PASSWORD_EXPIRED`, `PASSWORD_LOCKED_OUT`, `MUST_CHANGE_PASSWORD`, or `EXTERNAL`) with `credentialState.lastChangedAt`. The password state is a state only. No password is ever read. When the worker application may not read the password state, the profile is still returned with `credentialState: null` and the reason in `credentialStateError`.

`disableUser` _(API only)_
:   Disables a user so the user can no longer sign on, and returns `userId` and `enabled`. It does not end existing sessions: use `revokeUserSessions`. Run `unlockUser` and `forcePasswordChange` before disabling, because PingOne refuses both for a disabled user. Disabling a user who is already disabled succeeds. Undo with `enableUser`.

`enableUser` _(API only)_
:   Enables a user so the user can sign on again, for example after a false positive, and returns `userId` and `enabled`. It does not change an account lock or the password state. Enabling a user who is already enabled succeeds.

`listUserSessions`
:   Lists the sessions PingOne holds for a user, newest first, expired sessions included. PingOne documents at most 10 sessions per user. Each session has its `id`, `createdAt`, `activeAt`, `lastSignOn` with the sign-on time and IP address, and the `browser`, `device`, and `location` that PingOne recorded. Returns `userId`, `count`, and `sessions`.

`revokeUserSessions` _(API only)_
:   Ends every session PingOne holds for a user. PingOne has no single call for this: the connector lists the user's sessions and deletes them one by one, in list order. Returns `sessionsFound`, `deletedCount`, `deletedSessionIds`, and `alreadyGoneSessionIds` (sessions that ended between the list and the delete). A user with no sessions succeeds with `sessionsFound: 0`. Access and refresh tokens that applications already hold can stay valid after a session ends, so combine this action with `disableUser`. A sign-on after the list is not ended. Check with `listUserSessions`.

`forcePasswordChange` _(API only)_
:   Forces a user to set a new password at the next sign-on, and returns `userId` and the password `status`. The password state becomes `MUST_CHANGE_PASSWORD`, and the current password keeps working until the user changes it. It also clears a password lockout and resets the MFA lockout counter, but not an account lock. PingOne refuses it for a disabled user (`ACCOUNT_NOT_USABLE`).

`unlockUser` _(API only)_
:   Unlocks a user. `unlockType` is `password` (clears a password lockout after failed sign-ons), `account` (clears an account lock), or `both` (default: the password unlock, then the account unlock). Returns `operations`, one result per unlock with its HTTP status and PingOne error code, and `account.status` after an account unlock. With `both`, the account unlock runs even when the password unlock failed, and the action fails when either failed, with both results in the error. Unlocking does not enable a disabled user: PingOne refuses it (`ACCOUNT_NOT_USABLE`).

`getUserGroups`
:   Lists a user's group memberships: the group `id`, `name`, `isExternal`, and `type`. `DIRECT` memberships can be removed with `removeUserFromGroup`. `INDIRECT` ones come from the group's user filter. `limit` sets the page size, 1 to 1,000. Returns one page with `count`, `size`, and `next`.

`addUserToGroup` _(API only)_
:   Adds a user to a group as a direct member, for example a quarantine group, and returns `userId` and the membership `id`, `name`, and `type`. The user also gets the roles and access that the group carries. The group must be in the user's population or environment-wide. PingOne refuses access-request groups, external groups that aren't provisioned, and groups with more than 10,000 direct members. Undo with `removeUserFromGroup`.

`removeUserFromGroup` _(API only)_
:   Removes a user's direct membership of a group, and returns `userId`, `groupId`, and `removed`. An `INDIRECT` membership can't be removed this way. PingOne's error is returned unchanged. Undo with `addUserToGroup`.

`listMfaDevices`
:   Lists a user's MFA devices to spot a rogue enrollment: `id`, `type` (for example `SMS`, `EMAIL`, `TOTP`, `MOBILE`, or `FIDO2`), `status` (`ACTIVE` or `ACTIVATION_REQUIRED`), `block.status`, `lock.status`, `nickname`, `displayName`, the phone number or email, and dates. Remembered browsers are returned in `accessingDevices`. `limit` requests a page size and must be a positive integer. PingOne may not apply it, so a page can hold more devices than requested. Returns one page with `count`, `size`, and `next`.

`deleteMfaDevice` _(API only)_
:   Deletes one MFA device of a user, for example a rogue device, and returns `userId`, `deviceId`, and `deleted`. A deleted device can't be restored: the user must enroll it again. Deleting the user's only device can leave the user without that factor. Get the device ID from `listMfaDevices`.

`searchAuditActivities`
:   Searches the audit log of the environment between `startTime` (inclusive) and `endTime` (exclusive), both ISO 8601 date-times with a time zone and at most three fractional digits (milliseconds), which the connector converts to UTC. Only data in PingOne's activity store is searched. A 400 error that asks to narrow the time range means the range is too large.

    * Narrow the search with at most one of `actorUserId` (the user who acted), `resourceId` (the user or object acted on), or `actionType` (for example `USER.ACCESS_ALLOWED`). PingOne accepts one of these filters per search, so to see both what a user did and what was done to the user, run two searches.
    * `limit` requests a page size and must be a positive integer. PingOne may not apply it, and a page holds up to 100 activities by default.
    * Returns one page of `activities` with `id`, `recordedAt`, `correlationId`, `action`, `actors`, `resources`, and `result`, and `next`.

### Behavior of the actions [pingone-action-behavior]

* **Pagination.** `getUserGroups`, `listMfaDevices`, and `searchAuditActivities` read one page per call and return PingOne's next link in `next`, or `null` on the last page.
  * Pass the link back as `nextLink` to read the following page. Give `nextLink` without `limit` (it already carries the page size), and for `searchAuditActivities` give `nextLink` alone (it already carries the search).
  * The connector accepts a `nextLink` only when it points to the configured PingOne API address and the path of the same action, carries a cursor, and holds no parameter other than `cursor`, `limit`, and `expand`. It does not check who issued the link.
  * When PingOne answers with the same link that was just read, `next` is `null`.
  * `listUserSessions` isn't paged: PingOne documents at most 10 sessions per user.
* **Identifiers.** `userId`, `groupId`, `deviceId`, `actorUserId`, and `resourceId` must be UUIDs. `actionType` must contain only uppercase letters, digits, `_`, and `.`. Values are trimmed first, and a blank value is rejected. All actions reject unknown input fields.
* **Repeated changes.** Disabling a disabled user and enabling an enabled user succeed. For unlocking a user who isn't locked, adding an existing member, removing a non-member, and deleting a device that is already gone, PingOne documents no specific answer: the connector returns PingOne's answer unchanged.
* **Errors.** A failed request is thrown once with PingOne's error code and message. The response of [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) gives the HTTP status in `error_meta.statusCode` and, when PingOne sends a `Retry-After` header on a 429 rate-limit answer, the time to retry in `retry`. The response headers themselves are not returned. The caller decides when to try again.
  * The connector does not retry.
  * A write that fails with a 5xx error or a timeout may already have been applied, so check before repeating it.
  * These answers with an unexpected shape fail the action instead of being read as a result: a session list that isn't a list (`revokeUserSessions` and `listUserSessions`), an answer to `disableUser` or `enableUser` other than 204 that holds no `enabled` value, and a next link that can't be passed back as `nextLink`.
  * The other read actions read an answer they don't recognize as no data, for example an empty list. `disableUser` and `enableUser` report the `enabled` value that PingOne returns, so check `enabled` in the result. The other write actions report success for any successful HTTP status without checking the body, so read the result back when you need to be sure. For a removal, use `getUserGroups` or `listMfaDevices`: they return one page at a time and read an unrecognized answer as an empty list, so follow `next` until it is `null` and check every page before you treat a missing group or device as proof. If the read-back is inconclusive, check in PingOne directly.
  * The connector does not follow redirects on calls to the PingOne Platform API: an HTTP 3xx answer fails the action with its status, and nothing is sent to the redirect location. The access token request is made by {{kib}}'s shared connector authentication and follows the {{kib}} host and redirect policy instead.
  * A 401 `ACCESS_FAILED` answer on a group membership change means PingOne doesn't allow the change for the acting identity, not that the token expired.
* **Limits.** Every request to the PingOne Platform API times out on its own after 60 seconds, or sooner when the {{kib}} response timeout (`xpack.actions.responseTimeout`) is lower. The access token request follows {{kib}}'s own settings.
  * Actions that send several requests (`getUser` with a lookup and the password state read, `revokeUserSessions`, and `unlockUser` with `both`) give each request its own timeout, so such an action can take longer than one request.
  * Responses follow the {{kib}} Actions response size limit (`xpack.actions.maxResponseContentLength`).

## Required permissions [pingone-permissions]

Each action needs the permissions in the following table in a role of the worker application, scoped to the environment or to the populations of the users the connector manages. A user outside the role's populations gets a 403 error.

| Action | Permissions |
| --- | --- |
| Connection test | `dir:read:user` |
| `getUser` | `dir:read:user`; `dir:read:userPassword` for the password state |
| `disableUser` | `dir:update:userEnabled` |
| `enableUser` | `dir:update:userEnabled` |
| `listUserSessions` | `authn:read:sessions` |
| `revokeUserSessions` | `authn:read:sessions` (the connector lists the sessions first) and `authn:delete:sessions` |
| `forcePasswordChange` | `dir:forceChange:userPassword` |
| `unlockUser` | `dir:unlock:userPassword` (password unlock) and `dir:unlock:userAccount` (account unlock) |
| `getUserGroups` | `dir:read:groupMembership` |
| `addUserToGroup` | `dir:create:groupMembership` |
| `removeUserFromGroup` | `dir:delete:groupMembership` |
| `listMfaDevices` | `mfa:read:device` |
| `deleteMfaDevice` | `mfa:delete:device` |
| `searchAuditActivities` | `audit_reporting:read:activity` |

## Usage notes [pingone-usage-notes]

* PingOne limits requests per license and per rate-limit group, shared by all environments of the license. The Audit API allows 10 requests per second, and PingOne advises against it for high-throughput use.
* A disabled user can't be unlocked or forced to change the password, so run `forcePasswordChange` or `unlockUser` before `disableUser` when you need both. Unlocking is a recovery step, not containment: unlocking an enabled account restores sign-in. For containment, run `disableUser` and `revokeUserSessions`.
* An administrator can't change its own membership of a group that carries administrator roles.
* Changing a user's population removes the user from the groups of the old population.
