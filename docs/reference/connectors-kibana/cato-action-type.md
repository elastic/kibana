---
navigation_title: "Cato Networks"
type: reference
description: "Use the Cato Networks connector to block destinations, quarantine users, isolate hosts, revoke sessions, and read XDR stories, events, sites and policy rules."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cato Networks connector [cato-action-type]

The Cato Networks connector connects {{kib}} to the Cato SASE Cloud through the Cato GraphQL API. Use it to contain a threat: add a domain or IP address to a block list, quarantine a user, isolate a host, or sign a user out. Use it to investigate: read Extended Detection and Response (XDR) stories, the events feed, sites and the rules of the firewall and client connectivity policies.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Eleven actions aren't available to agents. Ten of them change data in Cato: `addDestination`, `removeDestination`, `createContainer`, `revokeUserSession`, `quarantineUser`, `unquarantineUser`, `isolateHost`, `releaseHost`, `addStoryComment` and `publishPolicy`. The eleventh, `listEvents`, can return up to 3,000 events per call, which can be too large for an agent. You can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

## Prerequisites [cato-prerequisites]

Before you use the connector, make sure you have:

* A Cato API key with the permissions your actions need. Refer to [Get API credentials](#cato-api-credentials).
* The Cato XDR license, for the story actions `listStories`, `getStory` and `addStoryComment`.
* The events feed turned on in the Cato Management Application, for `listEvents`.

## Create connectors in {{kib}} [define-cato-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cato-api-credentials]

1. In the Cato Management Application, go to **Administration** → **API Management** and create a service API key.
2. Give the key the permissions in [Required permissions](#cato-required-permissions).
3. If you restrict the key to source IP addresses, add the outbound addresses of {{kib}}.
4. Copy the key.

### Required permissions [cato-required-permissions]

Give the key Viewer permission on each area whose read actions you use, and Editor permission on each area whose actions change data. Actions that change a rule also read it first, so they need both.

| Cato area | Viewer | Editor |
|---|---|---|
| Containers | `listContainers`, `listDestinations` | `addDestination`, `removeDestination`, `createContainer` |
| Users | `lookupUser` | `revokeUserSession` |
| Client Connectivity policy | `listFirewallRules`, `quarantineUser`, `unquarantineUser` | `quarantineUser`, `unquarantineUser`, `publishPolicy` |
| Internet Firewall and WAN Firewall policies | `listFirewallRules`, `isolateHost`, `releaseHost` | `isolateHost`, `releaseHost`, `publishPolicy` |
| Stories | `listStories`, `getStory` | `addStoryComment` |
| Events | `listEvents` | |
| Sites | `listSites` and the connector test | |

### Prepare Cato for the containment actions [cato-prepare]

Do this once, in the Cato Management Application:

1. Create an IP range container and a domain container (or use `createContainer`), and use each one as the destination of an Internet Firewall block rule. A container blocks nothing until a rule uses it.
2. Create a Client Connectivity rule that blocks its source users, with one placeholder user in its source list. Note the rule ID.
3. Create an Internet Firewall block rule and a WAN Firewall block rule, each with one placeholder IP address in its source list. Note both rule IDs.
4. Publish each policy you changed in steps 1 to 3.

Keep the placeholder entries. A block rule with an empty source matches every user or every address, so the connector never empties the source of a rule.

Keep these rules and their policies enabled. The containment actions change the rule's source list and don't check whether the rule or its policy is enabled, so a disabled rule blocks nothing.

Container changes made by `addDestination` and `removeDestination` take effect without a policy publish. Rule changes made by `quarantineUser`, `unquarantineUser`, `isolateHost` and `releaseHost` stay pending in the policy's working copy until the policy is published, and the connector's actions don't publish. After such an action, run `publishPolicy` for each policy in its `policiesToPublish` output (in a workflow, as the next step). Publishing applies every pending change of that policy, including changes that other administrators made.

### Connector configuration [cato-connector-configuration]

Cato Networks connectors have the following configuration properties:

API URL
:   The Cato API endpoint of your account. The default is `https://api.catonetworks.com/api/v1/graphql2`. Change it only when Cato gave your account a regional API host. The URL must be an `https` address on a `catonetworks.com` host.

Account ID
:   Your numeric Cato account ID, shown under **Administration** → **General Info**. Every action works on this account.

API key
:   The Cato API key from [Get API credentials](#cato-api-credentials). The connector sends it in the `x-api-key` header.

### Connector networking configuration [cato-connector-networking-configuration]

You can restrict the hosts the connector can reach with the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting. Add your Cato API host, for example `api.catonetworks.com`, to that list.

### Test connectors [cato-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test looks up one site of the configured account. It fails when the API key is unknown, when the key's IP allow list doesn't include {{kib}}, or when the key has no access to the account ID.

## Connector actions [cato-connector-actions]

Cato reports most failures, such as an unknown API key, a missing permission or a value it rejects, with an error message in the response. The action then fails with that message and the Cato error code. When Cato limits the request rate, the action fails with HTTP status 429.

### Block lists [cato-block-lists]

`listContainers`
:   Lists IP range and domain (FQDN) containers with their ID, name, description, size and type. Optional inputs: `container` (an ID or a name, as set by `containerBy`) and `containerType` (`FQDN` or `IP_RANGE`). An unknown name returns an empty list. Returns every container in one response.

`listDestinations`
:   Returns every member of one container in one response as `destinations` with `count`. For a large container, give `value` instead. The action then only checks whether that domain or IPv4 address or range is in the container and returns `valueFound`. `valueFound` is also `false` when the container doesn't exist, so check the container with `listContainers` first. Required inputs: `container` and `containerType`.

`addDestination`
:   Adds one domain to a domain container, or one IPv4 address or `from-to` range (for example `192.0.2.10-192.0.2.20`) to an IP range container. CIDR notation and IPv6 aren't accepted. A rule that uses the container then blocks the destination. Required inputs: `container`, `containerType` and `value`.

`removeDestination`
:   Removes one domain or IPv4 address or range from a container. For an IP range container, give the same range that is stored. Required inputs: `container`, `containerType` and `value`.

`createContainer`
:   Creates an empty domain or IP range container. Required inputs: `name` and `containerType`. Optional input: `description`. A duplicate name fails with the Cato error. The connector has no action that deletes a container.

### Users and sessions [cato-users]

`lookupUser`
:   Finds users by exact `email`, or by `searchTerm` (name, user principal name or email). Without either, it lists all users. Returns `items` with the numeric user `id` that `quarantineUser` and `revokeUserSession` take, plus `total`.

`revokeUserSession`
:   Ends the active sessions of 1 to 100 users (`userIds`), who must sign in again. Only users with Cato Client remote access can be revoked; Cato refuses the request for other users. Cato cancels the whole request when one session can't be revoked. Cato has no query that shows active sessions, so the action returns only the `status` and the `userIds` it sent.

`quarantineUser`
:   Adds a user ID to the source users of the Client Connectivity block rule given in `ruleId`. A user that is already on the rule returns `outcome: alreadyInState` without a change. Fails without a change when the rule's source is empty, with no user, user group or other source entry. The rule must be a `BLOCK` rule, or the action fails without a change. After a change, or while the published rule doesn't have the user yet, the action returns `publishRequired: true` and `policiesToPublish: [clientConnectivity]`. The user is blocked only after you run `publishPolicy` for that policy.

`unquarantineUser`
:   Removes a user ID from the source users of the rule given in `ruleId`. The rule must be a `BLOCK` rule, or the action fails without a change. Fails without a change when the user is the last source entry of the rule. A user that isn't on the rule, or a rule with an empty source, returns `outcome: alreadyInState`. After a change, or while the published rule still has the user, the action returns `publishRequired: true` and `policiesToPublish: [clientConnectivity]`. The change takes effect only after you run `publishPolicy` for that policy. If the published rule still has the user but the rule's source is empty in the working copy, the action fails instead, because publishing that rule would block every user. Add a source entry to the rule before you publish.

### Host isolation [cato-host-isolation]

`isolateHost`
:   Adds an IPv4 address to the source IP addresses of the Internet Firewall rule `internetRuleId` and the WAN Firewall rule `wanRuleId`. The action reads both rules before it changes either, and fails before any change when either rule's source is empty. Both rules must be `BLOCK` rules, or the action fails before any change. A rule that already has the address is left unchanged.

    The action changes the Internet Firewall rule first and the WAN Firewall rule second, in two requests. If the second request fails, the error names the rule that changed. Run the action again to finish it.

    The action returns `publishRequired: true` and lists in `policiesToPublish` each policy whose published rule doesn't have the address yet, including a rule changed by an earlier call that wasn't published. The host is isolated only after you run `publishPolicy` for each of those policies.

`releaseHost`
:   Removes an IPv4 address from the source IP addresses of both rules. Both rules must be `BLOCK` rules, or the action fails before any change. Fails before any change when the address is the last source entry (IP address, range, subnet or other source) on either rule. A rule without the address returns `outcome: alreadyInState`. The action returns `publishRequired: true` and lists in `policiesToPublish` each policy whose published rule still has the address. The change takes effect only after you run `publishPolicy` for each of those policies. If a published rule still has the address but the rule's source is empty in the working copy, the action fails before any change, because publishing that rule would block every address. Add a source entry to the rule before you publish.

### Policies [cato-policies]

`listFirewallRules`
:   Reads all rules of one policy (`internetFirewall`, `wanFirewall` or `clientConnectivity`) in one response, with their ID, name, position, state, action and source lists, plus `unpublishedRevisions`. Optional inputs: `ruleId` returns one rule (it fails when the rule isn't in the policy), and `revisionType` selects `PRIVATE` (the default, the working copy) or `PUBLIC` (the published policy).

`publishPolicy`
:   Publishes the pending revision of one policy. This puts every pending change of that policy live, including changes that other administrators made. Run it after `quarantineUser`, `unquarantineUser`, `isolateHost` or `releaseHost` for each policy in their `policiesToPublish` output. Optional inputs: `name` and `description` of the revision.

### XDR stories [cato-stories]

The story actions need the Cato XDR license.

`listStories`
:   Lists XDR stories in a time frame such as `last.P1D` (one day) or `last.PT6H` (six hours), with optional `status` and `severity` filters. Each item has the story ID, times, summary and incident details, including the story status and the entities involved. A page holds 25 stories by default, and this connector accepts up to 50. Read the next page with `from`.

`getStory`
:   Gets one story by `storyId`, with its timeline and the latest user and managed comments. An unknown ID fails with a not found error.

`addStoryComment`
:   Adds a comment to a story. Required inputs: `storyId` and `text`. Optional input: `author`. Cato can return `author` as `null` for comments added with an API key. Each call adds a new comment.

### Events and sites [cato-events-sites]

`listEvents`
:   Reads raw events from the Cato events feed, a queue of about the last three days with up to 3,000 events per call. The first call without `marker` returns the current queue position and usually no events. Pass the returned `marker` to read on. Optional filters: `eventType` (for example `Security`) and `eventSubType` (for example `Internet Firewall`). You can't search the feed by time range. The events feed must be turned on in the Cato Management Application.

`listSites`
:   Lists the account's sites with their ID, name and description, plus `total`. Optional input: `search` matches the site name.

## Paging [cato-paging]

Each action returns one page. `lookupUser`, `listStories` and `listSites` take `from` and `limit` (this connector accepts up to 100, 50 and 1,000) and `listEvents` continues with `marker`.

## Usage notes [cato-usage-notes]

* Quarantine, isolation and their reversals rewrite the whole source of a rule. Each {{kib}} server runs these changes one at a time per account. Other {{kib}} servers, the Cato Management Application and other API clients aren't part of that order, so don't edit the same rule from two places at once.
