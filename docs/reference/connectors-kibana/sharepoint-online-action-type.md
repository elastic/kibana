---
navigation_title: "SharePoint Online"
type: reference
description: "Use the SharePoint Online connector to search across SharePoint sites, pages, drives, and lists using the Microsoft Graph API."
applies_to:
  stack: preview 9.4
  serverless: preview
---

# SharePoint Online connector [sharepoint-online-action-type]

The SharePoint Online connector enables federated search across SharePoint sites, pages, and content using the Microsoft Graph API.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-sharepoint-online-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [sharepoint-online-connector-configuration]

Choose an authentication type when you create the connector. When it's available, the picker lists **Quick Connect OAuth 2.0** first and marks it **Recommended**.

| Authentication type | Acts as | Credentials |
| --- | --- | --- |
| **Quick Connect OAuth 2.0** {applies_to}`stack: preview 9.5+` {applies_to}`serverless: preview` | The signed-in user (read-only) | None. Elastic manages the app. |
| **OAuth 2.0 Authorization Code** | The signed-in user | Authorization URL, token URL, client ID, and client secret from your Microsoft Entra app |
| **OAuth Client Credentials** | The app (no user sign-in) | Token URL, client ID, and client secret from your Microsoft Entra app |
| **OAuth Client Credentials (Private Key JWT)** {applies_to}`stack: preview 9.5+` {applies_to}`serverless: preview` | The app (no user sign-in) | Token URL and client ID from your Microsoft Entra app, plus a certificate and private key (PEM files) and an optional private key passphrase |

#### Quick Connect OAuth 2.0

```{applies_to}
serverless: preview
stack: preview 9.5+
```

Elastic's managed OAuth flow. No app registration is required. The connector acts as the signed-in user and has read-only access to sites and files. An administrator might need to approve the Elastic app and grant it access to specific sites.

