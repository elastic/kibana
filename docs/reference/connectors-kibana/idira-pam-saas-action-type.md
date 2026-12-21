---
navigation_title: "Idira PAM SaaS"
type: reference
description: "Use the Idira PAM SaaS (formerly CyberArk) connector to find privileged accounts and rotate, reconcile, or verify their credentials."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Idira PAM SaaS connector [idira-pam-saas-action-type]

The connector for Idira PAM SaaS (formerly CyberArk Privilege Cloud) uses the Privilege Cloud REST API so workflows and AI agents in **Agent Builder** can respond to a privileged-access incident without opening the Privilege Cloud portal. They can:

- Find privileged accounts and enrich an alert with their details and audit activity.
- Have the Central Policy Manager (CPM) rotate, reconcile, or verify a credential.
- Review who has access to a safe.
- Find live privileged sessions and their recordings, and suspend, resume, or end a live session.

You can use this connector in **Agent Builder** and **Workflows**.

`setAccountPassword`, `addAccount`, `updateAccount`, `addSafeMember`, `removeSafeMember`, `disableUser`, `enableUser`, `terminateSession`, `suspendSession`, and `resumeSession` aren't exposed to agents, because they change access or carry a credential that the caller chooses. You can run them as workflow steps or through the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

The connector doesn't support self-hosted Privileged Access Manager or Endpoint Privilege Manager. Identity directory administration isn't supported either: to lock, disable, or sign out a user in the Identity directory, use the Idira Identity Security Platform connector.

## Prerequisites [idira-pam-saas-prerequisites]

To use this connector, you need an Enterprise license in {{kib}}.

## Create connectors in {{kib}} [define-idira-pam-saas-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [idira-pam-saas-api-credentials]

The connector uses a service user that is an OAuth confidential client. To create one:

