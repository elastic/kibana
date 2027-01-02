---
navigation_title: "Matrix"
type: reference
description: "Use the Matrix connector to send messages, create incident rooms, invite people, and read rooms, messages, and members on Matrix servers, including the servers of Element and Tchap."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Matrix connector [matrix-action-type]

The Matrix connector sends messages, creates rooms, and invites and removes people on a Matrix homeserver, which is the server that hosts Matrix accounts and rooms. It also reads rooms, their messages, and their members, and finds people. Because Element and Tchap use the Matrix protocol, people read the messages in the application they already have. The connector uses the [Matrix client-server API](https://spec.matrix.org/v1.20/client-server-api/).

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data.

::::{warning}
The connector doesn't support end-to-end encryption. `sendMessage` sends the message in clear text, even to an encrypted room, and the server gives no warning. Use rooms without encryption, and check the room with `getRoom` before you send a message.
::::

## Prerequisites [matrix-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The homeserver must run [Synapse](https://github.com/element-hq/synapse) 1.153 or later, or another server that supports Matrix 1.15 or later.
* You need a Matrix account dedicated to the connector. It doesn't need to be a server administrator.
* The rooms you plan to use must not be encrypted. Create them without encryption, because Element can't turn off the encryption of a room.
* The homeserver must be served over `https`, and {{kib}} must be able to reach it over the network.

If you don't run the homeserver yourself, or if it isn't Synapse, also refer to [Use the connector with products based on Matrix](#matrix-products).

## Create connectors in {{kib}} [define-matrix-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [matrix-required-permissions]

What the connector can do depends on its account and on the power level of that account in each room. A power level is the rank of a member in a room. The account that creates a room is its administrator.

| Actions | What the account needs |
| --- | --- |
| `listRooms`, `searchUsers`, `createRoom`, and the connector test | A valid access token |
| `getRoom` | To be a member of the room or invited to it, unless the room is public |
| `joinRoom` | An invitation, or a public room |
| `listMessages`, `listMembers`, `sendMessage` | To be a member of the room |
| `inviteUser` | To be a member of the room, with the power level 50 (moderator) in a public room |
| `sendMessage` with `mentionRoom` | To be a member of the room with the power level 50 (moderator) |
| `removeUser` | To be a member of the room with the power level 50 (moderator), and a higher level than the person to remove |

These are the default levels. A server or a room administrator can set other ones.

### Get API credentials [matrix-api-credentials]

The connector needs an access token that lasts. Don't copy the token that Element shows in its settings. On a server that uses Matrix Authentication Service (MAS), this token expires after 5 minutes by default.

To get a token with the password of the account:

1. Create the account for the connector, or ask the administrator of the homeserver to create it.
2. Run this command in a terminal that has `curl` and `jq`. Replace the user ID and the address of the homeserver. The command asks for the password, so that the password doesn't stay in the history of the terminal.

    ```sh
    (
      printf 'Password: ' && read -rs PASSWORD && echo
      export PASSWORD
      jq -n '{
        type: "m.login.password",
        identifier: { type: "m.id.user", user: "@kibana-bot:example.com" },
        password: env.PASSWORD,
        initial_device_display_name: "Kibana"
      }' | curl -s -H 'Content-Type: application/json' -d @- \
        https://matrix.example.com/_matrix/client/v3/login
    )
    ```

3. Copy the value of `access_token` from the response, without the quotes, and store it in a safe place.

The command opens a session named **Kibana** on the account. The token works until this session is closed, for example from Element or when the password is changed. By default, Synapse doesn't set an end date. If the administrator set one, the actions fail after it with `M_UNKNOWN_TOKEN` until you enter a new token in the connector.

If the server uses MAS, its administrator can create a [personal access token](https://element-hq.github.io/matrix-authentication-service/topics/authorization.html) for the account instead, and set when it expires. The token needs these scopes:

* `urn:matrix:org.matrix.msc2967.client:api:*` gives access to the Matrix API.
* `urn:matrix:org.matrix.msc2967.client:device:<device-id>` sets the device ID of the connector. Replace `<device-id>` with an ID of your choice, with at least 10 letters or digits, that no other session of the account uses.

When the token is renewed, keep the same device ID. Synapse uses it to recognize a repeated `transactionId`.

### Connector configuration [matrix-connector-configuration]

Matrix connectors have the following configuration properties:

Homeserver URL
:   The `https` address of the Matrix homeserver, for example `https://matrix.example.com`. This isn't the address of the Element or Tchap web application. In Element, open **Settings** → **Help & About**, which shows the address as the account provider. If the homeserver is served from a folder, include the folder. Leave out `/_matrix`, because the connector adds it.

    Enter the final address. Behind a `301` or `302` redirect, the actions that send a `POST`, such as `createRoom`, fail with status code 405.

Access token
:   The access token of the account. Paste it without a `Bearer` prefix.

Server CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the certificate of the homeserver, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the certificate of the homeserver. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [matrix-connector-networking-configuration]

{applies_to}`serverless: preview` The homeserver must be reachable from the internet.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of the homeserver to it.

### Test connectors [matrix-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test checks the URL, the certificate, and the access token, and shows the user ID of the account. It doesn't check which rooms the account has joined.

## Connector actions [matrix-connector-actions]

The connector has the following actions. You can run `createRoom`, `joinRoom`, `inviteUser`, `removeUser`, and `sendMessage` as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that send messages. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, enable only the read actions on the connector.
::::

### Rooms [matrix-room-actions]

A room has an ID, which starts with `!`, and can have an alias, which starts with `#`. Most actions need the ID. To find it, use `listRooms`, or `getRoom` with the alias.

`listRooms`
:   List the rooms that the account has joined or is invited to. It has no input. Returns `rooms`, each with `room_id`, `name`, `canonical_alias`, `encryption`, and `membership` (`join` or `invite`). A field is missing when the room doesn't have it.

`getRoom`
:   Get one room. Required input: `roomIdOrAlias`. Returns fields such as `room_id`, `name`, `topic`, `canonical_alias`, `num_joined_members`, `join_rule`, `membership`, and `encryption`. When `membership` is `join` and `encryption` is missing, the room isn't encrypted.

    The action fails with HTTP 404 when the alias doesn't exist or when the account has no access to the room. On Synapse, it fails with HTTP 400 and `Missing via to query remote room` when the server doesn't know the room ID.

`createRoom`
:   Create a private room without encryption. The account of the connector is its only administrator. Required input: `name`, up to 255 characters. Optional inputs:

    - `topic`: Up to 1,000 characters.
    - `inviteUserIds`: The full Matrix IDs of up to 50 people to invite, such as `@alice:example.com`. By default, a Synapse server accepts 10 and creates nothing when there are more.
    - `alias`: The first part of an alias, without `#` and without the server name. For example, `incident-42` gives `#incident-42:example.com`. Every account on the server can read the alias. Don't put the name of a person in it.

    Returns `room_id`. Some servers encrypt every new room. Check the room with `getRoom` before you send a message. To avoid a second room, refer to [Avoid duplicates](#matrix-duplicates).

`joinRoom`
:   Join a room that the account is invited to, or a public room. Required input: `roomIdOrAlias`. Returns `room_id`, also when the account is already in the room.

### People [matrix-people-actions]

`searchUsers`
:   Find people by display name or Matrix ID. Required input: `searchTerm`. Optional input: `limit`, from 1 to 50, with a default of 10. Returns `results`, each with `user_id`, `display_name`, and `avatar_url`, and `limited`, which is `true` when there are more people than `limit`.

    By default, a server shows only the people who share a room with the account or are in a public room. An empty list doesn't prove that a person has no account.

`listMembers`
:   List the people of a room. Required input: `roomId`. Optional input: `membership` (`join`, `invite`, `knock`, `leave`, or `ban`). Returns `members`, each with `user_id`, `display_name`, `membership`, and `reason`. Without `membership`, the list also has the people who left the room.

`inviteUser`
:   Invite one person to a room. Required inputs: `roomId` and `userId`. Optional input: `reason`, up to 1,000 characters. Returns an empty object.

    Find the person with `searchUsers` first, because the server doesn't return an error when you invite a user ID that doesn't exist on it. The action fails with HTTP 403 when the person is already in the room.

    To check the invitation, use `listMembers` with `membership` set to `invite`.

`removeUser`
:   Remove a person from a room, or cancel an invitation. Required inputs: `roomId` and `userId`. Optional input: `reason`, up to 1,000 characters. Returns an empty object.

    The person can come back after a new invitation. The action fails with HTTP 403 when the person isn't in the room.

    To check the result, use `listMembers` with `membership` set to `leave`.

### Messages [matrix-message-actions]

`listMessages`
:   Read the messages of a room, newest first. Required input: `roomId`. Optional inputs: `limit`, from 1 to 100, with a default of 20, and `from`. Returns `messages`, each with `event_id`, `sender`, `origin_server_ts`, `type`, and `content`, and `end`.

    To read older messages, pass `end` in `from`. Continue until no `end` is returned, because a page can be empty before the start of the room.

    The connector can't read a message whose type is `m.room.encrypted`.

`sendMessage`
:   Send a text message to a room. Required inputs: `roomId` and `message`, which is plain text. Optional inputs:

    - `html`: The same message as HTML. Applications that support HTML show it instead of `message`.
    - `mentionUserIds`: The full Matrix IDs of up to 50 people to notify. By default, the message mentions nobody, even when the text contains a name or `@room`.
    - `mentionRoom`: Set it to `true` to notify everyone in the room. The account needs the power level 50. With a lower level, the server accepts the message but doesn't notify the room.
    - `threadId`: The `event_id` of the first message of a thread, to answer in this thread.
    - `transactionId`: Your own ID for the message, up to 255 characters. Refer to [Avoid duplicates](#matrix-duplicates).

    Returns `event_id`. To check the message, use `listMessages`.

### Avoid duplicates [matrix-duplicates]

A server can post a message or create a room even when the action ends with a timeout or an error. To avoid a second one:

- **Messages:** Give a `transactionId`, such as the ID of the alert followed by the name of the step. When you send again with the same ID in the same room, the server doesn't post a second message and returns the `event_id` of the first one. If the text is different, the server drops the new text without an error. Use another ID for another message. Synapse remembers an ID for 24 hours, and only for the same device ID. Each new login gets another device ID.
- **Rooms:** Give an `alias`, such as the number of the incident. The second call fails with `M_ROOM_IN_USE`, and `getRoom` with the full alias finds the room. The room can also exist after another error, for example when the server of an invited person can't be reached.

## Workflow example [matrix-workflow-example]

This workflow sends an alert to a room only when the account has joined the room and the room isn't encrypted. If the workflow runs twice for the same alert, the room gets one message.

```yaml
name: Send an alert to an unencrypted Matrix room
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        alertId:
          type: string
        roomId:
          type: string
        message:
          type: string
      required:
        - alertId
        - roomId
        - message
steps:
  - name: get_room
    type: matrix.getRoom
    connector-id: <connector-id>
    with:
      roomIdOrAlias: "{{ inputs.roomId }}"

  - name: is_clear_room
    type: if
    condition: 'steps.get_room.output.membership : "join" and not steps.get_room.output.encryption : *'
    steps:
      - name: send_alert
        type: matrix.sendMessage
        connector-id: <connector-id>
        with:
          roomId: "{{ inputs.roomId }}"
          message: "{{ inputs.message }}"
          transactionId: "{{ inputs.alertId }}-send_alert"
    else:
      - name: stop
        type: workflow.fail
        with:
          message: "The room is encrypted, or the account has not joined it. No message was sent."
```

Keep `alertId` in the required inputs. Without a value, every alert would have the same `transactionId`, and Synapse would drop the next alerts that you send to the same room within 24 hours.

When a number such as `limit` or a value such as `mentionRoom` comes from a template, write it with `${{ }}` to keep its type. With `{{ }}`, it becomes text and the action fails. For a text input such as `roomId`, use `{{ }}`.

## Use the connector with products based on Matrix [matrix-products]

The connector works with the homeserver, so it isn't tied to one application. The following products use Matrix:

* [BundesMessenger](https://gitlab.opencode.de/bwi/bundesmessenger/info)
* [BwMessenger](https://messenger.bwi.de/bwmessenger)
* [Element Server Suite](https://element.io/server-suite)
* [Luxchat4Gov](https://mindigital.gouvernement.lu/fr/luxchat4gov.html)
* [Luxchat4Pro](https://www.luxchat.lu/luxchat4pro/)
* [openDesk](https://docs.opendesk.eu/operations/architecture/#elementsynapse-chat--call)
* [Tchap](https://tchap.numerique.gouv.fr/)
* [Tuwunel](https://github.com/matrix-construct/tuwunel)

The Matrix.org Foundation lists other [servers](https://matrix.org/ecosystem/servers/) and [applications](https://matrix.org/ecosystem/clients/).

The connector has been tested only with Synapse, and with none of the products in this list. Before you rely on it with a product based on Matrix, check the following points with the people who run the service:

* **Encryption:** Ask whether you can use rooms without encryption. If the service encrypts every room, don't use the connector with it. If the service encrypts new rooms by default, check each room with `getRoom` before you send a message.
* **Version:** Ask which homeserver the service runs, and compare its version with the [prerequisites](#matrix-prerequisites).
* **Approval:** Ask before you connect {{kib}}. Some services advise against third-party software or don't support it.
* **Account:** Use a service account if the service offers one. Otherwise, create an ordinary account with an email address that the service accepts and that your team reads. On some services, the account of an external person can't create rooms or search for people.
* **Homeserver URL:** Enter the address of the homeserver that holds the account. A service can have several homeservers. To find the address, open `https://<server-name>/.well-known/matrix/client`, where `<server-name>` is the part of the Matrix ID after the first colon. The address is the value of `base_url`. Not every service publishes this page.
* **Access token:** To [get the token](#matrix-api-credentials), use the Matrix ID of the account, not its email address. If the account signs in with single sign-on (SSO), it can need a password first. If the service doesn't accept passwords, ask for an access token that lasts.
* **Expiration:** Ask whether the account or the token expires, and renew them in time. The connector stops working when one of them expires.
* **Message content:** A service can forbid personal data in rooms without encryption. Send a link to the alert in {{kib}}, not names, addresses, or accounts.
* **Invitations:** To use `inviteUser` in a room that the account didn't create, ask whether the account must be a moderator of the room.
* **Rate limits:** Ask for the limits of the service. They can be lower than the Synapse limits in [Usage notes](#matrix-usage-notes).

Then run `createRoom`, `getRoom`, `inviteUser`, and `sendMessage` in a test room. Ask the person you invited to confirm that the room and the message appear in their application, because an application can hide private rooms without encryption.

## Usage notes [matrix-usage-notes]

* The homeserver limits the number of requests and returns HTTP 429 with `M_LIMIT_EXCEEDED` above the limit. By default, Synapse accepts 10 messages in a row, then one every 5 seconds. It lets an account create 10 rooms in a row, then about one per minute.
* `inviteUser` has stricter limits. By default, Synapse accepts 10 invitations in a row for each room and for each sending account. For the same invited person, it accepts only 5 in a row, then one every 5 to 6 minutes. To invite the same people to each incident room, use `inviteUserIds` in `createRoom`, which doesn't count in these limits.
* The server refuses a message over 65,536 bytes with `M_TOO_LARGE`. The limit covers `message`, `html`, and the other fields together.
* Other people write the messages that an agent reads, and a message can contain instructions meant to steer the agent. Review the workflows that you give to such an agent.
* {{kib}} refuses a response over 1 MB by default. `listRooms` can go over this limit when the account is in more than about 1,000 rooms, and `listMembers` in a room with several thousand people. The action then fails with `maxContentLength size of 1048576 exceeded`. In a workflow, raise the limit of the step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).