Refer to [Quick Connect OAuth 2.0](/reference/connectors-kibana/quick-connect-oauth.md). On self-managed {{kib}}, it needs extra settings. Refer to [Requirements on self-managed {{kib}}](/reference/connectors-kibana/quick-connect-oauth.md#quick-connect-oauth-requirements).

#### OAuth client credentials (app-only auth)

Token URL
:   The OAuth 2.0 token endpoint URL. Use the format: `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`.

Client ID
:   The application (client) ID from your Microsoft Entra app registration.

Client secret
:   The client secret generated for your Microsoft Entra application.

#### OAuth Client Credentials (Private Key JWT) [sharepoint-online-connector-cert-config]

```{applies_to}
stack: preview 9.5+
serverless: preview
```

Token URL
:   `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`.

Client ID
:   The application (client) ID from your Microsoft Entra app registration.

Certificate (PEM)
:   The PEM-encoded public certificate uploaded to the app registration. Upload the `.pem` file.

Private key (PEM)
:   The PEM-encoded private key that matches the certificate. Upload the `.pem` file.

Private key passphrase
:   Optional. Set this only when the private key is encrypted.

#### OAuth 2.0 Authorization Code (delegated auth)

Authorization URL
:   The Microsoft Entra ID authorization endpoint. Use the format: `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/authorize`. Replace `{tenant-id}` with your Microsoft Entra tenant ID.

Token URL
:   The Microsoft Entra ID token endpoint. Use the format: `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`. Replace `{tenant-id}` with your Microsoft Entra tenant ID.

## Test connectors [sharepoint-online-action-configuration]

You can test connectors when you create or edit the connector in {{kib}}. The test verifies connectivity by accessing the root SharePoint site.

The SharePoint Online connector has the following actions:

Search
:   Search for content across SharePoint sites, lists, and drives using the Microsoft Graph Search API.
    - `query` (required): The search query string.
    - `entityTypes` (optional): Array of entity types to search. Valid values: `site`, `list`, `listItem`, `drive`, `driveItem`. Defaults to `site`.
    - `region` (optional): Search region (`NAM`, `EUR`, `APC`, `LAM`, `MEA`). Only used with app-only (client credentials or certificate) auth; omit when using delegated (authorization code) auth to avoid errors.
    - `from` (optional): Offset for pagination.
    - `size` (optional): Number of results to return.

Get all sites
:   List all SharePoint sites. With app-only (client credentials or certificate) auth, returns all sites the app can access. With delegated (authorization code) auth, searches accessible sites — pass a keyword or omit for a wildcard search.
    - `search` (optional): Keyword to filter sites by name. Only used with delegated auth; ignored with app-only auth.

Get site
:   Get a single site by ID or relative URL.
    - `siteId` (optional): Site ID.
    - `relativeUrl` (optional): Relative URL path (for example, `contoso.sharepoint.com:/sites/site-name`).

Get site pages
:   List pages for a site.
    - `siteId` (required): The site ID.

Get site page contents
:   Get page content (including `canvasLayout`) for a site page.
    - `siteId` (required): The site ID.
    - `pageId` (required): The page ID.

Get site drives
:   List drives for a site.
    - `siteId` (required): The site ID.

Get site lists
:   List lists for a site.
    - `siteId` (required): The site ID.

Get site list items
:   List items for a site list.
    - `siteId` (required): The site ID.
    - `listId` (required): The list ID.

Get drive items
:   List items in a drive by `driveId` (optionally by path). Returns metadata including `@microsoft.graph.downloadUrl`.
    - `driveId` (required): The drive ID.
    - `path` (optional): Path relative to drive root.

Download drive item (text)
:   Download a drive item by `driveId` and `itemId`, returning text content only.
    - `driveId` (required): The drive ID.
    - `itemId` (required): The drive item ID.

Download item from URL
:   Download item content from a pre-authenticated `downloadUrl`, returning base64.
    - `downloadUrl` (required): A pre-authenticated download URL.

Call Graph API
:   Call a Microsoft Graph v1.0 endpoint by path only.
    - `method` (required): HTTP method, `GET` or `POST`.
    - `path` (required): Graph path starting with `/v1.0/` (for example, `/v1.0/me`).
    - `query` (optional): Query parameters (for example, `$top`, `$filter`).
    - `body` (optional): Request body (for `POST`).

::::{tip}
Use `getDriveItems` to fetch metadata and `downloadUrl`, decide which items are worth retrieving, then call `downloadItemFromURL` for the selected items. This avoids extra round trips to fetch download metadata.
::::

## Connector networking configuration [sharepoint-online-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

## Get API credentials [sharepoint-online-api-credentials]

### Quick Connect OAuth 2.0

No setup required. Select **Quick Connect OAuth 2.0** when you create the connector in {{kib}} and follow the authorization prompt to grant Elastic access to your SharePoint Online sites. Your Microsoft 365 administrator might need to grant consent for the Elastic app. Refer to [Quick Connect OAuth 2.0](/reference/connectors-kibana/quick-connect-oauth.md).

### OAuth client credentials (app-only auth)

To use app-only authentication, register an application in Microsoft Entra (formerly Azure Active Directory):

1. Go to the [Azure Portal](https://portal.azure.com/).
2. Go to **Microsoft Entra ID** > **App registrations**.
3. Select **New registration**.
4. Enter a name for your application.
5. Select **Accounts in this organizational directory only**.
6. Select **Register**.
7. In your app registration, go to **API permissions**.
8. Select **Add a permission** > **Microsoft Graph** > **Application permissions**.
9. Add the following permissions:
   - `Sites.Read.All` — Read items in all site collections.
   - `Files.Read.All` — Read all files the user can access.
10. Select **Grant admin consent** for your organization.
11. In your app registration, go to **Certificates & secrets**.
12. Select **New client secret**.
13. Enter a description and select an expiration period.
14. Select **Add**.
15. Copy the secret value immediately (you cannot view it again after you leave the page).
16. Enter the following values when configuring the connector in {{kib}}:
    - **Token URL**: `https://login.microsoftonline.com/{your-tenant-id}/oauth2/v2.0/token` (find your tenant ID in the **Overview** section of your app registration).
    - **Client ID**: Found in the **Overview** section (also called Application ID).
    - **Client secret**: The value you copied in step 15.

### OAuth Client Credentials (Private Key JWT) [sharepoint-online-cert-credentials]

```{applies_to}
stack: preview 9.5+
serverless: preview
```

To use certificate-based app-only authentication, register an application in Microsoft Entra:

1. Go to the [Azure Portal](https://portal.azure.com/).
2. Go to **Microsoft Entra ID** > **App registrations**.
3. Select **New registration**.
4. Enter a name for your application.
5. Select **Accounts in this organizational directory only**.
6. Select **Register**.
7. In your app registration, go to **API permissions**.
8. Select **Add a permission** > **Microsoft Graph** > **Application permissions**.
9. Add the following permissions:
   - `Sites.Selected` — Read items in selected site collections.
   - `Files.Read.All` — Read files in all site collections.
10. Select **Grant admin consent** for your organization.
11. Generate a certificate and matching private key. For example, with OpenSSL:
    ```bash
    openssl req -x509 -newkey rsa:2048 -nodes \
      -keyout private_key.pem \
      -out certificate.pem \
      -days 365 \
      -subj "/CN=kibana-sharepoint-connector"
    ```
12. In your app registration, go to **Certificates & secrets** > **Certificates** > **Upload certificate**.
13. Upload the `.pem` public certificate from the previous step.
14. Enter the following values when configuring the connector in {{kib}}:
    - **Token URL**: `https://login.microsoftonline.com/{your-tenant-id}/oauth2/v2.0/token`
    - **Client ID**: Found in the **Overview** section (also called Application ID).
    - **Certificate (PEM)**: upload `certificate.pem`.
    - **Private key (PEM)**: upload `private_key.pem`.
    - **Private key passphrase**: only if you generated an encrypted private key.

### OAuth 2.0 Authorization Code (delegated auth)

To use delegated (per-user) authentication, register an application and configure the Authorization Code flow:

1. Go to the [Azure Portal](https://portal.azure.com/).
2. Go to **Microsoft Entra ID** > **App registrations**.
3. Select **New registration**.
4. Enter a name for your application.
5. Select **Accounts in this organizational directory only**.
6. Under **Redirect URI**, select **Web** and enter your {{kib}} redirect URI (for example, `https://your-kibana-url/api/actions/connector/_oauth_callback`).
7. Select **Register**.
8. In your app registration, go to **API permissions**.
9. Select **Add a permission** > **Microsoft Graph** > **Delegated permissions**.
10. Add the following permissions:
    - `Sites.Selected` — Read items in selected site collections.
    - `Files.Read.All` — Read all files the user can access.
    - `offline_access` — Maintain access through refresh tokens.
11. In your app registration, go to **Certificates & secrets**.
12. Select **New client secret**.
13. Enter a description and select an expiration period.
14. Select **Add**.
15. Copy the secret value immediately.
16. Enter the following values when configuring the connector in {{kib}}:
    - **Authorization URL**: `https://login.microsoftonline.com/{your-tenant-id}/oauth2/v2.0/authorize`
    - **Token URL**: `https://login.microsoftonline.com/{your-tenant-id}/oauth2/v2.0/token`
    - **Client ID**: Found in the **Overview** section (also called Application ID).
    - **Client secret**: The value you copied in step 15.

::::{note}
With delegated auth, the connector operates on behalf of the user who completes the authorization flow. The `getAllSites` action uses a search-based fallback (instead of `/sites/getAllSites`) and the `search` action does not support the `region` parameter.
::::
