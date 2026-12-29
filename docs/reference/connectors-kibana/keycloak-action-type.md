---
navigation_title: "Keycloak"
type: reference
description: "Use the Keycloak connector to investigate the users, sessions, credentials, and sign-in events of a Keycloak realm, and to contain compromised accounts."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Keycloak connector [keycloak-action-type]

The Keycloak connector helps you investigate the accounts of one Keycloak realm and contain the compromised ones. It finds a user and reads their groups, sessions, credentials, and events. It also disables and enables a user, ends sessions, deletes a credential, and sets what a user has to do at the next sign-in. It uses the [Keycloak Admin REST API](https://www.keycloak.org/docs-api/latest/rest-api/index.html).

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data.

To bring Keycloak event logs into {{es}}, use the [Keycloak integration](https://www.elastic.co/docs/reference/integrations/keycloak).

## Prerequisites [keycloak-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The server must run Keycloak 26.2 or later.
* {{kib}} must be able to reach the server over the network, with `https`.
* To use `searchEvents`, the realm must save its user events, which is off by default. Refer to [User events](#keycloak-user-events).

## Create connectors in {{kib}} [define-keycloak-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**. Create one connector per realm.

### Required permissions [keycloak-required-permissions]

The connector signs in with the service account of a Keycloak client. This service account needs the roles of the `realm-management` client that cover the actions you plan to use.

| Role | Actions |
| --- | --- |
| `view-users` | `listUsers`, `getUser`, `getUserGroups`, `listUserSessions`, `listUserCredentials`, and the connector test |
| `view-events` | `searchEvents` |
| `manage-users` | `disableUser`, `enableUser`, `revokeUserSessions`, `revokeSession`, `deleteUserCredential`, `setRequiredActions`, and everything that `view-users` covers |

With Keycloak 26.8.2 or later, the client also needs the `kc-admin-api` client scope as a default scope.

For a connector that only reads, assign `view-users` and `view-events`. The `manage-users` role lets the client change any user of the realm. Assign it only if you need the actions that change a user.

The `query-users` role isn't enough. With this role alone, `listUsers` returns an empty list instead of an error.

### Get API credentials [keycloak-api-credentials]

Do these steps in the Keycloak admin console, in the realm whose users the connector manages. If you don't manage Keycloak, ask its administrator to do them.

1. In **Clients**, select **Create client**. Turn on **Client authentication** and select **Service account roles**. Clear **Standard flow**, because the connector doesn't use it. Then save the client.
2. On the **Client scopes** tab of the client, open the dedicated scope, whose name is the client ID followed by `-dedicated`. On its **Scope** tab, turn off **Full scope allowed**, as Keycloak recommends. Then select **Assign role** and add the `realm-management` [roles](#keycloak-required-permissions) that you need.
3. On the **Service account roles** tab of the client, select **Assign role** and add the same roles. A role has no effect if you add it only to the dedicated scope or only to the service account.
4. With Keycloak 26.8.2 or later, go back to the **Client scopes** tab, select **Add client scope**, and add `kc-admin-api` with the type **Default**. Without this scope, Keycloak refuses every request.
5. On the **Credentials** tab, copy the client secret.

You can also create the client in the `master` realm. In that case, assign the roles of the client that is named after the realm you want to manage, for example `my-realm-realm` for the realm `my-realm`.

### User events [keycloak-user-events]

By default, a realm doesn't save its user events, and `searchEvents` then returns an empty list. To save them, go to the Keycloak admin console, in the realm whose users the connector manages. Open **Realm settings**, select the **Events** tab, turn on **Save events** in **User events settings**, and then select **Save**. Keycloak saves only the events that happen after that.

### Connector configuration [keycloak-connector-configuration]

Keycloak connectors have the following configuration properties:

Keycloak URL
:   The `https` address of the Keycloak server, for example `https://keycloak.example.com`. Keep the base path if your server uses one, for example `https://keycloak.example.com/auth`. Leave out `/realms` and `/admin`, because the connector adds the API path.

Realm
:   The name of the realm whose users the connector manages.

Token URL
:   The token endpoint of the realm where you created the client, for example `https://keycloak.example.com/realms/my-realm/protocol/openid-connect/token`. Start it with the same server address as **Keycloak URL**. Otherwise, Keycloak can refuse the token.

Client ID
:   The client ID of the Keycloak client.

Client secret
:   The client secret of the same client.

### Connector networking configuration [keycloak-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

Enter the final address of the server, because the connector doesn't follow redirects.

{applies_to}`serverless: preview` The server must be reachable from the internet and present a publicly trusted certificate.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the Keycloak host to it. If a private certificate authority (CA) signed the certificate of the server, add this authority to an [`xpack.actions.customHostSettings`](/reference/configuration-reference/alerting-settings.md#action-settings) entry for the host.

### Test connectors [keycloak-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads one user to check the address, the realm, the client, and the access to users. It doesn't check the `view-events` and `manage-users` roles. It also passes when the client has only the `query-users` role, which isn't enough for the actions.

If the test or an action fails with one of these codes, check the following:

* `401`: The `kc-admin-api` scope is missing or isn't a **Default** scope, or **Token URL** doesn't start with the same server address as **Keycloak URL**.
* `403`: A role is missing, either in the service account or in the dedicated scope of the client.
* `200`, for an action that changes a user: Another page, such as the sign-in page of a proxy, responded in place of Keycloak. Check **Keycloak URL** and the proxy between {{kib}} and Keycloak.

## Connector actions [keycloak-connector-actions]

The connector has the following actions. You can run the [actions that change a user](#keycloak-change-actions) as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that change a user. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, enable only the read actions on the connector, and don't give its client the `manage-users` role.
::::

### Read actions [keycloak-read-actions]

`listUsers`
:   Find users. Required input: exactly one of `username`, `email`, and `search`. `username` and `email` match the whole value and ignore case. `search` matches the start of the username, first name, last name, or email address, and accepts `*` as a wildcard, for example `*martin*`. Optional inputs: `limit` (20 by default) and `offset`. Returns `users`, each with the `id` that the other actions take, `username`, `firstName`, `lastName`, `email`, and `enabled`.

    Several users can match a search. Compare the username or the email address before you act on one.

`getUser`
:   Get the full record of one user. Required input: `userId`. The record includes `enabled`, `requiredActions`, `totp` (`true` when the user has a one-time password device), `notBefore`, and `attributes`. `notBefore` is a time in seconds: Keycloak refuses the tokens that it issued to the user before it. `enabled` stays `true` while the brute force protection locks the user.

`getUserGroups`
:   List the groups that a user is a direct member of. Required input: `userId`. Optional inputs: `limit` (100 by default) and `offset`. Returns `groups`, each with `id`, `name`, and `path`.

`listUserSessions`
:   List the online sessions of a user. Required input: `userId`. Returns `sessions`, each with `id`, `ipAddress`, `start` and `lastAccess` in milliseconds, and `clients`, the applications that use the session. The offline sessions, which let an application keep its access for weeks, aren't in the list.

`listUserCredentials`
:   List the credentials of a user, such as a password, a one-time password device, or a security key. Required input: `userId`. Returns `credentials`, each with `id`, `type`, `userLabel`, `createdDate` in milliseconds, and `credentialData`. Keycloak never returns the secret.

`searchEvents`
:   Search the user events of the realm, newest first. Returns `events`, each with `time` in milliseconds, `type`, `clientId`, `userId`, `sessionId`, `ipAddress`, `error`, and `details`. An empty list doesn't prove that nothing happened. Refer to [User events](#keycloak-user-events). All inputs are optional:

    * `userId`: The `id` of the user in `listUsers`. A username finds nothing.
    * `clientId`: The client ID of the application.
    * `ipAddress`: The IP address that the event comes from.
    * `types`: 1 to 20 event types, for example `LOGIN`, `LOGIN_ERROR`, or `UPDATE_CREDENTIAL`. The action fails if Keycloak doesn't know a type. Without `types`, the list also has the sign-ins of the connector itself (`CLIENT_LOGIN`).
    * `dateFrom` and `dateTo`: The earliest and latest time of the event, in ISO 8601 format with a time zone, for example `2026-12-27T08:00:00Z`.
    * `limit` (50 by default) and `offset`.

`listUsers`, `getUserGroups`, and `searchEvents` return one page per call. `limit` accepts 1 to 100. Keycloak doesn't return a total. When a page is full, call the action again with `offset` increased by `limit`.

### Actions that change a user [keycloak-change-actions]

Keycloak confirms a change without returning the user. These actions return the change that you requested. Check the result with the read action in this table.

| Action | How to check the result |
| --- | --- |
| `disableUser`, `enableUser` | `enabled` in `getUser` |
| `revokeUserSessions` | `listUserSessions`, and `notBefore` in `getUser` |
| `revokeSession` | `listUserSessions` |
| `deleteUserCredential` | `listUserCredentials` |
| `setRequiredActions` | `requiredActions` in `getUser` |

`disableUser`
:   Disable a user, who can then no longer sign in. Required input: `userId`. The other fields of the user don't change.

    The action doesn't end the sessions of the user. Keycloak refuses them while the user is disabled, but **they work again when the user is enabled**. Run `revokeUserSessions` too.

`enableUser`
:   Enable a user, who can then sign in again. Required input: `userId`. If nobody ended the sessions that the user had before `disableUser`, run `revokeUserSessions` first. The action also lifts a temporary lockout by the brute force protection.

`revokeUserSessions`
:   End all the sessions of a user. Required input: `userId`. The user can sign in again at once, unless you disabled the user before.

`revokeSession`
:   End one online session and keep the others. Required input: `sessionId`, from `listUserSessions` or from an event. The action fails with `404` when the session has already ended.

`deleteUserCredential`
:   Delete one credential of a user, such as a password or a device that an attacker added. Required inputs: `userId` and `credentialId`, from `listUserCredentials`. You can't undo this action. After you delete a password, the user needs a new one, from the forgot password page or from an administrator.

`setRequiredActions`
:   Set what a user has to do at the next sign-in. Required inputs: `userId` and `requiredActions`, a list of up to 50 names, such as `UPDATE_PASSWORD`, `CONFIGURE_TOTP`, `CONFIGURE_RECOVERY_AUTHN_CODES`, `webauthn-register`, `webauthn-register-passwordless`, `VERIFY_EMAIL`, `UPDATE_PROFILE`, or `TERMS_AND_CONDITIONS`.

    * The new list replaces the old one. Read `requiredActions` with `getUser` first, and send the names to keep too. An empty list removes them all.
    * Keycloak ignores a name that it doesn't know, without an error.
    * This action doesn't protect an account whose password is stolen, because the person who knows the password can set the new one.

## Directory users [keycloak-directory-users]

Keycloak can read its users from an LDAP server or from Active Directory. For these users:

* Keycloak never imports the password. In `listUserCredentials`, this password has a `federationLink` and no `id`, and `deleteUserCredential` can't delete it. Change the password in the directory.
* A user that Keycloak doesn't import can't always be disabled in Keycloak. In this case, disable the user in the directory.

## Workflow example [keycloak-workflow-example]

This workflow finds a user by exact username, disables the user, ends their sessions, and reads the user again to check the result. It changes nothing if it doesn't find exactly one user.

```yaml
name: Disable a Keycloak user and end their sessions
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        username:
          type: string
      required:
        - username
steps:
  - name: find_user
    type: keycloak.listUsers
    connector-id: <connector-id>
    with:
      username: "{{ inputs.username }}"

  - name: one_user_found
    type: if
    condition: "${{ steps.find_user.output.users.size == 1 }}"
    steps:
      - name: disable_user
        type: keycloak.disableUser
        connector-id: <connector-id>
        with:
          userId: "{{ steps.find_user.output.users[0].id }}"

      - name: revoke_sessions
        type: keycloak.revokeUserSessions
        connector-id: <connector-id>
        with:
          userId: "{{ steps.find_user.output.users[0].id }}"

      - name: read_user
        type: keycloak.getUser
        connector-id: <connector-id>
        with:
          userId: "{{ steps.find_user.output.users[0].id }}"

      - name: log_result
        type: console
        with:
          message: >-
            {{ steps.read_user.output.username }}:
            enabled is {{ steps.read_user.output.enabled }}
    else:
      - name: log_no_change
        type: console
        with:
          message: >-
            Nothing changed. Users found: {{ steps.find_user.output.users.size }}.
```

The account is contained when `log_result` shows that `enabled` is `false`. If `disable_user` fails, the workflow stops before it ends the sessions. To end them, run `revokeUserSessions` on its own.

To restore the account, run `enableUser` with the same `userId`.

When `limit` or `offset` comes from a template, write it with `${{ }}` to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

Use `{{ }}` for an ID or a text input such as `username`. If the template finds nothing, the action gets an empty value and refuses it. With `${{ }}`, the input is left out instead. `searchEvents` then runs without that filter and can return the events of other users.

## Usage notes [keycloak-usage-notes]

* `disableUser`, `enableUser`, and `setRequiredActions` fail with `400` when the profile of the user lacks an attribute that the realm requires. The error names the attribute. `revokeUserSessions` still works for this user. Complete the profile in Keycloak, and then run the action again.
* Ending a session in Keycloak doesn't always end access to an application. An application that checks access tokens by itself can accept a token that it already has until the token expires.
