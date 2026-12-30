---
navigation_title: "Idira Identity Security Platform"
type: reference
description: "Use the Idira Identity Security Platform (formerly CyberArk Identity) connector to find users and contain a compromised identity: lock, disable, or sign out a user, and restrict sign-in with a role."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Idira Identity Security Platform connector [idira-identity-action-type]

The connector for the Idira Identity Security Platform (formerly CyberArk Identity) uses the Identity API so workflows and AI agents in **Agent Builder** can contain a compromised identity without opening the Identity Administration portal. They can:

- Find a user and read their state and lock state.
- Lock or disable an account, sign the user out of every session, and force a password change.
- Block future sign-ins by moving the user into a restricted role, and undo each of these once the user is cleared.
- List roles and the members of a role.

You can use this connector in **Agent Builder** and **Workflows**.

`closeUserSessions`, `disableUser`, `enableUser`, `lockUser`, `unlockUser`, `expirePassword`, `addUserToRole`, and `removeUserFromRole` aren't exposed to agents, because they cut or grant access. You can run them as workflow steps or through the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

The connector acts on users and roles in the Identity directory. It doesn't manage vaulted privileged accounts, credential rotation, or privileged sessions: use the Idira PAM SaaS connector for those. It doesn't support Idira Endpoint Privilege Manager.

## Prerequisites [idira-identity-prerequisites]

To use this connector, you need an Enterprise license in {{kib}}.

## Create connectors in {{kib}} [define-idira-identity-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [idira-identity-api-credentials]

The connector uses a service user that is an OAuth confidential client. To create one:

1. In Identity Administration, select **Core Services** → **Users** and add a user, for example `kibana-svc`.
2. Select **Is OAuth confidential client** and **Is service user**.
3. In the **Password** field, enter a strong password. The user name is the client ID and the password is the client secret.
4. Add the user to a role that has the **User Management** and **Role Management** administrative rights.
5. Note your Identity tenant ID, shown in the tenant URL (`https://your-tenant-id.id.cyberark.cloud`, or `https://your-tenant-id.my.idaptive.app` for older tenants).

An action fails with HTTP 403 or an `unauthorized` message when the service user lacks the right it needs: the user actions need **User Management**, and `addUserToRole`, `removeUserFromRole`, `listRoles`, and `listRoleMembers` need **Role Management**.

### Connector configuration [idira-identity-connector-configuration]

Idira Identity Security Platform connectors have the following configuration properties:

Token URL
:   Your Identity tenant's platform token endpoint, `https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken`. Replace `your-tenant-id` with your tenant ID. If your tenant URL is on `my.idaptive.app`, use `https://your-tenant-id.my.idaptive.app/oauth2/platformtoken`. The URL must be an `https` address on `id.cyberark.cloud` or `my.idaptive.app`, without a port or embedded credentials. You can't save the connector with an address on any other domain, because {{kib}} sends the client secret to it. {{kib}} doesn't check the path when you save, so use **Test connector** to verify the full URL. There is no separate tenant URL field. The connector sends every API call to the same tenant host.

Client ID
:   The user name of the service user, for example `kibana-svc@cyberark.cloud.12345`.

Client secret
:   The service user's password.

### Connector networking configuration [idira-identity-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add your tenant host to it, for example `your-tenant-id.id.cyberark.cloud` or `your-tenant-id.my.idaptive.app`. Without it, the connector test and every action fail.

### Test connectors [idira-identity-action-configuration]

**Test connector** requests a token and reads the service user's own record. It checks the token URL, the client credentials, and API access.

## Connector actions [idira-identity-connector-actions]

User IDs are UUIDs, such as `a3e5bab3-9104-49cb-b4a8-3b6d3e5d0c11`. Use `searchUsers` to turn the user name or email address that an alert carries into the ID. Role IDs come from `listRoles`.

### Investigate a user [idira-identity-investigate]

`getUser`
:   Get one user by ID, with `Uuid`, `Name`, `DisplayName`, `Mail`, `MobileNumber`, `State`, `CreateDate`, `LastModifiedDate`, and `LastPasswordChangeDate`. `State` is `None` for an enabled user and `Disabled` for a disabled one, and it doesn't show a lock. To check for a lock, use `getUserLockState`. The action fails with a `not found` error when no user has the ID.
    - `userId` (required): The user's unique ID.

