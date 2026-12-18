---
navigation_title: "Microsoft Graph"
type: reference
description: "Call Microsoft Graph from a Kibana workflow with the Microsoft Graph connector. Use the request reference to set the path, query, headers, and body."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Microsoft Graph connector [microsoft-graph-action-type]

The Microsoft Graph connector lets a workflow call the [Microsoft Graph API](https://learn.microsoft.com/en-us/graph/call-api) without a signed-in user. Use it when a product connector doesn't have the action you need. For example, you can count accounts that allow sign-in without retrieving each user's details.

You can use this connector in **Workflows** only.

The connector calls `graph.microsoft.com` in the global Microsoft cloud. It doesn't support national clouds, APIs that require a signed-in user, or other hosts such as the Microsoft Defender for Endpoint API.

## Create connectors in {{kib}} [define-microsoft-graph-ui]

Use separate app registrations and connectors for read-only workflows and workflows that change data. Each workflow can use all the permissions of its connector. Microsoft Entra logs show the activity under the application's service principal.

### Get API credentials [microsoft-graph-api-credentials]

1. In the [Microsoft Entra admin center](https://entra.microsoft.com), go to **Entra ID** → **App registrations** → **New registration**.
2. Enter a name, select **Accounts in this organizational directory only**, and select **Register**.
3. On **Overview**, copy the **Application (client) ID** and **Directory (tenant) ID**.
4. Go to **API permissions** → **Add a permission** → **Microsoft Graph** → **Application permissions**.
5. Add only the [permissions](https://learn.microsoft.com/en-us/graph/permissions-reference) your requests need. Ask an administrator to select **Grant admin consent**.
6. Under **Certificates & secrets**, upload a public certificate or create a client secret. For a certificate, keep the matching private key. For a secret, copy its **Value** before you leave the page.

For example, `User.Read.All` lets the workflow count users. To read a standard group, use `Group.Read.All`. To create a group, use `Group.Create`. To edit a group's description or delete the group, use `Group.ReadWrite.All`, which also lets you read and create groups.

### Connector configuration [microsoft-graph-connector-configuration]

In {{kib}}, go to **{{stack-manage-app}}** → **{{connectors-ui}}** and create a **Microsoft Graph** connector. Enter your **Client ID** and set **Token URL** to `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`. Replace `{tenant-id}` with your directory ID.

Select an authentication method:

- **OAuth Client Credentials (Private Key JWT)** (recommended): Upload the certificate and private key in PEM format. Enter the passphrase if the key is encrypted.
- **OAuth Client Credentials**: Enter the client secret value.

The connector uses the `https://graph.microsoft.com/.default` scope. After you change permissions, grant admin consent again. The connector can reuse an existing token until it expires.

### Test the connector [microsoft-graph-test]

The test checks that Microsoft Entra issued an access token. On success, it returns `{}`. It doesn't identify the tenant or check permissions for a specific request.

To verify the tenant before you change data, use `request` to run `GET /organization` with `Organization.Read.All`. Compare `data.value[0].id` with your **Directory (tenant) ID**.

## Connector actions [microsoft-graph-connector-actions]

`resetUserPassword`
:   Use `microsoft-graph.resetUserPassword` to invalidate a user's current password. This action requires the `User-PasswordProfile.ReadWrite.All` application permission. It doesn't support federated users.

    The only input is `userId` (required), the user's object ID or user principal name. The connector generates a random 32-character password and requires a change at the next sign-in. It doesn't accept or return a password. The user or an administrator must set a new password through self-service password reset or the Microsoft Entra admin center.

    The action returns `status: requested` if Graph accepts the change or `status: notFound` if the user doesn't exist.

`request`
:   Sends one request and returns `status`, `headers`, and `data`. If Graph returns an error, the step fails with the HTTP status and the error details that Graph provides. The connector doesn't follow redirects or fetch additional pages.

The `request` action accepts these inputs:

`path`
:   (Required) A path that starts with `/`, up to 2,048 characters. Omit the host, API version, and query string.

`apiVersion`
:   (Optional) `v1.0` (default) or `beta`. Microsoft can change beta APIs without notice.

`method`
:   (Optional) `GET` (default), `POST`, `PUT`, `PATCH`, or `DELETE`.

`query`
:   (Optional) Up to 30 query parameters. Use strings, numbers, or booleans as values.

`headers`
:   (Optional) `Accept`, `ConsistencyLevel`, `Content-Type`, `If-Match`, `If-None-Match`, or `Prefer`. The connector sets `Authorization`.

`body`
:   (Optional) Up to 256 KiB for `POST`, `PUT`, or `PATCH`. The connector sends strings unchanged and converts other values to JSON. The default content type is `application/json`.

Workflows saves inputs and results in the execution history. Keep secrets out of requests and responses. The connector blocks batch requests and some credential operations, such as `addPassword`. You can use `GET` and `DELETE` on an existing temporary access pass because neither operation returns the pass itself.

After Graph returns HTTP `204`, the next read might still show the old data. For example, a new group member might not appear immediately. Wait a few seconds and retry the read, not the change.

### Read the next page [microsoft-graph-next-page]

If `data` contains `@odata.nextLink`, don't pass the full URL to `path`. Keep the same API version, path, and request headers. Copy the query parameters from the link into `query`. Decode the values once because the connector encodes them when it builds the URL.

For example, if the link ends in `/v1.0/users?$top=10&$skiptoken=abc%3D`, use the following step. Replace `my-graph-connector` with your connector ID and `abc=` with the decoded token from your link.

```yaml
- name: next_users
  type: microsoft-graph.request
  connector-id: my-graph-connector
  with:
    apiVersion: v1.0
    method: GET
    path: /users
    query:
      $top: 10
      $skiptoken: "abc="
```

### Count accounts that allow sign-in [microsoft-graph-example]

This step requires `User.Read.All`. Replace `my-graph-connector` with your connector ID.

```yaml
- name: count_enabled_accounts
  type: microsoft-graph.request
  connector-id: my-graph-connector
  with:
    path: /users/$count
    headers:
      ConsistencyLevel: eventual
    query:
      $filter: "accountEnabled eq true"
```