1. In Identity Administration, select **Core Services** → **Users** and add a user, for example `kibana-svc`.
2. Select **Is OAuth confidential client** and **Is service user**.
3. In the **Password** field, enter a strong password. The user name is the client ID and the password is the client secret.
4. Add the user to a role that gives it access to Privilege Cloud, for example **Privilege Cloud Users**. To use `disableUser` and `enableUser`, the role also needs the vault authorization to manage users. To use `listUsers` and `getVaultUser`, it needs the **Audit users** vault authorization.
5. In Privilege Cloud, add the user as a member of each safe the connector acts on, with the safe permissions listed in [Required permissions](#idira-pam-saas-required-permissions).
6. Note your identity tenant ID, shown in the identity tenant URL (`https://your-tenant-id.id.cyberark.cloud`), and your Privilege Cloud URL.

#### Required permissions [idira-pam-saas-required-permissions]

Privilege Cloud sets permissions per safe, so an action can succeed on one safe and fail with HTTP 403 on another. Add the service user as a member of each safe the connector acts on, with the permissions of the actions you use:

| Safe permission | Required for |
| --- | --- |
| List accounts | `listAccounts`, `getAccountDetails` |
| View audit log | `getAccountActivity` |
| Initiate CPM account management operations | `changeAccountPassword`, `reconcileAccountCredentials`, `verifyAccountCredentials`, `setAccountPassword` |
| Specify next account content | `setAccountPassword` |
| Add accounts | `addAccount` |
| Update account properties | `addAccount` (when it sets properties), `updateAccount` |
| Rename accounts | `updateAccount` (when it changes the name) |
| View Safe members | `listSafeMembers` |
| Manage Safe members | `addSafeMember`, `removeSafeMember` |

`disableUser` and `enableUser` need the vault authorization to manage users rather than a safe permission. `listUsers` and `getVaultUser` need the **Audit users** vault authorization. `listLiveSessions` and `listRecordings` return only the sessions the service user is allowed to see.

`terminateSession`, `suspendSession`, and `resumeSession` need the **AllowPSMNotifications** setting set to **Yes**, and the service user, or one of its groups, listed in the Live Sessions Monitoring Settings: under **Terminating Live Sessions Users and Groups** for `terminateSession`, and under **Suspending Live Sessions Users and Groups** for `suspendSession` and `resumeSession`. `CanTerminate` and `CanSuspend` in the result of `listLiveSessions` show whether the service user can act on each session.

On tenants that manage users in Identity Administration, the vault Users API can't change an Identity-managed user. For that user, `disableUser` and `enableUser` return HTTP 403 or 404.

### Connector configuration [idira-pam-saas-connector-configuration]

Idira PAM SaaS connectors have the following configuration properties:

Privilege Cloud URL
:   Your tenant's Privilege Cloud address, for example `https://your-subdomain.privilegecloud.cyberark.cloud`. Tenants that haven't moved to Shared Services use `https://your-subdomain.privilegecloud.cyberark.com`. The connector adds `/PasswordVault/API` itself; a URL that already ends with `/PasswordVault` or `/PasswordVault/API` also works. The URL must be an `https` address on `privilegecloud.cyberark.cloud` or `privilegecloud.cyberark.com`, and can't contain a query string (`?`) or a fragment (`#`).

Token URL
:   Your identity tenant's platform token endpoint, `https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken`. Replace `your-tenant-id` with your identity tenant ID. The URL must be an `https` address on `id.cyberark.cloud`. You can't save the connector with any other token URL, because {{kib}} sends the client secret to it.

Client ID
:   The user name of the service user, for example `kibana-svc@cyberark.cloud.12345`.

Client secret
:   The service user's password.

### Connector networking configuration [idira-pam-saas-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [idira-pam-saas-action-configuration]

**Test connector** requests a token from the identity tenant and lists at most one account. It checks the token URL, the client credentials, the Privilege Cloud URL, and API access. The test fails when the Privilege Cloud URL answers with something other than an accounts list, such as an HTML sign-in page or an empty body, and the error quotes what came back.

## Connector actions [idira-pam-saas-connector-actions]

Account IDs look like `12_3` and come from `listAccounts`. Safe names come from the `safeName` field of an account.

### Accounts [idira-pam-saas-accounts]

`listAccounts`
:   Search privileged accounts. Returns one page: the accounts in `value` (each with `id`, `name`, `address`, `userName`, `platformId`, `safeName`, `secretType`, and `secretManagement`), the number of matching accounts in `count`, and `nextOffset` when another page follows. Only accounts in safes where the service user has the List accounts permission are returned; accounts in other safes are left out without an error.
    - `search` (optional): Space-separated keywords matched against account name, address, user name, and platform, for example `svc-backup 192.0.2.5` or `UnixSSH`.
    - `searchType` (optional): `contains` (default) or `startswith`.
    - `safeName` (optional): Only accounts in this safe.
    - `filter` (optional): A filter expression. PAM SaaS accepts only `safeName eq <name>` and `modificationTime gte <Unix seconds>`, for example `modificationTime gte 1700000000`. To match a user name, an address, or a platform, use `search`. The connector joins `safeName` to the filter with `AND`.
    - `savedFilter` (optional): A saved filter: `Regular`, `Recently`, `New`, `Link`, `Deleted`, `PolicyFailures`, `AccessedByUsers`, `ModifiedByUsers`, `ModifiedByCPM`, `DisabledPasswordByUser`, `DisabledPasswordByCPM`, `ScheduledForChange`, `ScheduledForVerify`, `ScheduledForReconcile`, `SuccessfullyReconciled`, `FailedChange`, `FailedVerify`, `FailedReconcile`, `LockedOrNew`, `Locked` (only accounts locked by the service user), or `Favorites`. Can be combined with the other search and filter parameters.
    - `sort` (optional): Property and direction, for example `userName asc`.
    - `offset` (optional): Index of the first result. To read the next page, pass `nextOffset` from the previous result. Defaults to 0.
    - `limit` (optional): Page size, 1–1,000. Defaults to 50.

`getAccountDetails`
:   Get one account by ID: `safeName`, `platformId`, `address`, `userName`, `secretType`, `createdTime`, `platformAccountProperties`, and `secretManagement` with `automaticManagementEnabled`, `manualManagementReason`, `status`, `lastModifiedTime`, `lastReconciledTime`, and `lastVerifiedTime`. The record never contains the credential.
    - `accountId` (required): The account ID, for example `12_3`.

`getAccountActivity`
:   Get the newest audit activity of an account. The endpoint has no paging, so you can read only the `limit` newest activities. Returns up to `limit` entries in `Activities`, newest first by `Date`. Each entry has `Date`, `User`, `Action`, `ActionID`, `ClientID`, `MoreInfo`, `Reason`, and `Alert`. `Date` comes as Privilege Cloud sends it, in epoch seconds or as a UTC date-time. The result also has `total`, the number of activities Privilege Cloud reports, and `truncated`, which is `true` when older activities were left out. `newestFirst` is `false` when a `Date` couldn't be read, and the activities then keep the Privilege Cloud order.
    - `accountId` (required): The account ID.
    - `limit` (optional): The most activities to return, from 1 to 1000. Defaults to 100.

`addAccount` _(Not exposed to agents)_
:   Add a privileged account to a safe. Returns the new account's `id`, `name`, `address`, `userName`, `platformId`, `safeName`, `secretType`, `platformAccountProperties`, `secretManagement`, and `createdTime`. The connector doesn't send a credential: to set one, have the CPM reconcile the account with `reconcileAccountCredentials` when its platform has a reconcile account. When the account is already in the safe, the action fails with HTTP 409.
    - `safeName` (required): The safe, at most 28 characters. Safe names can't contain `\ / : * < > " . | ? % & +`.
    - `platformId` (required): The platform that manages the account.
    - `address` (optional): The target address, for example `192.0.2.5`.
    - `userName` (optional): The account's user name on the target.
    - `name` (optional): The account name in the vault. The vault generates a name when you omit it.
    - `platformAccountProperties` (optional): Platform properties as string values, for example `{"LogonDomain": "corp"}`.
    - `secretManagement` (optional): `automaticManagementEnabled` and `manualManagementReason`.

`updateAccount` _(Not exposed to agents)_
:   Replace stored properties of an account with JSON Patch `replace` operations. Properties that the operations don't name keep their values. The credential doesn't change. Returns the updated account. Changing the name can give the account a new `id`: use the `id` in the result for later calls.
    - `accountId` (required): The account ID.
    - `operations` (required): 1–50 operations (a limit of the connector), each like `{"op": "replace", "path": "/address", "value": "192.0.2.6"}`. The `path` is `/address`, `/name`, `/platformId`, `/userName`, or `/platformAccountProperties/` followed by a property name.

### Credential management [idira-pam-saas-credentials]

The CPM runs these operations in the background. Each action returns `accountId` and `queued: true` after the CPM accepts the request. To check the outcome, call `getAccountDetails` until the matching timestamp in `secretManagement` is later than its value before the call, then read `secretManagement.status`: `succeeded` or `failed` (`inProcess` while the CPM works).

`changeAccountPassword`
:   Change the credential to a new random value on the target system and in the vault. Only this account changes unless `changeEntireGroup` is `true`. Accounts in an account group share one credential: to contain a compromised credential of a grouped account, set `changeEntireGroup` to `true`, or the other accounts in the group keep the old value. When the operation completes, `lastModifiedTime` updates.
    - `accountId` (required): The account ID.
    - `changeEntireGroup` (optional): Only matters for an account in an account group. Defaults to `false`, which changes only this account, even though Privilege Cloud itself defaults to `true`. Set `true` to change every account in the group.

`reconcileAccountCredentials`
:   Reconcile the account with the platform's reconcile account, so the target system and the vault match again after someone changes the credential outside Privilege Cloud. When the operation completes, `lastReconciledTime` updates.
    - `accountId` (required): The account ID.

`verifyAccountCredentials`
:   Check that the vaulted credential still works on the target system. No credential changes, but a failed check marks the account as failed. When the operation completes, `lastVerifiedTime` updates.
    - `accountId` (required): The account ID.

`setAccountPassword` _(Not exposed to agents)_
:   Change the credential to a value you supply. Take the password from a secret source, such as a secrets manager, never from alert data or chat. The connector passes it straight to Privilege Cloud: it never logs or returns it, and removes it from error messages. When you run the action with the Run a connector API, {{kib}} doesn't keep a copy of the input. In a workflow, the step's input, including `newCredentials`, is stored with the workflow execution, so use `changeAccountPassword` in workflows unless a known value is required.
    - `accountId` (required): The account ID.
    - `newCredentials` (required): The new password, at most 128 characters, meeting the platform's password policy.
    - `changeImmediately` (optional): `true` changes the password immediately; `false` changes it at the next scheduled change.

### Safe members [idira-pam-saas-safe-members]

`listSafeMembers`
:   List the members of a safe with `memberName`, `memberType`, `memberId`, `permissions`, `membershipExpirationDate`, and `isPredefinedUser`. Returns one page, and `nextOffset` when another page follows.
    - `safeName` (required): The safe name.
    - `search` (optional): Member name keywords.
    - `filter` (optional): A filter expression, for example `memberType eq User`.
    - `sort` (optional): Property and direction, for example `memberName asc`.
    - `offset` (optional): Index of the first result. Defaults to 0.
    - `limit` (optional): Page size, 1–1,000 (a limit of the connector). Defaults to 25.

`addSafeMember` _(Not exposed to agents)_
:   Give an existing user, group, or role access to a safe. With `membershipExpirationDate`, Privilege Cloud removes the membership by itself at that time, which suits just-in-time access.

    Always returns `safeName`, `memberName`, `memberType`, `permissions`, `membershipExpirationDate`, `added`, and `alreadyMember`. For a new member, `added` is `true` and `alreadyMember` is `false`. The other values come from the member record that Privilege Cloud returns, or from the request when Privilege Cloud answers with an empty body. To read other fields of the record, such as `memberId`, use `listSafeMembers`.

    When the member is already in the safe, the connector doesn't change or read the membership, so you can run the action again without an error. It returns `added: false`, `alreadyMember: true`, and `null` for `permissions` and `membershipExpirationDate`. If the permissions matter, compare them with `listSafeMembers`.
    - `safeName` (required): The safe name.
    - `memberName` (required): The user, group, or role to add. Can't be `.` or `..`.
    - `memberType` (required): `User`, `Group`, or `Role`.
    - `permissions` (required): The permissions to grant, as Boolean values, for example `{"listAccounts": true, "useAccounts": true}`. The connector rejects unknown permission names.
    - `searchIn` (optional): Where to find the member. Defaults to `Vault`, for vault users. For Identity Administration users and groups, use the ID of the Identity directory; with `Vault`, adding an Identity user fails.
    - `membershipExpirationDate` (optional): When the membership ends, in epoch seconds. Must be in the future.

`removeSafeMember` _(Not exposed to agents)_
:   Remove a member and all of its permissions from a safe. Returns `safeName`, `memberName`, and `removed: true`. Fails with HTTP 404 when the member isn't in the safe or the safe doesn't exist.
    - `safeName` (required): The safe name.
    - `memberName` (required): The member name, as `listSafeMembers` returns it.

### Privileged sessions [idira-pam-saas-sessions]

Session IDs are the `SessionGuid` values that `listLiveSessions` returns. The session actions work on sessions through the session manager (PSM); sessions through PSM for SSH can't be ended, suspended, or resumed this way.

`listLiveSessions`
:   List the live privileged sessions. Returns one page: the sessions in `value`, as PAM SaaS returns them (for example with `SessionGuid`, `User`, `AccountUsername`, `AccountAddress`, `SafeName`, `Protocol`, `Start`, `RiskScore`, `CanTerminate`, and `CanSuspend`), the `Total` that PAM SaaS reports in `count`, and `nextOffset` when another page follows. To find the riskiest session first, set `sort` to `-RiskScore`. To act on a session's account, find its ID with `listAccounts` by searching for the account's user name and address.
    - `fromTime` (optional): Only sessions that started at or after this Unix time, in seconds.
    - `toTime` (optional): Only sessions that started at or before this Unix time, in seconds. Can't be earlier than `fromTime`.
    - `safeName` (optional): Only sessions that use an account in this safe.
    - `search` (optional): Keywords matched against session properties, such as the vault user, the account's user name, or the target address.
    - `activities` (optional): Only sessions with these recorded activities.
    - `sort` (optional): The property to sort by: `RiskScore`, `FileName`, `SafeName`, `FolderName`, `PSMVaultUserName`, `FromIP`, `RemoteMachine`, `Client`, `Protocol`, `AccountUserName`, `AccountAddress`, `AccountPlatformID`, `PSMStartTime`, or `TicketID`. Add a leading `-` to sort in descending order. When it's not set, PAM SaaS sorts by start time, newest first.
    - `offset` (optional): Index of the first result. To read the next page, pass `nextOffset` from the previous result. Defaults to 0.
    - `limit` (optional): Page size, 1–1,000. Defaults to 25.

`listRecordings`
:   List recorded sessions that have ended, to attach session evidence to an investigation. Returns one page: the recordings in `value`, as PAM SaaS returns them (for example with `SessionID`, `SessionGuid`, `User`, `AccountUsername`, `AccountAddress`, `SafeName`, `Start`, `End`, `Duration`, `RiskScore`, and `RecordingFiles` with the metadata of each recording file), `count`, and `nextOffset` when another page follows. It returns metadata only: the recording itself is a video stream, which you watch in the PAM SaaS portal.
    - `fromTime` (optional): Only sessions that started at or after this Unix time, in seconds.
    - `toTime` (optional): Only sessions that started at or before this Unix time, in seconds. Can't be earlier than `fromTime`.
    - `safeName` (optional): Only sessions that use an account in this safe.
    - `search` (optional): Keywords matched against session properties, such as the vault user, the account's user name, or the target address.
    - `activities` (optional): Only sessions with these recorded activities.
    - `sort` (optional): The property to sort by: `RiskScore`, `FileName`, `SafeName`, `FolderName`, `PSMVaultUserName`, `FromIP`, `RemoteMachine`, `Client`, `Protocol`, `AccountUserName`, `AccountAddress`, `AccountPlatformID`, `PSMStartTime`, or `TicketID`. Add a leading `-` to sort in descending order. When it's not set, PAM SaaS sorts by start time, newest first.
    - `offset` (optional): Index of the first result. To read the next page, pass `nextOffset` from the previous result. Defaults to 0.
    - `limit` (optional): Page size, 1–1,000. Defaults to 25.

`terminateSession` _(Not exposed to agents)_
:   End a live session. The user is disconnected from the target at once. Returns `sessionId`.
    - `sessionId` (required): The `SessionGuid` of the session.

`suspendSession` _(Not exposed to agents)_
:   Suspend a live session. The user stays connected but can't interact with the target until the session is resumed, so you can freeze a session for review before you decide whether to end it. Returns `sessionId`.
    - `sessionId` (required): The `SessionGuid` of the session.

`resumeSession` _(Not exposed to agents)_
:   Resume a suspended session, giving the user control of the target again. Returns `sessionId`.
    - `sessionId` (required): The `SessionGuid` of the session.

The security events API of Privileged Threat Analytics (PTA) is available only for self-hosted Privileged Access Manager, so the connector doesn't offer it. The audit events of the Identity Security Platform need separate Audit service credentials (a SIEM API key and a dedicated OAuth app), so the connector doesn't read them either. To find risky sessions, sort `listLiveSessions` or `listRecordings` by `-RiskScore`.

### Vault users [idira-pam-saas-vault-users]

The vault user actions take a numeric user ID. To find it from the user name that an alert carries, use `listUsers`. The `enabled` value in the result of `disableUser` and `enableUser` repeats what the action requested. To confirm the user's state, read the user with `getVaultUser`, or with `listUsers` and `extendedDetails` set to `true`.

`listUsers`
:   Find vault users. Returns `value` (every matching user as Privilege Cloud returns it, each with `id`, `username`, `source`, `userType`, `componentUser`, and `location`) and `count` (the `Total` that Privilege Cloud reports). The API doesn't page or filter by user type: it returns all matching users in one answer, so narrow the result with `search`. Covers vault users only, not Identity directory accounts. Needs the **Audit users** vault authorization.
    - `search` (optional): Keywords matched against the user name, first name, and last name, for example `jsmith`.
    - `sort` (optional): Up to three of `username`, `source`, `userType`, `location`, `lastname`, `firstname`, and `middlename`, separated by commas, each optionally followed by `asc` (default) or `desc`. For example, `lastname asc, firstname`.
    - `extendedDetails` (optional): `true` also returns each user's `enabled` and `suspended` state, `groupsMembership`, and, for LDAP users, `userDN`. Defaults to `false`.

`disableUser` _(Not exposed to agents)_
:   Disable a vault user, so the user can no longer sign in to the vault. This doesn't change the user's Identity directory account. Returns `userId` and `enabled: false`.
    - `userId` (required): The numeric vault user ID.

`enableUser` _(Not exposed to agents)_
:   Enable a disabled vault user. It doesn't clear a lockout after failed sign-ins. Returns `userId` and `enabled: true`.
    - `userId` (required): The numeric vault user ID.

`getVaultUser`
:   Get a vault user as Privilege Cloud returns it, with `id`, `username`, `source`, `userType`, `componentUser`, `location`, `vaultAuthorization`, `authenticationMethod`, and the user's state, such as `enableUser` and `suspended`. The connector adds `enabled`, which is `true` for an enabled user, `false` for a disabled one, and `null` when Privilege Cloud doesn't return the state. Use it to confirm `disableUser` (`enabled` is `false`) and `enableUser` (`enabled` is `true`). `suspended` is `true` after too many failed sign-ins. Needs the **Audit users** vault authorization.
    - `userId` (required): The numeric vault user ID.

## Usage notes [idira-pam-saas-usage-notes]

- When Privilege Cloud rate-limits a request (HTTP 429), the action fails with an error that gives the `Retry-After` wait when Privilege Cloud sends one. Run the action again after that wait. The connector doesn't retry any request.
- Each request times out after 30 seconds, or after the {{kib}} Actions timeout (`xpack.actions.responseTimeout`) when that's shorter.
- When a request that changes data times out, loses its connection, or gets HTTP 500 or higher, such as the intermittent HTTP 502 that Privilege Cloud's gateway can return, Privilege Cloud might have applied the change, and the connector doesn't retry it. To avoid queuing a rotation twice, check the current state before you run the action again. For example, use `getAccountDetails` after a credential operation, or `listSafeMembers` after a membership change.
- A response larger than the response size limit fails with an error that says so. In a workflow the limit is the step's `max-step-size`, otherwise `xpack.actions.maxResponseContentLength` (1 MB by default). Request a smaller page with `limit`, narrow the search, or raise the limit.
- An error keeps the HTTP status of the answer and adds Privilege Cloud's own message, for example `Request failed with status code 403: ...`. Privilege Cloud sets permissions per safe, so a 403 on one safe and not on another means the service user lacks the permission of the action on that safe: see [Required permissions](#idira-pam-saas-required-permissions).
- When Privilege Cloud answers with something an action doesn't expect, such as an HTML sign-in page, the action fails and the error quotes what came back. For `setAccountPassword`, which sends a secret, the error doesn't quote the answer. An empty list is a valid answer and returns no items.
- The connector removes leading and trailing spaces from text inputs such as `search`, `filter`, and `sort` before it checks them. A value of only spaces counts as not set.