`searchUsers`
:   Find users by text matched anywhere in the user name, display name, or email address. Returns one page: the users in `value` (each with `ID`, `Username`, `DisplayName`, `Email`, `MobileNumber`, and `LastLogin`), the number of matching users in `count`, and `nextPage` when another page follows.
    - `search` (optional): The text to match, up to 100 characters, without single quotes or backslashes. Omit it to list all users.
    - `page` (optional): The page number, 1–100,000. Defaults to 1. To read the next page, pass `nextPage` from the previous result.
    - `pageSize` (optional): Page size, 1–1,000. Defaults to 50.

`getUserLockState`
:   Whether a user account is locked, to confirm `lockUser` or `unlockUser`. Returns `userId` and `locked`. A disabled account isn't a locked one: read `State` with `getUser`.
    - `userId` (required): The user's unique ID.

### Contain a compromised account [idira-identity-contain]

`closeUserSessions` _(Not exposed to agents)_
:   Sign a user out of every application and portal. Every session and cookie of the user is deleted, and the user must sign in again. This doesn't stop a new sign-in. To stop one, also run `disableUser` or `lockUser`. `closed: true` doesn't prove that the user exists, because Identity answers success for an ID that doesn't exist. To check, read the user with `getUser` first. Returns `userId` and `closed: true`.
    - `userId` (required): The user's unique ID.

`disableUser` _(Not exposed to agents)_
:   Disable a user account so it can't sign in. Don't disable the service user that the connector signs in with: the call succeeds, and the connector loses access. Returns `userId` and `enabled: false`.
    - `userId` (required): The user's unique ID.

`lockUser` _(Not exposed to agents)_
:   Lock a user account so the user can't sign in until it's unlocked. A lock is separate from a disabled account. Returns `userId` and `locked: true`.
    - `userId` (required): The user's unique ID.

`expirePassword` _(Not exposed to agents)_
:   Make a Cloud Directory user change their password at the next sign-in. Don't rely on it to end open sessions. To end them, also run `closeUserSessions`. Returns `userId` and `expired: true`.
    - `userId` (required): The user's unique ID.

`addUserToRole` _(Not exposed to agents)_
:   Add a user to a role. Adding the user to a restricted role, one that a sign-in policy blocks, stops future sign-ins without disabling the account. Identity answers success for a user ID that doesn't exist, and when the user is already in the role. Read the user with `getUser` first. Returns `userId` and `roleId`.
    - `userId` (required): The user's unique ID.
    - `roleId` (required): The role's unique ID.

### Restore access [idira-identity-restore]

`enableUser` _(Not exposed to agents)_
:   Enable a disabled user account. It doesn't unlock a locked account. Returns `userId` and `enabled: true`.
    - `userId` (required): The user's unique ID.

`unlockUser` _(Not exposed to agents)_
:   Unlock a locked user account. Returns `userId` and `locked: false`.
    - `userId` (required): The user's unique ID.

`removeUserFromRole` _(Not exposed to agents)_
:   Remove a user from a role to restore access after a restriction, or to remove standing access. Identity answers success for a user ID that doesn't exist or that isn't in the role. Returns `userId` and `roleId`.
    - `userId` (required): The user's unique ID.
    - `roleId` (required): The role's unique ID.

### Roles [idira-identity-roles]

`listRoles`
:   List the roles of the tenant. Returns one page: the roles in `value` (each with `ID`, `Name`, and `Description`), `count`, and `nextPage` when another page follows.
    - `search` (optional): Text matched anywhere in the role name, up to 100 characters, without single quotes or backslashes. Omit it to list all roles.
    - `page` (optional): The page number, 1–100,000. Defaults to 1.
    - `pageSize` (optional): Page size, 1–1,000. Defaults to 50.

`listRoleMembers`
:   List who holds a role. Returns every member in `value` and their number in `count`. The API doesn't page this list.
    - `roleId` (required): The role's unique ID.

## Usage notes [idira-identity-usage-notes]

- Identity answers a failed call with HTTP 200 and `success: false`. The action fails with the message that Identity returned.
- When Identity rate-limits a request (HTTP 429), the action fails with the `Retry-After` wait when Identity sends one. Run the action again after that wait. The connector doesn't retry any request.
- Don't rely on `disableUser` or `lockUser` to end sessions that are already open. Run `closeUserSessions` as well to cut off a session that might be stolen.
- `getUser`, `disableUser`, `enableUser`, and `expirePassword` use the Cloud Directory service of Identity. Use them only for Cloud Directory users. Don't rely on them for users who come from Active Directory or a federated identity provider, even if `searchUsers` returns them. Disable those users in their source directory.
