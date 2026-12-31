---
navigation_title: "WALLIX Bastion"
type: reference
description: "Use the WALLIX Bastion connector to investigate privileged sessions, users, and access requests, and to end sessions, disable users, and cancel access."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# WALLIX Bastion connector [wallix-bastion-action-type]

WALLIX Bastion is a privileged access management product that people go through to open sessions on servers and applications, for example over RDP or SSH. With the WALLIX Bastion connector, you can check who uses this privileged access, on which target, and with whose approval. The connector reads sessions, users, sign-ins, access requests, and target accounts. It can also end sessions, disable and enable users, reject and cancel access requests, and replace the credentials of target accounts. It uses version 3.12 of the WALLIX Bastion REST API.

A target is a device, such as a server, or an application that people reach through WALLIX Bastion. A target account is the account that they use on the target. When the access to a target needs an approval, people send an access request, and approvers accept or reject it.

A local user is a user created in WALLIX Bastion itself. A user of a directory domain comes from an LDAP, Active Directory, or Entra ID domain.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the actions that read data, except `getSessionMetadata`, which reads the text of a session.

## Prerequisites [wallix-bastion-prerequisites]

Before you create a connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need WALLIX Bastion 12. Use version 12.5.0 or later, or version 12.0.27 or later if you stay on 12.0. These versions fix security flaws in the REST API. For the list of fixes, refer to the [WALLIX Bastion release notes](https://pam.wallix.one/documentation/release-notes/bastion-rn-en.html).
- To create the API key, you need a WALLIX Bastion user with the `product_administrator` profile.
- {{kib}} must be able to reach the Bastion over `https`. With {{ech}} or {{serverless-full}}, the Bastion must be reachable from the internet.

## Create connectors in {{kib}} [define-wallix-bastion-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [wallix-bastion-required-permissions]

The connector uses an API key and acts as one Bastion user, called the connector user on this page. In WALLIX Bastion, a profile is a set of rights that you give to a user or to an API key. A right counts only when both the profile of the connector user and the profile of the key have it. Give both profiles the rights of the actions that you plan to use:

| Right in the profile | Actions |
| --- | --- |
| **Session audit**: **View** | `listSessions`, `getSessionMetadata`, `listAuthentications`, `listApprovals`, `killSession`, and the connector test |
| **Users**: **View** | `listUsers`, `getUser`, and `listUserSessionRights` |
| **Users**: **Modify** | `disableUser`, `enableUser`, and the actions that need **Users**: **View** |
| **Targets & accounts**: **View** | `listAccounts` |
| **Targets & accounts**: **Modify** | `rotateAccountCredential` and `listAccounts` |
| **Manage Approvals**: **Modify**, with **Session audit**: **View** | `rejectApproval` and `cancelApproval` |

The following rules also apply:

- To reject or cancel a request, the connector user must belong to a group that is selected in the **Approvers** section of the authorization. An authorization gives a user group access to a group of targets, and sets whether this access needs an approval.
- When you set **Manage Approvals** to **Modify**, WALLIX Bastion can ask you to also set **Manage Authorizations**, **User groups**, and **Target groups** to **View**.
- **Session audit**: **View** also lets the connector end sessions. For a connector that only reads, turn off `killSession` and the other [change actions](#wallix-bastion-change-actions) on the connector. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).
- WALLIX Bastion can hide a user from the connector when this user has a right that the connector user doesn't have. **Session audit** and **Target account access** don't count. `getUser` and `disableUser` can then fail. To read or disable such a user, sign in to the web interface of WALLIX Bastion as a user with the `product_administrator` profile.
- A profile that is limited to some user groups or target groups also hides what is outside these groups.

To read what each right allows in the web interface of WALLIX Bastion, refer to the [WALLIX Bastion administration guide](https://pam.wallix.one/documentation/admin-doc/bastion_en_administration_guide.pdf).

### Get API credentials [wallix-bastion-api-credentials]

To create an API key, you need a user with the `product_administrator` profile.

1. In WALLIX Bastion, go to **Users** → **Profiles** and create a profile with only the [rights](#wallix-bastion-required-permissions) that you need. Set its type to **Read-only**, which WALLIX Bastion requires for API keys. This type means that nobody can edit the profile later. It doesn't limit the profile to reading.
2. Go to **Users** → **Accounts** and create a local user for the connector, with this profile.
3. Go to **Configuration** → **API keys** and create a key. With version 12.1 or later, give the key the same profile. Before version 12.1, a key has no profile and can give full administrative access to the Bastion. If you limit the key to some IP addresses, include the address that {{kib}} connects from.
4. Copy the key. WALLIX Bastion shows it only once.

To add a right later, create a new profile, give it to the connector user, and create a new key with this profile. You can't change the profile of an existing key.

After you upgrade from a version earlier than 12.2, create a new key for the connector and delete the old one. The upgrade gives the existing keys the `product_administrator` profile, which has access to every feature.

### Connector configuration [wallix-bastion-connector-configuration]

WALLIX Bastion connectors have the following configuration properties:

Bastion URL
:   The `https` address of the Bastion, for example `https://bastion.example.com`. Leave out the path, because the connector replaces any path with `/api/v3.12`. If you use a reverse proxy, serve the Bastion at the root of the host name.

    Enter the final address. If the address redirects to another one, the change actions, such as `killSession`, fail.

Bastion username
:   The name of the Bastion user that the connector acts as.

API key
:   The API key that you created. The user and the key need the [required permissions](#wallix-bastion-required-permissions).

CA certificate (PEM)
:   Optional. The certificate authority (CA) that issued the Bastion certificate, as a `.pem` or `.crt` file. Upload it when the Bastion uses a certificate from a private authority or a self-signed certificate.

Verification mode
:   Optional. How {{kib}} verifies the Bastion certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [wallix-bastion-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the Bastion host to it.

### Test connectors [wallix-bastion-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test checks the URL, the certificate, the API key, the username, and the **Session audit** right. It doesn't check the other rights.

If the test fails, refer to [Troubleshooting](#wallix-bastion-troubleshooting).

## Connector actions [wallix-bastion-connector-actions]

The connector has the following actions. You can run `getSessionMetadata` and the [change actions](#wallix-bastion-change-actions) as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that agents can't use. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.
::::

### Read actions [wallix-bastion-read-actions]

`listSessions`
:   Lists privileged sessions, newest first. Required input:

    - `status`: One of the following values:
      - `current`: The sessions that are open now.
      - `closed`: The sessions that ended.

    Optional inputs:

    - `sessionId`: The ID of one session. Set `status` to match its state.
    - `username`: The name of the Bastion user who opened the session.
    - `sourceIp`: The IP address that the user connects from.
    - `targetDevice`: The name of the target device in WALLIX Bastion, not its IP address.
    - `targetHost`: The host name or IP address of the target.
    - `targetAccount`: The name of the account used on the target.
    - `fromDate` and `toDate`: The earliest and latest start of the session. Refer to [Filters, dates, and pages](#wallix-bastion-filters).
    - `limit` and `offset`: The page to return.

    Returns `sessions`, each with fields such as `id`, `username`, `source_ip`, `target_device`, `target_host`, `target_account`, `begin`, `end`, `killed`, `description`, `approval`, and `session_log_size`.

    An empty list doesn't prove that nobody is connected. Sessions outside the rights of the connector user aren't in the list. To see all the sessions, check that the profile of the connector user isn't limited to some user groups or target groups.

`getSessionMetadata` _(Not exposed to agents)_
:   Reads what WALLIX Bastion recorded as text in one session, such as commands, window titles, and typed text. Required input: `sessionId`. Returns `metadata`.

    The text can contain passwords. Before you use this action, refer to [Handle session text safely in workflows](#wallix-bastion-session-text).

`listUsers`
:   Finds local users. Optional inputs: `username`, `email`, `limit`, and `offset`. Returns `users`, each with `user_name`, `display_name`, `email`, `profile`, `groups`, `user_auths`, `ip_source`, `is_disabled`, `is_locked`, and `expiration_date`.

    The users of a directory domain can be missing from the list, and so can the users with more rights than the connector user. To find the sessions and sign-ins of a user of a directory domain, run `listSessions` and `listAuthentications`.

`getUser`
:   Reads one local user, with the same fields as `listUsers`. Required input: `username`, the exact name of the user. A `404` error can also mean that the user belongs to a directory domain, or has a right that the connector user doesn't have.

`listUserSessionRights`
:   Lists the targets that a user can open a session on. Required input: `username`. Returns `sessionRights`, each with the account, domain, device or application, service, and authorization. `authorization_approval` shows whether the access needs an approval.

    With a version earlier than 12.5, the rights of an LDAP or Active Directory user can be missing.

`listApprovals`
:   Lists access requests, newest first. Returns `approvals`, each with the user, target, status, period, ticket, comment, and responses of the approvers. Optional inputs:

    - `approvalId`: The ID of one request. In `listSessions`, it's the `approval.id` of the session.
    - `username`: The name of the user who asked for the access.
    - `status`: One of the following values:
      - `pending`: The request doesn't have all the approvals that it needs yet.
      - `accepted`: The request has all the approvals that it needs.
      - `rejected`: An approver rejected the request.
      - `cancelled`: The request was canceled, for example with `cancelApproval`.
      - `closed`: The request is no longer valid, for example because it expired or because the user didn't connect in time.
    - `limit` and `offset`: The page to return.

`listAuthentications`
:   Lists the attempts to sign in to the RDP and SSH proxies of WALLIX Bastion, newest first. Optional inputs: `username`, `sourceIp`, `fromDate`, `toDate`, `limit`, and `offset`. Returns `authentications`, each with the user, the source IP address, the time, and the result.

    Sign-ins to the web interface and to the API can be missing from the list.

`listAccounts`
:   Lists the target accounts that WALLIX Bastion manages. Returns `accounts`, each with fields such as `id`, `account_name`, `domain`, `device`, and `credentials`. For each credential, the action returns only `id` and `type`, never a password or a key. Optional inputs:

    - `accountId`: The ID of one account.
    - `accountName`: The name of the account.
    - `domain`: The domain of the account. In `listSessions`, it's the `target_account_domain` of the session.
    - `device`: The name of the device in WALLIX Bastion, not its IP address.
    - `limit` and `offset`: The page to return.

### Change actions [wallix-bastion-change-actions]

These actions return the change that you requested, not its result. To check that WALLIX Bastion made the change, run the read action in this table:

| Action | How to check the result |
| --- | --- |
| `killSession` | `listSessions` with the `sessionId` and `status` set to `closed`: `killed` is `true` and `end` has a date |
| `disableUser`, `enableUser` | `getUser`: `is_disabled` has the new value |
| `rejectApproval`, `cancelApproval` | `listApprovals` with the `approvalId`: `status` is `rejected` or `cancelled` |
| `rotateAccountCredential` | `listAccounts` with the `accountId`, before and after the change: the credential of the `type` that you replaced has a new `id` |

`killSession` _(Not exposed to agents)_
:   Ends an open session. Required inputs:

    - `sessionId`: The `id` of the session in `listSessions`.
    - `description`: The reason, up to 255 characters. WALLIX Bastion keeps this text as the description of the session. The text can replace an existing description.

    The user can connect again unless you first [close the access](#wallix-bastion-contain). If the **Disable local user when session is killed** option of WALLIX Bastion is on, the action also disables the local user.

`disableUser` _(Not exposed to agents)_
:   Disables a local user, who can then no longer sign in to the web interface of WALLIX Bastion or to the proxies that open the sessions. Required input: `username`.

    Sessions that are already open can continue. End them with `killSession`.

    With a version earlier than 12.4.4, `disableUser` and `enableUser` can erase the password history of the user, who can then reuse an earlier password.

`enableUser` _(Not exposed to agents)_
:   Enables a local user, who can then sign in again. Required input: `username`.

`rejectApproval` _(Not exposed to agents)_
:   Rejects a pending access request. Required inputs: `approvalId` (the `id` of the request in `listApprovals`) and `comment`, up to 255 characters. One rejection is final, even when the request needs several approvers.

    WALLIX Bastion sends the comment to the user by email. Don't mention an investigation in it.

`cancelApproval` _(Not exposed to agents)_
:   Cancels an accepted access request that hasn't expired. The user can't open a new session with this request. Required inputs: `approvalId` (the `id` of the request in `listApprovals`) and `comment`, up to 255 characters.

    WALLIX Bastion can tell the user about the cancellation by email and include the comment. Don't mention an investigation in the comment.

    A session that is already open can continue. End it with `killSession`.

    The user can send a new request. If the authorization uses automatic approval, the user gets the access again. To prevent a new access, disable the user first, as described in [Contain a user](#wallix-bastion-contain).

`rotateAccountCredential` _(Not exposed to agents)_
:   Replaces the password or SSH key of a target account with a generated one, in WALLIX Bastion and on the target. Required inputs: `accountId` (the `id` of the account in `listAccounts`) and `credentialType` (`password` or `ssh_key`).

    People and services that use the old credential lose their access. Ask the owner of the target first. WALLIX Bastion needs the Password Manager license, and the domain of the account needs a password change policy.

    Each run generates a new credential. In a workflow, don't add a retry to the step that runs this action.

### Filters, dates, and pages [wallix-bastion-filters]

- **Filters:** A result must match every filter that you send. A filter on a username can be case-sensitive. Write the username exactly as WALLIX Bastion shows it, or the list can be empty. WALLIX Bastion can also return longer values that contain the text of a filter. Compare the exact name or address before you act on a result.
- **Dates:** Write a date as `yyyy-mm-dd` or `yyyy-mm-dd hh:mm:ss`, for example `2026-12-29 08:00:00`. To cover a whole day, use the time `00:00:00` in `fromDate` and `23:59:59` in `toDate`. Use the time zone that the Bastion uses for its dates. If you don't know this time zone, compare the `begin` date of a session that just started with the current time.
- **Pages:** `limit` is the number of results per page, from 1 to 100, and defaults to `50`. `offset` is the number of results to skip, and defaults to `0`. The response has no total. To read all the results, increase `offset` by the value of `limit` until a page has fewer results than `limit`. `listUserSessionRights` has no `limit` and returns everything at once. If its response is too large, refer to **Large responses** in [Usage notes](#wallix-bastion-usage-notes).

## Contain a user [wallix-bastion-contain]

To keep a user from getting back in, close their access before you end their sessions. Otherwise, the user can open a new session as soon as the first one ends.

1. Read the user with `getUser` and the open sessions with `listSessions`.
2. Close the access. For a local user, run `disableUser`. For a user of a directory domain, disable the user in the directory. If a session has an accepted request, also run `cancelApproval`.
3. End each open session with `killSession`.
4. Check each change with the read action listed in [Change actions](#wallix-bastion-change-actions), and run `listSessions` again with `status` set to `current`.
5. If the user could read the password or the key of a target account, run `rotateAccountCredential` for this account.

## Workflow example [wallix-bastion-workflow-example]

This workflow disables a local user, ends the open sessions of this user, and reports whether the user is disabled and which open sessions it still finds. If `read_user` doesn't find a local user, the workflow stops and changes nothing. For a user of a directory domain, follow [Contain a user](#wallix-bastion-contain) instead.

The workflow ends at most 100 sessions. It ends a session only if its username exactly matches the `user_name` that `read_user` returns, including uppercase and lowercase letters.

```yaml
name: Disable a WALLIX Bastion user and end their sessions
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        username:
          type: string
          minLength: 1
          maxLength: 255
        reason:
          type: string
          minLength: 1
          maxLength: 255
      required: [username, reason]
steps:
  - name: read_user
    type: wallix_bastion.getUser
    connector-id: <connector-id>
    with:
      username: "{{ inputs.username }}"

  - name: disable_user
    type: wallix_bastion.disableUser
    connector-id: <connector-id>
    with:
      username: "{{ steps.read_user.output.user_name }}"

  - name: read_sessions
    type: wallix_bastion.listSessions
    connector-id: <connector-id>
    with:
      status: current
      username: "{{ steps.read_user.output.user_name }}"
      limit: 100

  - name: end_sessions
    type: foreach
    foreach: "${{ steps.read_sessions.output.sessions }}"
    steps:
      - name: is_same_user
        type: if
        condition: "foreach.item.username : {{ steps.read_user.output.user_name }}"
        steps:
          - name: end_session
            type: wallix_bastion.killSession
            connector-id: <connector-id>
            with:
              sessionId: "{{ foreach.item.id }}"
              description: "{{ inputs.reason }}"
            on-failure:
              continue: true

  - name: wait_for_end
    type: wait
    with:
      duration: 10s

  - name: check_user
    type: wallix_bastion.getUser
    connector-id: <connector-id>
    with:
      username: "{{ steps.read_user.output.user_name }}"

  - name: check_sessions
    type: wallix_bastion.listSessions
    connector-id: <connector-id>
    with:
      status: current
      username: "{{ steps.read_user.output.user_name }}"
      limit: 100

  - name: report
    type: console
    with:
      message: >-
        {{ steps.check_user.output.user_name }}: is_disabled is {{ steps.check_user.output.is_disabled }}.
        Open sessions found with this username:
        {% for session in steps.check_sessions.output.sessions %}{{ session.id }} ({{ session.username }}) {% else %}none{% endfor %}
```

If a session can't be ended, the workflow continues with the next one. If the report still shows sessions with this exact username, run the workflow again.

WALLIX Bastion ignores the case of a username at sign-in. If the report shows a session with the same username in a different case, end this session with `killSession`.

`none` in the report doesn't prove that the user has no open session, because the search can miss a username that WALLIX Bastion recorded with a different case. To look for such a session, run `listSessions` with `sourceIp`, or without `username`.

When `limit` or `offset` comes from a template, write it with `${{ }}` to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

Use `{{ }}` for an ID or a text input such as `username`. If the template finds nothing, the action gets an empty value and refuses it. With `${{ }}`, the input is left out instead. `listSessions` then runs without that filter and can return the sessions of other users.

## Handle session text safely in workflows [wallix-bastion-session-text]

`getSessionMetadata` returns text that the user of the session typed or saw. Agents can't use this action. Before you use it in a workflow, consider the following:

- **Passwords:** Depending on the connection policy of the target, the text can contain what the user typed, including passwords. A connection policy is the set of rules that WALLIX Bastion applies when it connects to a target. The text stays in the workflow history, where anyone who can read the workflow executions can read it.
- **Agents and AI steps:** An agent that starts a workflow gets the output of its last step. To keep the text away from the agent and its model, don't return the text in this step. An AI step that uses the text also sends it to a model.
- **Instructions:** The person who used the session controls this text, and it can contain instructions meant to steer an agent or an AI step. If you give it to one of them, treat the answer with caution, and don't let it start a change without a review.
- **Size:** `session_log_size` in `listSessions` is the size of the text in bytes, and `-1` means that there is no text. If the text is over 1 MB, refer to **Large responses** in [Usage notes](#wallix-bastion-usage-notes).

## Usage notes [wallix-bastion-usage-notes]

- **Large responses:** {{kib}} refuses a response over 1 MB by default. For an action that has a `limit`, use a lower value. `getSessionMetadata` and `listUserSessionRights` have no input to make the response smaller. In a workflow, you can also raise the limit of the step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).
- **Text from other people:** Other people write the comments of access requests and the descriptions of sessions. They can contain instructions meant to steer an agent. Before you let an agent read them, review the workflows that this agent can run.
- **Personal data:** The results contain personal data, such as names, email addresses, and IP addresses. When an agent runs an action, this data also goes to the model that the agent uses.
- **Logs:** WALLIX Bastion can log what the connector reads. If you have detection rules on these logs, add an exception for the connector user, limited to the address that {{kib}} connects from.

## Troubleshooting [wallix-bastion-troubleshooting]

HTTP 301, 302, 303, 307, or 308
:   The **Bastion URL** leads to a redirect, which the change actions don't follow. Enter the final address. Before version 12.1, the Bastion can also redirect when it doesn't recognize the host name. In this case, follow the advice for HTTP 400.

HTTP 400 for every action
:   The Bastion doesn't recognize the host name of the **Bastion URL**. Use the name that the Bastion expects, or add the name to the **Trusted hostnames for HTTP_HOST header** option in WALLIX Bastion.

HTTP 401
:   Check the API key and the **Bastion username**. If the key is limited to some IP addresses, check that the address of {{kib}} is one of them.

HTTP 403
:   A right is missing in the profile of the connector user or in the profile of the key. Refer to [Required permissions](#wallix-bastion-required-permissions). For `rejectApproval` and `cancelApproval`, also check that the connector user is an approver of the authorization.

HTTP 404
:   Check the name or the ID. If it's correct, the user might belong to a directory domain, or have more rights than the connector user. If every action fails, check that the Bastion runs version 12.

`WALLIX Bastion did not return an API response`
:   Another page responded in place of the API. Check that the **Bastion URL** is the address of the Bastion, and not of a portal or a proxy.

An action fails with `maxContentLength size of 1048576 exceeded`, or a workflow step fails with `connector response exceeded the current Actions HTTP response limit`
:   The response is too large. Refer to **Large responses** in [Usage notes](#wallix-bastion-usage-notes).

A certificate error
:   In **CA certificate (PEM)**, upload the certificate of the authority that issued the Bastion certificate. If the host name of the URL isn't on the certificate, set **Verification mode** to `certificate`.
