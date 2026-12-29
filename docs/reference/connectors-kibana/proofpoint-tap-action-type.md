---
navigation_title: "Proofpoint TAP"
type: reference
description: "Use the Proofpoint TAP connector to read threat events, campaigns, forensic reports, and the most attacked people from Proofpoint Targeted Attack Protection, and to decode rewritten URLs."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Proofpoint TAP connector [proofpoint-tap-action-type]

Use the Proofpoint TAP connector to read the threat events of Proofpoint Targeted Attack Protection (TAP): messages and clicks tied to known threats. It also reads threat summaries, campaigns, and forensic reports, lists the most attacked people and the top clickers, and decodes URL Defense rewritten links. The connector works with Proofpoint TAP, a cloud (SaaS) service, through the TAP API v2 at `https://tap-api-v2.proofpoint.com`. Every action only reads data.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [proofpoint-tap-prerequisites]

Before you create a Proofpoint TAP connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need a Proofpoint TAP subscription and access to the TAP dashboard settings, where service credentials are created.

## Create connectors in {{kib}} [define-proofpoint-tap-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [proofpoint-tap-api-credentials]

The connector uses a TAP service credential: a service principal and a secret. A service credential reads every TAP API that this connector uses, and TAP has no narrower role for it.

1. Sign in to the TAP dashboard.
2. Go to **Settings** → **Connected Applications** and create a service credential.
3. Copy the service principal and the secret. TAP shows the secret only once.

### Connector configuration [proofpoint-tap-connector-configuration]

Proofpoint TAP connectors have the following configuration properties:

Service principal
:   The service principal of the TAP service credential.

Secret
:   The secret of the same service credential.

The connector always calls `https://tap-api-v2.proofpoint.com`, the one TAP API address for every customer. There is no URL to set.

### Connector networking configuration [proofpoint-tap-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use `xpack.actions.allowedHosts`, add `tap-api-v2.proofpoint.com` to it.

### Test connectors [proofpoint-tap-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the last minute of events from the TAP SIEM API (the event feed TAP provides for security information and event management, or SIEM, tools) and confirms the service principal and the secret. An empty minute is a pass. The test uses one call of the daily SIEM quota.

A 401 error means the service principal or the secret is wrong. A 403 error means the credential has no access to this customer's data.

## Connector actions [proofpoint-tap-connector-actions]

TAP counts the calls of each service credential over a rolling 24 hours. A 429 error means the quota of that action is used up. The quota frees up 24 hours after the oldest counted call.

The Proofpoint TAP connector exposes the following actions:

`fetchAllEvents`
:   Fetches every event tied to a known threat in one time window: `messagesDelivered`, `messagesBlocked`, `clicksPermitted`, and `clicksBlocked`, plus `queryEndTime`. Each event carries the threat IDs that `getThreatSummary` and `getForensics` take. Give exactly one window, as described in [Time windows](#proofpoint-tap-time-windows), and optionally `threatType` (one of `url`, `attachment`, or `messageText`) and `threatStatus` (one or more of `active`, `cleared`, and `falsePositive`). Without `threatStatus`, TAP returns `active` and `cleared`.

`fetchDeliveredMessageEvents`
:   Fetches the messages that reached a mailbox while carrying a known threat (`messagesDelivered` and `queryEndTime`). Takes the same inputs as `fetchAllEvents`.

`fetchBlockedMessageEvents`
:   Fetches the messages that TAP blocked because they carried a known threat (`messagesBlocked` and `queryEndTime`). Takes the same inputs as `fetchAllEvents`.

`fetchPermittedClickEvents`
:   Fetches the clicks on malicious URLs that TAP allowed through (`clicksPermitted` and `queryEndTime`). Takes the same inputs as `fetchAllEvents`.

`fetchBlockedClickEvents`
:   Fetches the clicks on malicious URLs that TAP blocked (`clicksBlocked` and `queryEndTime`). Takes the same inputs as `fetchAllEvents`.

`fetchIssues`
:   Fetches the delivered threat messages (`messagesDelivered`) and the permitted malicious clicks (`clicksPermitted`) of one time window, plus `queryEndTime`. Takes the same inputs as `fetchAllEvents`.

`getThreatSummary`
:   Returns the TAP intelligence of one threat ID (`threatId`): its type, category (impostor, malware, phish, or spam), status, severity, actors, families, malware, techniques, and brands. A 404 error means TAP has no threat with this ID.

`getForensics`
:   Returns the forensic reports and indicators of compromise of one threat or one campaign: `generated` and `reports`, each with its `name`, `type`, and `forensics` evidence (`type`, `display`, `malicious`, and `what`). Give exactly one of `threatId` or `campaignId`. With `threatId`, set `includeCampaignForensics: true` to add the forensics of the threat's campaign. TAP allows 50 calls for each threat ID per 24 hours. A 404 error means the ID doesn't exist.

`listCampaignIds`
:   Lists the campaigns active in an `interval` of 30 seconds to 1 day: `campaigns` with `id`, `lastUpdatedAt`, `notable`, and `verticallyTargeted`. Returns one page per call (`size` 1 to 200, default 100, and `page` 1 to 1,000, default 1). To get every campaign, read pages until fewer than `size` campaigns come back. A 404 error means no campaign was active in the interval. TAP allows 50 calls per 24 hours.

`getCampaign`
:   Returns one campaign (`campaignId`): `id`, `name`, `description`, `startDate`, `campaignMembers` (the threats of the campaign), and, when TAP has them, `actors`, `malware` (the campaign's malware families), and `techniques`. A 404 error means the campaign doesn't exist.

`listVeryAttackedPeople`
:   Lists the Very Attacked People of the last 14, 30, or 90 days (`window`): `users` with their identity and `threatStatistics` (`attackIndex` and `families`), `totalVapUsers`, `interval`, `averageAttackIndex`, and `vapAttackIndexThreshold`. One page per call: `size` is 1 to 1,000 (default 100) and `page` is 1 to 1,000 (default 1). The result holds names and email addresses. TAP allows 50 calls per 24 hours.

`listTopClickers`
:   Lists the people who clicked the most malicious links in the last 14, 30, or 90 days (`window`): `users` with their identity and click counts, `totalTopClickers`, and `interval`. The counts come as `clickStatistics` or `threatStatistics`. One page per call: `size` is 1 to 200 (default 100) and `page` is 1 to 1,000 (default 1). The result holds names and email addresses. TAP allows 50 calls per 24 hours.

`decodeUrl`
:   Decodes 1 to 100 URL Defense rewritten links (`urls`, each up to 8,192 characters) to their original destination. Returns `urls` in the order given, each with `encodedUrl`, `decodedUrl`, and `success`, and `error` for a link that can't be decoded. TAP can also return `messageGuid`, the ID of the message that first contained the link. A link that can't be decoded doesn't fail the action.

### Time windows [proofpoint-tap-time-windows]

The six event actions read the events TAP recorded in one window. Give exactly one of:

* `sinceSeconds`: the last 1 to 3,600 seconds.
* `sinceTime`: an ISO 8601 date and time with a time zone within the last hour, such as `2026-12-01T10:00:00Z`. The window ends at the current time.
* `interval`: an ISO 8601 interval, such as `2026-12-01T10:00:00Z/2026-12-01T11:00:00Z` or `PT30M/2026-12-01T11:00:00Z`.

A window can be at most 1 hour. An `interval` must also be at least 30 seconds and can start at most 7 days back. TAP answers with a 400 error otherwise. To read a window older than the last hour, use `interval`.

An empty window returns empty lists and `queryEndTime`. To poll without gaps, start the next window at the returned `queryEndTime`. Windows that overlap can return the same event twice.

The connection test and the event actions other than `fetchPermittedClickEvents` share a quota of 1,800 calls per 24 hours. `fetchPermittedClickEvents` has its own quota of 1,800 calls.

A busy window can return a large result because TAP doesn't page events. Agent Builder cuts a tool result above about 20,000 tokens. When an agent reads events, use a short window.

{{kib}} refuses a response larger than `xpack.actions.maxResponseContentLength` (1 MB by default) with `maxContentLength size of 1048576 exceeded`. To avoid this error, use a shorter window, such as a `sinceSeconds` of 300 to 900. In a workflow, the step can set `max-step-size`, which raises the limit for that one call. On self-managed {{kib}} and {{ech}}, you can also raise `xpack.actions.maxResponseContentLength`, which applies to every connector. On {{serverless-full}}, you can't change it.
