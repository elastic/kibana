---
navigation_title: "Google Calendar"
type: reference
description: "Use the Google Calendar connector to search and access events and calendars in Google Calendar."
applies_to:
  serverless: preview
  stack: preview 9.4
---

# Google Calendar connector [google-calendar-action-type]

The Google Calendar connector enables searching and accessing events and calendars in Google Calendar.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-google-calendar-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [google-calendar-connector-configuration]

Google Calendar connectors support the following authentication types:

Quick Connect OAuth 2.0 (recommended) {applies_to}`serverless: preview` {applies_to}`stack: preview 9.6+, experimental =9.5`
:   Elastic's managed OAuth flow for Google Calendar. This is the recommended option. Grants `calendar.readonly` access. No app setup is required. Select this option and authorize access through Elastic. Refer to [Quick Connect OAuth 2.0](/reference/connectors-kibana/quick-connect-oauth.md).

    {applies_to}`stack: experimental =9.5` To use it on self-managed {{kib}}, set `xpack.actions.auth.ears.enableExperimental` to `true`. The other required settings are in [Requirements on self-managed {{kib}}](/reference/connectors-kibana/quick-connect-oauth.md#quick-connect-oauth-requirements).

OAuth 2.0 Authorization Code
:   Uses a **Web application** OAuth client in Google Cloud. In {{kib}} you provide:

    - **Client ID** and **Client secret**: from that OAuth client
    - **Redirect URI**: register {{kib}}’s OAuth callback in Google Cloud (see **Get API credentials**)

    The connector automatically uses the correct Google OAuth endpoints and scope (`https://www.googleapis.com/auth/calendar.readonly`).

::::{applies-switch}
:::{applies-item} serverless: preview

Bearer token
:   Not offered when you create a new connector. A connector that already uses a bearer token keeps working. See [Bearer token (manual, short-lived)](#google-calendar-bearer-token).

:::
:::{applies-item} stack: preview 9.5

Bearer token
:   Not offered when you create a new connector. A connector that already uses a bearer token keeps working. See [Bearer token (manual, short-lived)](#google-calendar-bearer-token).

:::
:::{applies-item} stack: preview =9.4

Bearer token
:   A Google OAuth 2.0 access token with Google Calendar API scopes. Select **Bearer token** when you create the connector. See **Get API credentials**.

:::
::::

## Test connectors [google-calendar-action-configuration]

You can test connectors when you create or edit the connector in {{kib}}. The test verifies connectivity by fetching the authenticated user's calendar list from the Google Calendar API.

The Google Calendar connector has the following actions:

Search events
:   Search for events in Google Calendar by keywords. Matches against event summary, description, location, and attendee names.
    - `query` (required): Free text search terms to find events (for example, `team standup`, `budget review`, `John Smith`).
    - `calendarId` (optional): Calendar ID to search. Use `primary` for the user's primary calendar, a specific calendar ID from list calendars, or a person's email address to access their calendar. Defaults to `primary`.
    - `timeMin` (optional): Lower bound (inclusive) for event start time as an RFC3339 timestamp (for example, `2024-01-01T00:00:00Z`).
    - `timeMax` (optional): Upper bound (exclusive) for event start time as an RFC3339 timestamp (for example, `2024-12-31T23:59:59Z`).
    - `maxResults` (optional): Maximum number of events to return (1 to 2500). Defaults to 50.

Get event
:   Retrieve full details of a specific event by its ID, including recurrence info, conference links, and attachments.
    - `eventId` (required): The ID of the event to retrieve.
    - `calendarId` (optional): Calendar ID containing the event. Use `primary` for the user's primary calendar, or a person's email address to access their calendar. Defaults to `primary`.

List calendars
:   List all calendars accessible to the authenticated user, including calendar ID, name, description, access role, and time zone.
    - `pageToken` (optional): Pagination token from a previous response.

List events
:   List events from a calendar, optionally filtered by time range.
    - `calendarId` (optional): Calendar ID to list events from. Use `primary` for the user's primary calendar, or a person's email address to access their calendar. Defaults to `primary`.
    - `timeMin` (optional): Lower bound (inclusive) for event start time as an RFC3339 timestamp.
    - `timeMax` (optional): Upper bound (exclusive) for event start time as an RFC3339 timestamp.
    - `maxResults` (optional): Maximum number of events to return (1 to 2500). Defaults to 50.
    - `pageToken` (optional): Pagination token from a previous response.
    - `orderBy` (optional): Sort order: `startTime` (chronological, default) or `updated` (last modification time).

Free/Busy
:   Check free/busy availability for one or more people or calendars over a time range. More token-efficient than listing full events when you only need to know if someone is available.
    - `timeMin` (required): Start of the time interval to check as an RFC3339 timestamp (for example, `2024-01-15T09:00:00Z`).
    - `timeMax` (required): End of the time interval to check as an RFC3339 timestamp (for example, `2024-01-15T18:00:00Z`).
    - `calendarIds` (required): List of calendar IDs to check availability for. Use `primary` for the user's own calendar, or a person's email address to check their availability.
    - `timeZone` (optional): Time zone for the query. Defaults to UTC.

## Connector networking configuration [google-calendar-connector-networking-configuration]

Use the **Action configuration settings** in the configuration reference for alerting to customize connector networking,
such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use
`xpack.actions.customHostSettings` to set per-host configurations.

## Get API credentials [google-calendar-api-credentials]

### Quick Connect OAuth 2.0

```{applies_to}
serverless: preview
stack: preview 9.6+, experimental =9.5
```

No Google OAuth app registration is required. On self-managed {{kib}}, [configure the Elastic-managed OAuth service](/reference/connectors-kibana/quick-connect-oauth.md#quick-connect-oauth-requirements) first. Then select **Quick Connect OAuth 2.0** when creating the connector in {{kib}} and follow the 
authorization prompt to grant Elastic access to your Google Calendar.

### OAuth 2.0 Authorization Code

Use this path when you select **OAuth 2.0 Authorization Code** in {{kib}}. Create a **Web application** OAuth client with
**Authorized JavaScript origins** and **Authorized redirect URIs** (standard Google web-app OAuth pattern).

Start in **[Google Cloud Console](https://console.cloud.google.com/)**. 

1. Select or create a project. Enable the **Google Calendar API** (**APIs & Services** > **Library**).
2. Open **APIs & Services** > **OAuth consent screen**.
  - Create OAuth Client
  - Select Web Application,
  - The **Name** can be something like 'Elastic' or 'Kibana'
  - Under **Authorized JavaScript origins**, add the base origin of your {{kib}} deployment (scheme, host, and port only—for
    example `https://my-kibana.example.com`).
  - Under **Authorized redirect URIs**, add {{kib}}’s connector OAuth callback for your host. Copy the pattern below and
    substitute your public {{kib}} hostname:
    ```text
    https://<your-kibana-host>/api/actions/connector/_oauth_callback
    ```
3. Open **APIs & Services** > **Data Access** and choose scopes your integration needs (at minimum the readonly scopes
   the connector uses by default:
   `https://www.googleapis.com/auth/calendar.readonly`, or broader scopes if your policy allows).
4. Save the client. Copy **Client ID** and **Client secret** into the connector in {{kib}}. The connector automatically
   configures the correct Google OAuth endpoints and scope.

### Bearer token (manual, short-lived) [google-calendar-bearer-token]

:::{note}
:applies_to: {"stack": "preview 9.5+", "serverless": "preview"}
**Bearer token** is not offered when you create a new Google Calendar connector. Use these steps only for a connector that already uses a bearer token. That connector keeps working.
:::

To use **Bearer token** authentication, obtain a Google OAuth 2.0 access token with Calendar API scopes, for example through
Google’s OAuth 2.0 Playground.

1. Open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground/).
2. In the list of APIs, select **Calendar API v3** and select the `https://www.googleapis.com/auth/calendar.readonly` scope (or `https://www.googleapis.com/auth/calendar` for full access).
3. Select **Authorize APIs** and sign in with your Google account.
4. Select **Exchange authorization code for tokens**.
5. Copy the **Access token** and enter it in the **Token** field for a connector that uses **Bearer token**.

::::{note}
OAuth 2.0 Playground tokens expire after about an hour. For production, prefer **OAuth 2.0 Authorization Code** in {{kib}}
so tokens can be refreshed, or implement your own refresh flow when using bearer tokens.
::::
