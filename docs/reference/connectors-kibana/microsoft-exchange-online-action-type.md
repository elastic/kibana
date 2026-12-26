---
navigation_title: "Microsoft Exchange Online"
type: reference
description: "Use the Microsoft Exchange Online connector to search and read mail across mailboxes, move, report, or soft-delete messages, send notifications, and review or disable inbox rules."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Microsoft Exchange Online connector [microsoft-exchange-online-action-type]

The Microsoft Exchange Online connector uses the [Microsoft Graph API](https://learn.microsoft.com/en-us/graph/overview) to work with the mailboxes of a Microsoft 365 tenant. It signs in as an application, so one connector can reach every mailbox the application is allowed to read. Use it to investigate a reported email, remove a phishing message from a mailbox, and look for inbox rules that forward or hide mail. The connector supports Exchange Online in the Microsoft 365 global cloud. It doesn't support Exchange Server on-premises or the Microsoft national clouds.

You can use this connector in **Agent Builder** and **Workflows**. The actions marked _(Not exposed to agents)_ delete or report a message, send email, or change a mailbox rule, so they aren't available to agents. Workflows can use them, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Agents can still use `moveMessage` to move a message to any folder, including **Deleted Items**, where the user can recover it.

This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change mail, if the application permissions allow them.

## Prerequisites [microsoft-exchange-online-prerequisites]

- An Exchange Online tenant in the Microsoft 365 global cloud.
- An Enterprise license in {{kib}}.
- A Microsoft Entra role that can create an app registration, such as Application Administrator, and a Privileged Role Administrator or Global Administrator to grant admin consent.
- An Exchange administrator, if you want to limit the mailboxes the application can reach.

## Create connectors in {{kib}} [define-microsoft-exchange-online-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [microsoft-exchange-online-required-permissions]

Grant `User.Read.All` in Microsoft Entra. Grant each other permission either in Microsoft Entra, for every mailbox, or as the Exchange application role of the same name, for example `Application Mail.Read`, to limit the mailboxes. Refer to [Limit the mailboxes the application can reach](#microsoft-exchange-online-mailbox-scope).

| Permission | Required for |
| ---------- | ------------ |
| `User.Read.All` | `listMailboxes` and the connection test |
| `Mail.Read` | `searchMessages`, `listMessages`, `getMessage`, `getMessageAsEml`, `listAttachments`, `getAttachment`, `listFolders` |
| `Mail.ReadWrite` | `createFolder`, `moveMessage`, `deleteMessage`, `updateMessageStatus`, `reportMessage` |
| `Mail.Send` | `sendMessage`. Granted in Microsoft Entra, it lets the application send as any user in the tenant. |
| `MailboxSettings.Read` | `listMailboxRules`, `getMailboxRule` |
| `MailboxSettings.ReadWrite` | `disableMailboxRule` |

### Get API credentials [microsoft-exchange-online-api-credentials]

The connector calls Microsoft Graph, so the application needs **Microsoft Graph** application permissions. Permissions added under another API, such as **Office 365 Exchange Online**, don't apply to these calls.

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com) as at least an Application Administrator.
2. Go to **Entra ID** → **App registrations** and select **New registration**. Enter a name, make sure **Accounts in this organizational directory only** is selected, then select **Register**.
3. On the **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID**.
4. Go to **API permissions**, select **Add a permission**, and select **Microsoft Graph** → **Application permissions**. Add `User.Read.All`, which the connection test and `listMailboxes` need. A Privileged Role Administrator or Global Administrator must then select **Grant admin consent**.
5. Give the application the mail permissions from [Required permissions](#microsoft-exchange-online-required-permissions) for the actions you use, in one of two ways:
    - To limit the application to some mailboxes (recommended), don't add the mail permissions here. An Exchange administrator assigns them in Exchange Online instead, as described in [Limit the mailboxes the application can reach](#microsoft-exchange-online-mailbox-scope).
    - To let the application reach every mailbox in the tenant, add the mail permissions here as application permissions and grant admin consent.
6. Add a credential:
    - For a client secret: select **Certificates & secrets** → **Client secrets**, select **New client secret**, and copy the secret's **Value**. The admin center shows it only once.
    - For a certificate: select **Certificates & secrets** → **Certificates**, select **Upload certificate**, and upload the public certificate. Keep the matching private key for {{kib}}.
7. In {{kib}}, create the connector with the client ID, tenant ID, and credential from the previous steps. For the fields, refer to [Connector configuration](#microsoft-exchange-online-connector-configuration).

For more information, refer to [Register an application](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) and [Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference).

### Limit the mailboxes the application can reach [microsoft-exchange-online-mailbox-scope]

A mail permission granted in Microsoft Entra lets the application reach every mailbox in the tenant. We recommend limiting the application to the mailboxes it needs with [Role Based Access Control for Applications in Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac):

1. In Exchange Online PowerShell, an Exchange administrator creates a service principal for the application (`New-ServicePrincipal`) and a management scope that holds the mailboxes (`New-ManagementScope`), or uses an administrative unit.
2. The administrator assigns the Exchange application roles for the actions you use with `New-ManagementRoleAssignment`, scoped to those mailboxes: `Application Mail.Read`, `Application Mail.ReadWrite`, `Application Mail.Send`, `Application MailboxSettings.Read`, or `Application MailboxSettings.ReadWrite`.
3. Remove the `Mail.*` and `MailboxSettings.*` permissions from the app registration in Microsoft Entra, if they were added. Microsoft combines both grants, so while the Microsoft Entra permission exists, the scoped role for the same permission doesn't limit anything.

`User.Read.All` is granted only in Microsoft Entra and can't be limited to some mailboxes. The connection test and `listMailboxes` read the users of the whole tenant. Changes to the Exchange role assignments take from 30 minutes to 2 hours to apply. After that, a mailbox outside the scope returns a `403` error.

### Connector configuration [microsoft-exchange-online-connector-configuration]

Microsoft Exchange Online connectors have the following configuration properties:

Authentication
:   Both methods use an app registration in your tenant with application permissions and admin consent:

    - **OAuth Client Credentials**: the **Token URL** (`https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`, with `{tenant-id}` replaced by your tenant ID), **Client ID**, and **Client secret**. The token URL must use HTTPS.
    - **OAuth Client Credentials (Private Key JWT)**: the **Token URL**, **Client ID**, and an uploaded **Certificate (PEM)** and **Private key (PEM)**, instead of a client secret. Use the certificate you uploaded to the app registration. If the private key is encrypted, also enter the **Private key passphrase**. The connector signs the assertion with PS256 and identifies the certificate by its SHA-256 thumbprint.

    The connector calls the global Microsoft Graph service (`https://graph.microsoft.com/v1.0`) with the `https://graph.microsoft.com/.default` scope.

### Connector networking configuration [microsoft-exchange-online-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [microsoft-exchange-online-action-configuration]

You can test connectors when you create or edit the connector in {{kib}}. The test requests a token and lists one user, which needs the `User.Read.All` application permission. It doesn't need a mailbox.

## Connector actions [microsoft-exchange-online-connector-actions]

Every action except `listMailboxes` takes a `mailbox`: the user's object ID or user principal name, for example `analyst@contoso.com`. Message IDs belong to one mailbox and change when a message moves to another folder. `moveMessage` and `deleteMessage` return the new ID. Use that ID for later actions. `reportMessage` doesn't return the new ID.

Folder inputs accept a folder ID from `listFolders` or a well-known folder name: `inbox`, `junkemail`, `deleteditems`, `drafts`, `sentitems`, or `archive`.

### Messages

`searchMessages`
:   Searches one mailbox with a Keyword Query Language (KQL) query, for example `from:attacker@evil.com` or `subject:invoice`. Returns message metadata: `id`, `subject`, `from`, `receivedDateTime`, `parentFolderId`, `internetMessageId`, and more. A search returns at most 1,000 results in total.
    - `mailbox` (required): The mailbox to search.
    - `query` (required): KQL search text. The connector puts it in double quotes, as Microsoft Graph requires.
    - `folderId` (optional): Search only this folder.
    - `top` (optional): Page size, 1 to 1,000. Defaults to 10.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

`listMessages`
:   Lists the messages of a mailbox, or of one folder, with an optional OData filter and sort order. Returns message metadata. Without `filter` and `orderby`, the newest messages come first.
    - `mailbox` (required): The mailbox.
    - `folderId` (optional): List only this folder. Without it, the action lists messages from all folders.
    - `filter` (optional): OData filter, for example `from/emailAddress/address eq 'attacker@evil.com'`.
    - `orderby` (optional): OData sort order, for example `receivedDateTime desc`. Every property in `orderby` must also appear in `filter`, in the same order and before any other property, or Microsoft Graph can return a `400` `InefficientFilter` error.
    - `top` (optional): Page size, 1 to 1,000. Defaults to 10.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

`getMessage`
:   Gets one message with its sender, recipients, Internet message headers, body, flag, read state, and folder.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.

`getMessageAsEml`
:   Gets the raw MIME content of one message as `.eml` text in the `eml` field.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.

`listAttachments`
:   Lists the attachments of a message: `id`, `name`, `contentType`, `size` in bytes, `isInline`, `lastModifiedDateTime`, and the attachment kind (`@odata.type`). The content isn't included.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

`getAttachment`
:   Gets one attachment. A file attachment returns its content as base64 in `contentBytes`. A link attachment has no content.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.
    - `attachmentId` (required): The attachment ID from `listAttachments`.
    - `expandItem` (optional): Set to `true` to return the attached message, contact, or event of an item attachment. Defaults to `false`.

`moveMessage`
:   Moves a message to another folder. Returns the moved message with its new `id`, `subject`, `from`, `receivedDateTime`, `parentFolderId`, and `internetMessageId`.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.
    - `destinationId` (required): The destination folder ID or well-known folder name.

`deleteMessage` _(Not exposed to agents)_
:   Moves a message to the **Deleted Items** folder, where the user can still recover it. The connector never deletes a message permanently. Returns the moved message with its new ID.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.

`updateMessageStatus`
:   Marks a message read or unread, sets its flag, or both. Returns the message's `id`, `isRead`, and `flag`.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.
    - `isRead` (optional): `true` for read, `false` for unread.
    - `flagStatus` (optional): `notFlagged`, `flagged`, or `complete`.

    Pass `isRead`, `flagStatus`, or both. Setting `flagStatus` sends a new flag, which can clear a start or due date already set on the message's flag.

`reportMessage` _(Not exposed to agents)_
:   Reports a message to Microsoft as phishing, junk, or not junk, which helps train mail filtering. You can't withdraw a report. Returns the Microsoft Graph result, for example `properties: [{ key: "Status", value: "Success" }]`, not the message.
    - `mailbox` (required): The mailbox.
    - `messageId` (required): The message ID.
    - `reportAction` (required): `phish`, `junk`, or `notJunk`.
    - `moveMessage` (optional): Set to `true` to also move the message: `phish` and `junk` to **Junk Email**, `notJunk` to **Inbox**. Defaults to `false`. The message moves right away and gets a new ID, which the result doesn't include. To find the new ID, take the `internetMessageId` from `getMessage` or a list action. Then call `listMessages` with `folderId` set to `junkemail` (for `phish` and `junk`) or `inbox` (for `notJunk`) and the filter `internetMessageId eq '<internetMessageId>'`. Without `folderId`, the filter can also match other copies of the message, such as the sender's copy in **Sent Items**.

### Folders, mail, and mailboxes

`listFolders`
:   Lists the top-level mail folders of a mailbox: `id`, `displayName`, `parentFolderId`, `childFolderCount`, `totalItemCount`, `unreadItemCount`, and `isHidden`. Child folders aren't listed.
    - `mailbox` (required): The mailbox.
    - `includeHidden` (optional): Set to `true` to include hidden folders. Defaults to `false`.
    - `top` (optional): Page size, 1 to 1,000. Defaults to 10.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

`createFolder`
:   Creates a top-level mail folder, for example a quarantine folder to move messages to. Returns the new folder, including its `id` and `displayName`. When a folder with that name already exists, the action fails with the Microsoft Graph error. To find the existing folder, use `listFolders`.
    - `mailbox` (required): The mailbox.
    - `displayName` (required): The folder name.

`sendMessage` _(Not exposed to agents)_
:   Sends an email from a mailbox, for example to tell a user that a phishing email was removed. The message is saved to the sender's **Sent Items** folder. Returns `accepted: true` when Microsoft Graph accepts the message, which doesn't confirm delivery.
    - `mailbox` (required): The sending mailbox.
    - `to` (required): 1 to 50 recipient email addresses.
    - `subject` (required): The subject.
    - `body` (required): The body, as text or HTML.
    - `contentType` (optional): `text` (default) or `html`.

    With `Mail.Send` granted in Microsoft Entra, the application can send as any user in the tenant. To limit the mailboxes it can send from, refer to [Limit the mailboxes the application can reach](#microsoft-exchange-online-mailbox-scope).

`listMailboxes`
:   Lists the users of the tenant that have an email address: `id`, `displayName`, `mail`, `userPrincipalName`, and `accountEnabled`, with the total in `@odata.count`. A user with an address can still have no Exchange Online mailbox. Mailbox actions then fail with `404`.
    - `filter` (optional): Extra OData filter, combined with `mail ne null`, for example `endsWith(mail,'@contoso.com')`.
    - `top` (optional): Page size, 1 to 999. Defaults to 100.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

### Inbox rules

`listMailboxRules`
:   Lists the inbox rules of a mailbox with their conditions, exceptions, and actions, such as `forwardTo`, `redirectTo`, `delete`, and `moveToFolder`. A rule that forwards mail outside the organization, or deletes or hides mail, is a common sign of a compromised mailbox. Rules that an Exchange administrator sets for the whole organization aren't listed.
    - `mailbox` (required): The mailbox.
    - `nextLink` (optional): The `@odata.nextLink` of the previous page, to get the next page. Send it with the same other inputs.

`getMailboxRule`
:   Gets one inbox rule.
    - `mailbox` (required): The mailbox.
    - `ruleId` (required): The rule ID from `listMailboxRules`.

`disableMailboxRule` _(Not exposed to agents)_
:   Turns off one inbox rule without deleting it. The connector can't turn a rule back on: if the rule was legitimate, the user turns it on again in Outlook, or an Exchange administrator runs `Enable-InboxRule`. Returns the rule's `id`, `displayName`, and `isEnabled`. A read-only rule can't be changed, and the action fails with the Microsoft Graph error.
    - `mailbox` (required): The mailbox.
    - `ruleId` (required): The rule ID from `listMailboxRules`.

### Paging, errors, and limits [microsoft-exchange-online-limits]

- List actions return one page and, when more items exist, `@odata.nextLink`. To get the next page, send that value as `nextLink` with the same other inputs, including `top`. The connector takes only the paging position from the link: the mailbox, folder, filter, and fields come from the inputs of the action. You can also narrow the result with `filter`, `folderId`, or a more specific query, or increase `top`. `searchMessages` returns at most 1,000 results in total.
- When Microsoft Graph returns an error, the action fails with the HTTP status, the Microsoft Graph error code, and its message.
- Microsoft Graph limits how many requests an application can send to one mailbox. A throttled action fails with `429`. Run it again after the time in the `Retry-After` header.
- A response larger than `xpack.actions.maxResponseContentLength` (1 MB by default) fails. This can happen with `getMessageAsEml` and `getAttachment`. Check the size with `listAttachments` first, or increase the setting.
