---
navigation_title: "Microsoft Entra ID"
type: reference
description: "Use the Microsoft Entra ID connector to look up users, groups, sign-in methods, app access, and Identity Protection risk in Microsoft Entra ID."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Microsoft Entra ID connector [microsoft-entra-id-action-type]

The Microsoft Entra ID connector uses the [Microsoft Graph API](https://learn.microsoft.com/en-us/graph/overview) so agents can investigate an account in Microsoft Entra ID (formerly Azure Active Directory). Agents can find the user, its groups and directory roles, the applications it can use, the sign-in methods it has registered, and its Identity Protection risk.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-microsoft-entra-id-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [microsoft-entra-id-api-credentials]

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com) as at least an Application Administrator.
2. Go to **Entra ID** → **App registrations** and select **New registration**. In older layouts, the path is **Identity** → **Applications** → **App registrations**. Enter a name, make sure **Accounts in this organizational directory only** is selected, then select **Register**.
3. On the **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID**.
4. Go to **API permissions**, select **Add a permission**, and select **Microsoft Graph** → **Application permissions**. Add the permissions from [Required permissions](#microsoft-entra-id-required-permissions) for the actions you use. A Privileged Role Administrator or Global Administrator must then select **Grant admin consent**.
5. Add a credential:
    - For a client secret: select **Certificates & secrets** → **Client secrets**, select **New client secret**, and copy the secret's **Value**. The admin center shows it only once.
    - For a certificate: select **Certificates & secrets** → **Certificates**, select **Upload certificate**, and upload the public certificate. Keep the matching private key for {{kib}}.
6. In {{kib}}, create the connector. In the **Token URL** field, enter `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`, replacing `{tenant-id}` with your tenant ID. Then enter the **Client ID**, and the client secret or the certificate and private key.

For more information, refer to [Register an application](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) and [Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference).

### Connector configuration [microsoft-entra-id-connector-configuration]

Microsoft Entra ID connectors have the following configuration properties:

Microsoft cloud
:   The cloud of your tenant: **Global (graph.microsoft.com)** (default), **US Government L4 (graph.microsoft.us)**, **US Government L5 (dod-graph.microsoft.us)**, or **China (microsoftgraph.chinacloudapi.cn)**. The connector calls the Microsoft Graph host of the selected cloud. Use the sign-in host and the scope of the same cloud in the **Token URL** and **Scope** fields.

Use the Graph beta endpoint for raw requests (`useBeta`)
:   `false` (default) or `true`. When `true`, the `request` action calls the Microsoft Graph `beta` endpoint instead of `v1.0`. Every other action always calls `v1.0`. Microsoft can change beta APIs without notice.

Authentication
:   Both methods use an app registration in your tenant with application permissions and admin consent:

    - **OAuth Client Credentials** (recommended): the **Token URL** (`https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`), **Client ID**, and **Client secret**
    - **OAuth Client Credentials (Private Key JWT)**: the **Token URL**, **Client ID**, **Certificate (PEM)**, and **Private key (PEM)**, instead of a client secret. Use the certificate you uploaded to the app registration. If the private key is encrypted, also enter the **Private key passphrase**.

    The **Token URL** must use `https`. The connector accepts `http` only for `localhost`.

    Enter `https://graph.microsoft.com/.default` in **Scope**. For a national cloud, select it in **Microsoft cloud** and use the sign-in host and the `.default` scope of that cloud, for example `https://login.microsoftonline.us/{tenant-id}/oauth2/v2.0/token` and `https://graph.microsoft.us/.default`.

### Connector networking configuration [microsoft-entra-id-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [microsoft-entra-id-action-configuration]

You can test connectors when you create or edit the connector in {{kib}}. The test requests a token and reads one user ID, which needs the `User.Read.All` application permission.

## Connector actions [microsoft-entra-id-connector-actions]

The Microsoft Entra ID connector exposes the following actions. List actions return one page and a `nextLink`. To read the next page, pass `nextLink` back to the same action.

After you create a user or group, Microsoft Graph might report it as not found for up to a minute while the change replicates. If that happens, retry the call.

Each action sends its requests once and doesn't follow redirects. When Microsoft Graph returns an error, the action fails with the status and the message from Microsoft Graph. Actions that look up or change one user, group, or assignment return `found: false` or a `status` of `notFound` when Microsoft Graph answers `404`, except `addUserToGroup`, which fails the action. Microsoft Graph answers `400` for some IDs it can't resolve, and that also fails the action, so an unknown user can take either path.

### Users

`getUser`
:   Gets one user by object ID, user principal name, or email address. Returns `found`, `resolvedBy` (`id`, `userPrincipalName`, or `mail`), and the user's `id`, `userPrincipalName`, `displayName`, `mail`, `accountEnabled`, `department`, `jobTitle`, `signInSessionsValidFromDateTime`, and `lastPasswordChangeDateTime`. `found` is `false` when no user matches. An email address shared by several users is an error that lists their IDs.
    - `userId` (required): Object ID, user principal name, or email address.
    - `select` (optional): Property names to return instead of the default list. The result always includes `id`.

`listUsers`
:   Finds users with an OData filter or a search.
    - `filter` (optional): OData filter, for example `department eq 'Sales'`.
    - `search` (optional): Search in `"property:text"` form, quotes included, for example `"displayName:smith"`.
    - `top` (optional): Page size, 1 to 999.
    - `select` (optional): Property names to return.
    - `advancedQuery` (optional): Set to `true` for filters that use `endsWith`, `ne`, or `not`, and to return the total `count`.
    - `nextLink` (optional): The `nextLink` of the previous page.

`disableUser`
:   Blocks sign-in for a user. The action keeps the account and its data. Returns a `status` of `requested` or `notFound`.
    - `userId` (required): Object ID or user principal name.

`enableUser`
:   Allows sign-in again for a disabled user. Returns a `status` of `requested` or `notFound`.
    - `userId` (required): Object ID or user principal name.

`revokeSignInSessions`
:   Invalidates the user's refresh tokens and session cookies, so the user must sign in again in every application. It might take a few minutes to take effect. Returns a `status` of `requested` with the `value` that Microsoft Graph sends back, or `notFound`. The action fails when Microsoft Graph answers `false`. Microsoft Graph doesn't revoke the sessions of external (B2B guest) users from your tenant, because they sign in at their home tenant. For these users, revoke the sessions in their home tenant.
    - `userId` (required): Object ID or user principal name.

`resetUserPassword`
:   Makes the user's current password stop working, so a stolen password is no longer usable. The action sets a random password that nobody sees and requires a new password at the next sign-in. The user or an administrator then sets the real password outside the connector, with self-service password reset or in the Microsoft Entra admin center. The action takes no password as an input, because Workflows records action inputs in the execution history. You can't reset the password of a user federated from an on-premises directory. Returns a `status` of `requested` or `notFound`.
    - `userId` (required): Object ID or user principal name.

`createUser`
:   Creates a cloud-only user. Returns the new user's ID, user principal name, display name, and `accountEnabled`. The account gets a random password that nobody sees, and the user must choose a new password at the first sign-in. An administrator or the user sets the first password outside the connector, with self-service password reset or in the Microsoft Entra admin center. The action takes no password as an input, because Workflows records action inputs in the execution history.
    - `accountEnabled` (required): Whether the user can sign in.
    - `displayName` (required): The display name.
    - `mailNickname` (required): The mail alias, for example `jdoe`.
    - `userPrincipalName` (required): The sign-in name, on a verified domain of the tenant. Up to 64 characters before the `@` and up to 48 after it.

`updateUser`
:   Sets properties of a user, for example `department` or `jobTitle`. Only the properties you pass change. To change a password, use `resetUserPassword`. You can't update a user synced from an on-premises Active Directory. For these users, the action returns the Microsoft Graph error. Setting a property to `null` might not clear it.
    - `userId` (required): Object ID or user principal name.
    - `properties` (required): The properties to set, for example `{"department": "Finance"}`.

`deleteUser`
:   Deletes a user. The user stays in the directory's deleted items for 30 days, and you can restore it from there.
    - `userId` (required): Object ID or user principal name.

### Sign-in methods

`getUserAuthMethods`
:   Lists the sign-in and multifactor authentication (MFA) methods a user has registered, such as phone, FIDO2 security key, Microsoft Authenticator, and Temporary Access Pass. Each item has an `id` and a `methodType`. Returns `found: false` when Microsoft Graph answers `404` for the user. Other errors from Microsoft Graph, such as a `400` for an ID it can't resolve, fail the action.
    - `userId` (required): Object ID or user principal name.

`deleteAuthMethod`
:   Removes one registered method, for example a stolen security key. You can't remove the password. The action also refuses to remove a phone that is the user's default MFA method until the user changes the default.
    - `userId` (required): Object ID or user principal name.
    - `methodType` (required): `fido2`, `email`, `microsoftAuthenticator`, `phone`, `softwareOath`, `windowsHelloForBusiness`, or `temporaryAccessPass`.
    - `methodId` (required): The method's `id` from `getUserAuthMethods`.

`resetUserMfa`
:   Removes every removable method so the user must register MFA again. The action keeps the password. It removes the other methods first, then the phones, and the mobile phone after the alternate mobile phone. Returns `removed`, `failed` (with the reason), and `skipped`. The action doesn't roll back: methods it removed stay removed when others fail. It fails only when it can't remove any method.
    - `userId` (required): Object ID or user principal name.

### Groups

`getUserGroups`
:   Lists the groups and directory roles a user belongs to, including nested memberships.
    - `userId` (required): Object ID or user principal name.
    - `transitive` (optional): Set to `false` for direct memberships only.
    - `top` (optional): Page size, 1 to 999.
    - `nextLink` (optional): The `nextLink` of the previous page.

`listGroups`
:   Finds groups with an OData filter, for example `displayName eq 'Quarantine'`, or a search.
    - `filter`, `search`, `top`, `advancedQuery`, `nextLink` (optional): As for `listUsers`.

`listGroupMembers`
:   Lists the members of a group: users, groups, devices, and contacts. The `v1.0` endpoint doesn't return service principals that are members. Returns one page of members and a `nextLink`. `found` is `false` when the group doesn't exist.
    - `groupId` (required): Group object ID.
    - `top`, `select`, `nextLink` (optional): As for `listUsers`.

`addUserToGroup`
:   Adds a user to a group. To change a role-assignable group, the app also needs the `RoleManagement.ReadWrite.Directory` permission. Returns a `status` of `requested`. The action fails with the error from Microsoft Graph when the user is already a member, or when the group or the user doesn't exist, which can happen right after you create one of them.
    - `groupId` (required): Group object ID.
    - `userId` (required): User object ID.

`removeUserFromGroup`
:   Removes a user's membership in a group. To change a role-assignable group, the app also needs the `RoleManagement.ReadWrite.Directory` permission. The user doesn't change. Returns a `status` of `requested`, or `notFound` when the group or the user doesn't exist. The action fails when the user isn't a member, with the error from Microsoft Graph.
    - `groupId` (required): Group object ID.
    - `userId` (required): User object ID.

### Identity Protection

`listRiskyUsers`
:   Lists users flagged by Identity Protection, with `riskLevel`, `riskState`, `riskDetail`, and `riskLastUpdatedDateTime`. Requires Microsoft Entra ID P2.
    - `filter` (optional): OData filter, for example `riskLevel eq 'high'`.
    - `top` (optional): Page size, 1 to 500.
    - `nextLink` (optional): The `nextLink` of the previous page.

`confirmCompromisedUser`
:   Marks users as compromised, which sets their risk level to high. Requires Microsoft Entra ID P2 and the `IdentityRiskyUser.ReadWrite.All` application permission with admin consent. Without that consent, Microsoft Graph returns a `403` error. The action sends the user IDs in one request and returns a `status` of `requested` with the `userIds` sent. Microsoft Graph doesn't report IDs that don't exist, so the action can't list them.
    - `userIds` (required): Up to 60 user object IDs.

`dismissRiskyUser`
:   Dismisses the risk of users after a false positive. Requires Microsoft Entra ID P2 and the `IdentityRiskyUser.ReadWrite.All` application permission with admin consent. Without that consent, Microsoft Graph returns a `403` error. The action sends the user IDs in one request and returns a `status` of `requested` with the `userIds` sent. Microsoft Graph doesn't report IDs that don't exist, so the action can't list them.
    - `userIds` (required): Up to 60 user object IDs.

### Applications

`listUserAppRoleAssignments`
:   Lists the applications a user is assigned to, with the assignment `id`, the application's `resourceId` and `resourceDisplayName`, and the `appRoleId`.
    - `userId` (required): Object ID or user principal name.
    - `top` (optional): Page size, 1 to 999. Defaults to 100.
    - `nextLink` (optional): The `nextLink` of the previous page.

`revokeUserAppAssignment`
:   Removes one app role assignment of a user, which ends the user's access to that application through it. Returns a `status` of `requested`, or `notFound` when the user or the assignment doesn't exist.
    - `userId` (required): Object ID or user principal name.
    - `appRoleAssignmentId` (required): The assignment `id` from `listUserAppRoleAssignments`.

### Raw Microsoft Graph requests

`request`
:   Sends a request to a Microsoft Graph path that no other action covers, with the app's permissions. It calls `v1.0`, or `beta` when the connector's `useBeta` setting is `true`. Returns the HTTP `status` and the response body. An error answer from Microsoft Graph fails the action with its status and message. The action refuses operations that create or return a credential, because Workflows saves inputs and results in the execution history: a `POST`, `PUT`, or `PATCH` to a `temporaryAccessPassMethods`, `addPassword`, `resetPassword`, or `changePassword` path, and any body that holds a password, such as `passwordProfile`, `passwordCredentials`, or `secretText`. Use the Microsoft Entra admin center for these.
    - `method` (required): `GET`, `POST`, `PATCH`, `PUT`, or `DELETE`.
    - `path` (required): A relative path without the version, for example `/users/{id}/authentication/methods`.
    - `query` (optional): Query parameters, for example `{"$select": "id,displayName"}`.
    - `body` (optional): JSON body, for `POST`, `PATCH`, and `PUT` only.

## Required permissions [microsoft-entra-id-required-permissions]

Grant these Microsoft Graph application permissions to the app registration, then grant admin consent:

| Permission | Required for |
| ---------- | ------------ |
| `User.Read.All` | `getUser`, `listUsers`, `getUserGroups`, and the connection test (the risk actions don't need it) |
| `Directory.Read.All` | `getUserGroups` with `transitive` set to `false`, and `listUserAppRoleAssignments` |
| `Group.Read.All` | `listGroups` |
| `GroupMember.Read.All` | `listGroupMembers` |
| `UserAuthenticationMethod.Read.All` | `getUserAuthMethods` |
| `IdentityRiskyUser.Read.All` | `listRiskyUsers` |
| `User.EnableDisableAccount.All` | `disableUser`, `enableUser` (these also need `User.Read.All`) |
| `User.RevokeSessions.All` | `revokeSignInSessions` |
| `User-PasswordProfile.ReadWrite.All` | `resetUserPassword` |
| `UserAuthenticationMethod.ReadWrite.All` | `deleteAuthMethod`, `resetUserMfa` |
| `GroupMember.ReadWrite.All` | `addUserToGroup`, `removeUserFromGroup` (for a role-assignable group these also need `RoleManagement.ReadWrite.Directory`) |
| `IdentityRiskyUser.ReadWrite.All` | `confirmCompromisedUser`, `dismissRiskyUser` (these also need Microsoft Entra ID P2) |
| `AppRoleAssignment.ReadWrite.All` | `revokeUserAppAssignment` |
| `User.ReadWrite.All` | `createUser`, `updateUser`, `deleteUser` |

Grant only the permissions for the actions you use. Changing an administrator's account (disabling it, resetting its password, or removing its sign-in methods) also needs the app to hold a matching Microsoft Entra role, such as Privileged Authentication Administrator. The `request` action needs the permission of the path it calls. New permissions might take a few minutes to reach the connector's token.
