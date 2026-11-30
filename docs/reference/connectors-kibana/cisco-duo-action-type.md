---
navigation_title: "Cisco Duo"
type: reference
description: "Manage Cisco Duo users, groups, phones, bypass codes, and investigate authentication, administrator, and telephony logs via the Duo Admin API and Auth API connector."
mapped_pages:
  - https://www.elastic.co/guide/en/kibana/current/cisco-duo-action-type.html
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cisco Duo connector [cisco-duo-action-type]

The Cisco Duo connector communicates with Cisco Duo via the Admin API and Auth API. It supports user lifecycle management, group membership, phone and token investigation, bypass code generation, authentication and administrator and telephony log retrieval, and step-up authentication challenges.

::::{note}
This connector is currently available in **Agent Builder** only. Workflow support is planned for a future release. Actions marked _(API only)_ are not exposed to agents. Until workflow support is added, you can only run them through the [Run a connector](https://www.elastic.co/guide/en/kibana/current/run-action-api.html) API.
::::

## Create connectors in {{kib}} [define-cisco-duo-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Connector networking configuration [cisco-duo-connector-networking-configuration]

Use the [Action configuration settings](https://www.elastic.co/guide/en/kibana/current/action-settings.html) to customize connector networking, such as proxies, certificates, or TLS settings.

### Connector configuration [cisco-duo-connector-configuration]

Cisco Duo connectors have the following configuration properties:

Duo API hostname
:   Your tenant-specific Duo API hostname with `https` (for example `https://api-XXXXXXXX.duosecurity.com`). Obtain from the Duo Admin Panel when creating the API application. HTTPS is required; HTTP is accepted only on loopback addresses for testing.

Admin API integration key
:   The integration key (ikey) from the Admin API application in the Duo Admin Panel. The application needs **Grant resource - Read**, **Grant resource - Write**, and **Grant read log** permissions.

Admin API secret key
:   The secret key (skey) from the Admin API application. Shown only once when the application is created.

Auth API integration key (optional)
:   The integration key (ikey) from a separate Auth API application. Required for the `authenticate` and `preauthUser` actions.

Auth API secret key (optional)
:   The secret key (skey) from the Auth API application. Required for the `authenticate` and `preauthUser` actions.

### Get API credentials [cisco-duo-api-credentials]

1. Sign in to the [Duo Admin Panel](https://admin.duosecurity.com).
2. Navigate to **Applications** → **Protect an Application**.
3. Find **Admin API** and click **Protect**.
4. Copy the **Integration key**, **Secret key**, and **API hostname**.
5. Under Permissions, enable **Grant resource - Read**, **Grant resource - Write**, and **Grant read log**.
6. For the `authenticate` and `preauthUser` actions, repeat steps 2-4 for **Auth API** and copy its integration key and secret key.

### Test connectors [cisco-duo-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test verifies connectivity by calling the Duo Admin API account info summary endpoint and confirming the response.

## Connector actions [cisco-duo-connector-actions]

The Cisco Duo connector exposes the following actions:

`listUsers`
:   List Duo users, optionally filtered by exact username or email. Returns user IDs, status, and enrollment state. Use to resolve an alert identity to a Duo user_id before performing lifecycle actions. Offset-based pagination: pass `offset` and `limit`.

`getUser`
:   Get full details for a Duo user by user_id: status, phones, tokens, groups, and last login. Use for identity triage after resolving a user_id via `listUsers`.

`updateUser`
:   Update a Duo user: change status (active, disabled, bypass, locked out), username, email, realname, or notes. The core containment action: set `status` to `disabled` to block all access immediately.

`deleteUser` _(API only)_
:   Permanently delete a Duo user and all associated data including phones, tokens, and bypass codes. This action is irreversible.

`getAuthenticationLogs`
:   Retrieve authentication log events filtered by time range, with optional user, result, and factor filters. Returns cursor-paginated results. Pass `next_offset` from `metadata.next_offset` to retrieve subsequent pages. Requires a 13-digit Unix timestamp in milliseconds for `mintime`. Rate limit: 120 requests per minute.

`createBypassCode`
:   Generate temporary bypass codes for a Duo user. Codes allow authentication without a second factor during lockout or device loss recovery. Configure count (1-10), validity period in seconds, reuse count, and whether to preserve existing codes.

`listUserPhones`
:   List phones associated with a Duo user. Use to identify attacker-registered or lost devices that may need removal. Offset-based pagination: pass `offset` and `limit`.

`deleteUserPhone` _(API only)_
:   Remove a phone from a Duo user as a device containment step. Only removes the user-phone association; the phone record remains in Duo.

`getPhone`
:   Get full details for a phone device: type, number, platform, model, activation status, and OS version.

`addUserToGroup`
:   Add a Duo user to a group, applying the group authentication policy. Use for quarantine or high-assurance policy assignment.

`removeUserFromGroup` _(API only)_
:   Remove a Duo user from a group, revoking group-scoped authentication policies. Use after incident remediation.

`listGroups`
:   List Duo groups with IDs and names. Use to resolve a group name to a group_id before adding or removing a user. Offset-based pagination: pass `offset` and `limit`.

`listUserGroups`
:   List groups a Duo user belongs to. Use to verify group membership after adding or removing the user from a group. Offset-based pagination: pass `offset` and `limit`.

`getAdministratorLogs`
:   Retrieve administrator activity log events. Use to investigate configuration changes during an incident. Returns cursor-paginated results. Pass `next_offset` from `metadata.next_offset` to retrieve subsequent pages. Requires a 13-digit Unix timestamp in milliseconds for `mintime`. Rate limit: 2 requests per minute.

`authenticate`
:   Send a second-factor authentication challenge to a Duo user via the Auth API. The connector always sends in async mode and polls for the result. Returns `allow` or `deny`. Requires Auth API credentials (authIntegrationKey and authSecretKey) to be configured. Either `username` or `user_id` is required.

`preauthUser`
:   Check a Duo user's enrollment state and available authentication factors and devices. Call before `authenticate` to determine available options. Requires Auth API credentials. Either `username` or `user_id` is required.

`getTelephonyLogs`
:   Retrieve telephony log events (SMS and phone calls). Use for telephony abuse or fraud investigations. Returns cursor-paginated results. Pass `next_offset` from `metadata.next_offset` to retrieve subsequent pages. Requires a 13-digit Unix timestamp in milliseconds for `mintime`.

`listUserTokens`
:   List hardware tokens (HOTP/TOTP/YubiKey) assigned to a Duo user. Use for token-based MFA investigation during an incident. Offset-based pagination: pass `offset` and `limit`.

Not exposed to Agent Builder agents (marked _(API only)_ above): `deleteUser`, `deleteUserPhone`, `removeUserFromGroup`.
