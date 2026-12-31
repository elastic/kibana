---
navigation_title: "OpenCTI"
type: reference
description: "Use the OpenCTI connector to search and create indicators and observables, update their scores, and attach labels on your OpenCTI platform."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# OpenCTI connector [opencti-action-type]

The OpenCTI connector calls the [GraphQL API](https://docs.opencti.io/latest/deployment/integrations/) of your OpenCTI platform, whether you host it yourself or it is hosted for you. It searches indicators and observables to enrich an alert with known threat intel, creates and updates them to write a detection back as shared intel, and attaches labels. It authenticates with the API token of an OpenCTI user.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [opencti-prerequisites]

* OpenCTI, reachable from {{kib}} over `https`. The connector ran against OpenCTI 7.261210.0. Its requests match the OpenCTI API schema back to version 6.0.0, but earlier versions might behave differently. Try an earlier version in a test environment first. A platform served over plain `http` needs a reverse proxy that terminates TLS in front of it.
* An OpenCTI account that can create roles, groups, and users. You use it to set up a dedicated user for the connector. Every action runs as that user. Its capabilities, its allowed markings, and its maximum confidence level decide what the connector can read and change.

## Create connectors in {{kib}} [define-opencti-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [opencti-api-credentials]

1. In OpenCTI, go to **Settings** → **Security** → **Roles** and create a role for the connector with these capabilities:
   * **Allow token usage** (`APIACCESS_USETOKEN`), for every call.
   * **Access knowledge** (`KNOWLEDGE`), for `getIndicators`, `getObservables`, `listLabels`, and `listMarkingDefinitions`.
   * **Create / Update knowledge** (`KNOWLEDGE_KNUPDATE`), for `createIndicator`, `updateIndicator`, `createObservable`, `updateObservable`, `addLabel`, and `removeLabel`.
   * **Delete knowledge** (`KNOWLEDGE_KNUPDATE_KNDELETE`), for `deleteObject`.
2. Create a group with that role, and set the group's allowed markings and maximum confidence level. The user only reads objects and applies markings its groups allow, and its maximum confidence level decides which existing objects it can change. See [Usage notes](#opencti-usage-notes).
3. Create a user for the connector, for example `kibana-connector`, and add it to the group.
4. Sign in as that user, or open the user as an administrator, and copy the API token from the **API access** section of the profile.

### Connector configuration [opencti-connector-configuration]

OpenCTI connectors have the following configuration properties:

OpenCTI URL
:   The `https` address you open OpenCTI at in a browser, for example `https://opencti.example.com`. If the platform is served under a base path, include it, for example `https://example.com/opencti`. Leave out `/graphql`, because the connector adds it. The address can't contain a user name, a password, a query (`?`), or a fragment (`#`).

API token
:   The API token of the connector user, from the last step of [Get API credentials](#opencti-api-credentials). Paste the token only, without a `Bearer` prefix.

Server CA certificate (PEM)
:   Optional. The certificate of the authority that issued the certificate of your OpenCTI address, when a private authority issued it.

Verification mode
:   Optional. How strictly to check the OpenCTI certificate: `full` checks the certificate and the host name, `certificate` checks the certificate only, and `none` turns checking off. Use `none` for testing only.

### Connector networking configuration [opencti-connector-networking-configuration]

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the OpenCTI host to it.

{applies_to}`serverless: preview` The platform must be reachable from the internet.

### Test connectors [opencti-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test checks the address, the certificate, and the token by reading the OpenCTI version and the name of the user the token belongs to. It doesn't check the knowledge capabilities.

## Connector actions [opencti-connector-actions]

The connector has the following actions.

Agents in Agent Builder can't use `updateIndicator`, `removeLabel`, and `deleteObject`, which are marked _(Not exposed to agents)_. You can run them as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Revoking an indicator and removing a label change what OpenCTI streams to detection tools, triggers, and playbooks. A deleted object can be one that existed before the connector touched it. These changes need a person's decision.

Agents can still use `createIndicator`. It replaces the name, description, and score of an existing indicator with the same pattern, but it can't revoke the indicator.

`createIndicator`
:   Create an indicator from a detection pattern, with a name, a pattern type, a score, and optionally a confidence, start of validity, indicator types, labels, markings, and an author. Returns the indicator with its `id` and `standard_id`.

`getIndicators`
:   Search indicators by exact name or pattern, pattern type, observable type, score range, labels, revoked state, or creation date, or by full-text search. Returns one page of indicators, `nextCursor`, and `total`. Set `includePattern` to `false` to leave the patterns out.

`updateIndicator` _(Not exposed to agents)_
:   Change the score, confidence, description, or revoked state of an indicator. Fields you don't send stay as they are.

`createObservable`
:   Record an IPv4 or IPv6 address, a domain, a URL, an email address, or a file by its hashes, with an optional score, description, labels, markings, and author. Returns the observable with its `id`.

`getObservables`
:   Look up observables by exact value, file hash, type, minimum score, or labels, or by full-text search. Returns one page of observables, `nextCursor`, and `total`.

`updateObservable`
:   Change the score or the description of an observable.

`listLabels`
:   List the labels defined in OpenCTI with their IDs, optionally filtered by text.

`listMarkingDefinitions`
:   List the marking definitions the connector user can use, such as `TLP:GREEN`, with their IDs, optionally filtered by type.

`addLabel`
:   Attach an existing label to an indicator, observable, or other object, by label ID. Returns the labels the object carries afterwards.

`removeLabel` _(Not exposed to agents)_
:   Detach a label from an object. Returns the labels the object still carries.

`deleteObject` _(Not exposed to agents)_
:   Delete an indicator, observable, or other object by ID. When the trash is enabled on the platform, OpenCTI moves the object there, and an administrator can restore it. Returns `deleted: true` after a delete.

    If OpenCTI finds no object to delete under that ID, the action returns `deleted: false` and `notFound: true` without failing. This happens for an object that was already deleted, one that never existed, or an ID that isn't a deletable object. A repeated step therefore succeeds.

    IDs of relationships, labels, marking definitions, and external references are refused.

## Usage notes [opencti-usage-notes]

* **Creates update existing objects.** OpenCTI identifies an indicator by its pattern and an observable by its value, or a file by its hashes. When a matching object exists, `createIndicator` and `createObservable` return it with the same ID:
  * The name (indicators), description, and score you send replace the stored ones. On an indicator, the start of validity is reset to now unless you send `validFrom`. On an observable, fields you don't send stay as they are.
  * Labels you send are added to the stored ones.
  * Markings you send are added, except that a marking of a kind the object already has, such as a TLP level, replaces the stored one only when it is more restrictive.
  * When the object is stored at a higher confidence than the connector user's maximum confidence level, OpenCTI keeps its values and reports no error. Only labels are added. `updateIndicator` fails on such an indicator.

  `createIndicator` requires a score, because OpenCTI sets a score left out to 50, also on an existing indicator. Compare the returned values with the ones you sent.
* **OpenCTI sets the end of validity.** OpenCTI computes when an indicator stops being valid from its decay rules, at creation and again after a score change. The connector doesn't set it.
* **Labels and markings take IDs.** Get them with `listLabels` and `listMarkingDefinitions`. OpenCTI drops a label given by its text without an error unless the user can create labels. The connector therefore refuses label text where it expects an ID. The `labels` filter of `getIndicators` and `getObservables` takes IDs or text.
* **Search is fuzzy.** `search` matches loosely related objects too. To find one indicator or observable, use `name` or `pattern` on `getIndicators`, and `value` or `hash` on `getObservables`.
* **Paging.** List actions return 25 items by default and at most 50. To get the next page, send the `nextCursor` of a result as `after`, with the same filters. An indicator's pattern can be a long detection rule. To keep a page of indicators small, set `includePattern` to `false` on `getIndicators`, then read the pattern of one indicator by its ID or name. A page of indicators with long patterns can pass the 1 MB response limit, which surfaces as `maxContentLength size of 1048576 exceeded`. In a workflow, raise the limit on the `getIndicators` step with `max-step-size` (for example `10mb`). The limit also applies to an agent, which should leave the patterns out or ask for fewer items.
