# Notification Center plugin

The **Notification Center** stores and queries notifications for the search solution,
such as inference model status updates.
It is an **ingestion layer**: consumers evaluate their own state and push notifications
to the center through the submitter helper; this plugin builds the idempotency key and
stores and queries notifications for users. The header bell is the
[`notificationCenterUi`](../notification_center_ui) plugin.

## Feature flags

The plugin is gated by [core feature flags](../../../../../src/core/packages/feature-flags/README.mdx).
Boolean flags are **off by default**. `notificationCenter.rolloutSegment` defaults to `search`:

| Key                                              | Purpose                              |
| ------------------------------------------------ | ------------------------------------ |
| `notificationCenter.uiEnabled`                   | Kibana UI visibility                 |
| `notificationCenter.rolloutSegment`              | Solution that may see the bell. v1 default `search` |
| `notificationCenter.types.inference.modelStatus` | Inference model lifecycle notifications |

Individual notification _types_ (model status, etc.) are gated separately and land as
consumers are introduced.
Their definitions and rules are managed in the separate [`elastic/kibana-feature-flags`](https://github.com/elastic/kibana-feature-flags) repository

Flags default to `false` when LaunchDarkly value is unreachable.

To force a flag locally, add an override to your `kibana.dev.yml`:

```yaml
feature_flags.overrides:
  notificationCenter.uiEnabled: true
```

> ⚠️ Feature flags are dynamic config and cannot be used to decide plugin
> setup lifecycle

## Bell

The bell is mounted by `notificationCenterUi`, not this plugin. It registers
`chrome.controls.notifications` (the project header slot to the left of the AI actions)
only when `notificationCenter.uiEnabled` is on, chrome style is `project`, the active
solution matches `notificationCenter.rolloutSegment`, and the space grants `show`.
`search` matches the Search navigation id `es`. Classic navigation never shows the bell.

A filled circle on the bell means `_unread_status` reported something unread. Hovering the bell shows how many are new once the list has loaded. Opening the bell shows a popover of
every notification for the current user and space. Read rows stay in the list.
Mark as read and clear all write `core.userStorage` (`notificationCenter:readAllBefore` and
`notificationCenter:overrides`). The mark routes remain for API clients.

Choosing a notification follows its call-to-action link, when it has one, and marks
that notification read. **Clear all** advances the user's catch-up marker.
Each row shows an avatar: Machine Learning uses the Elastic logo with the ML icon
overlapping the bottom-right corner. Other rows show the sender's initials when
`sender` is present, plus the namespace icon, or the namespace icon alone otherwise.
The timestamp sits inline
after the title. Unread rows use a highlighted background.

## Static plugin enablement

`xpack.notificationCenter.enabled` (default `false`) is set in `kibana.yml` config

```yaml
xpack.notificationCenter.enabled: true
```

Once enabled, the dynamic flags determine further plugin behavior

## Feature privileges

The plugin registers the Kibana feature `notificationCenter`, so a space administrator can
turn it off for a space. While it is off, the API privileges are not granted in that space
and every Notification Center route returns 403.

Privilege names come from `ApiPrivileges`: `read_notifications` and `update_notifications`.
Mark-read and mark-all-read write only the caller's own read state, so the Read privilege is
enough. The update API privilege stays on All and controls who can see system notifications
that name no user.

| Privilege | Routes | UI | Who can see what |
| --------- | ------ | -- | ---------------- |
| Read      | `GET` notifications and unread status, plus `POST` mark-read and mark-all-read | `show` (the bell) | Notifications whose `profile_uid` is the caller |
| All       | Those | `show` and `update` | Those, plus system notifications that name no `profile_uid` |

A notification addressed to someone else is never returned. Read state stays per user either way.
The feature is registered under Management. Add a Search-project category override only once
`xpack.notificationCenter.enabled` is on in that config; an override for an unregistered
feature stops Kibana from starting.

## Notification-type flag strategy

Each notification type has its own boolean feature flag defined.
e.g. A notification type can be enabled for 10% of deployments, or one customer,
independently of every other type.

The Notification Center owns the registry; consumers register a type and never
touch the Feature Flags service themselves.

### Registering a type is two edits:

1. Add the type to `NOTIFICATION_REGISTRY` in
   [`common/notification_registry.ts`](./common/notification_registry.ts) under a namespace
   Notification Center already owns. Namespaces are applications (`inference`, `agents`,
   `workflows`, `alerts`), not Kibana space ids, and each one declares an `icon` and a
   `pretty_name`. A namespace that is not in the registry cannot produce notifications.
   Use this convention for feature flags: `notificationCenter.types.<namespace>.<typeId>`.
   Omit `feature_flag` to send this type of notification without a feature flag check:
   ```ts
   export const NOTIFICATION_REGISTRY = {
     inference: {
       pretty_name: i18n.translate('xpack.notificationCenter.namespaces.inference.prettyName', {
         defaultMessage: 'Inference',
       }),
       icon: 'machineLearningApp',
       types: {
         modelStatus: {
           display_name: 'Model lifecycle',
           description:
             'A model becomes end-of-life, deprecated, preview, or generally available.',
           feature_flag: 'notificationCenter.types.inference.modelStatus',
           kind: 'state',
         },
       },
     },
   } as const;
   ```
2. Open a PR against [`elastic/kibana-feature-flags`](https://github.com/elastic/kibana-feature-flags)
   adding a YAML file under `feature-flags/search/search-ml-ux/` that defines the
   flag with the same key:
   ```yaml
   notificationCenter.types.inference.modelStatus:
     description: Enables the model lifecycle notification type in the Notification Center.
     prs:
       - https://github.com/elastic/kibana/pull/<this-pr>
     type: boolean
     variations:
       - true # ON
       - false # OFF (default)
     team-owner: '@elastic/search-ml-ux'
     deprecate-by: unknown
     evaluation-rules: {}
   ```

`submit` performs the feature flag check itself. Flags default to off.
producers never call the Feature Flags service directly. Notifications of a type are shown only
when the NC plugin is enabled and the type's own `notificationCenter.types.<namespace>.<typeId>` flag is on.

## Notification schema

The structure of the notification document is defined in [`common/`](./common):

- [`notification_schema.ts`](./common/notification_schema.ts) — the Zod
  `notificationSchema` for the document stored in the append-only
  `.kibana-notifications` data stream. We use Zod because the shape is shared across
  server and browser code. The body is a `title` only.

### Emphasis in titles

`title` is always plain text. To bold part of it, build the title with `richTitle`, which also
emits `title_segments` (styled runs that must join to exactly `title`):

```ts
submit({ ...richTitle`assigned you to a security case ${bold(caseName)}`, sender, ... });
```

Unknown styles render as plain text, so new styles can be added without breaking old clients.

### Sender

`sender` is optional: `{ id, name? }`. It records who produced the notification and is
independent of the user the notification is addressed to (`profile_uid`). `id` and `name`
are keywords on the Elasticsearch index template (`kibana-notifications.json` in the
Elasticsearch repo), same as `profile_uid`, so a `term` query can match them. The template
maps `profile_uid` as `keyword` specifically so at-user filtering works; `dynamic: false`
would otherwise leave an unmapped id unsearchable.

### Severity

`severity` is one of `info | warning | error | critical`. It is **optional on submit and
defaults to `info`**. Severity drives retention in the daily cleanup task.
A notification can remain visible for up to one cleanup interval after its TTL expires.
In the case of duplicate "state" notification IDs with different severity values,
cleanup expires each audience as a group. An audience is that copy's `space_ids` and
`profile_uid`. Cleanup deletes every copy of that audience through its newest expired copy, so
an older, longer-lived severity cannot resurface for the same spaces and recipients. A copy
addressed to a different space or recipient stays until that audience expires.
Unknown future severity values are normalized to `info` on read, but the cleanup task does not
match them; those documents remain until the data stream's 180-day retention removes them.

### Call-to-action (CTA)

`cta` is optional: `{ linkText, link?, locator? }`. At least one of `link` or `locator` is required.
`link` must be an **internal** root-relative path
(starts with `/`), validated with `isInternalURL` from `@kbn/std` — external,
protocol-relative (`//host`), and backslash (`/\host`) URLs are rejected.
`locator` is `{ id, params? }`. The UI follows a registered locator id, such as
`SEARCH_INFERENCE_ENDPOINTS`, and uses `link` when that locator is not registered.

## Notification kind and id

A notification's `notification_id` is a deterministic idempotency key so duplicates can be
collapsed at query time. **The Notification Center builds it** based on what's defined in the notification type registry;
producers never construct the id by hand and never track notification state themselves.

- **`state`** (default) — id `<namespace>:<type>:<entity>:<state>`. The notification represents
  the _current state_ of an entity; re-emitting the same state collapses to one entry, and a new
  `state` produces a new id. `submit` takes `{ entity, state }`.
  - e.g. `inference:modelStatus:my-endpoint:deprecated`
- **`timeseries`** — id `<namespace>:<type>:<event>:<epochMs>`. Each occurrence is distinct and
  written to the data stream.
  - e.g. `inference:modelStatus:memoryLimit:1750118400000`

A notification declares which variant it is with `kind` in the registry (`kind: 'timeseries'`). defaults to `state`.

## Reading notifications: what is a query param

The list route returns a **collapsed** set (one document per `notification_id`) bounded by a
result cap.

> **A query param exists only if it can be applied before truncation
> and maintain an accurate representation of collapsed notification state**

1. **Is it on the document?**
2. **Does it define the set, or pick a copy within it?**

   - e.g. a time window defines which copies form the group, so the newest one in
     it is the right representative. A filter on mutable state
     picks an arbitrary copy to stand for the group.

| Candidate           | On document | Defines the set                             | Where          |
| ------------------- | ----------- | ------------------------------------------- | -------------- |
| current space       | `space_ids` | yes — other spaces are a different set      | server, from the request |
| audience            | `profile_uid` | yes — Read vs All changes who is in the set | server, from the caller |
| `namespace`, `type` | yes         | yes — both are encoded in `notification_id` | server param   |
| `from` / `to`       | yes         | yes — the window is the set                 | server param   |
| `severity`          | yes         | no — picks an arbitrary copy                | response field |
| read state, mute    | no          | n/a                                         | response field |

`space_ids` lists the spaces a notification belongs to; `*` means every space. Submit writes
`['*']` when the producer omits the field, and `*` cannot be mixed with named spaces. A caller only
receives notifications whose `space_ids` contains their current space or `*`.

`profile_uid` is the list of profile ids a notification is addressed to. Read privilege
matches the caller against any element. All privilege also includes documents with no
`profile_uid` (system notifications). The server annotates per-user read state; it does not filter or order by it.

### Gating a type by privilege

A registry type can declare `visible_with_privilege`, either one API privilege or a core
`PrivilegeSet` (`anyRequired` / `allRequired`, with nested `anyOf` / `allOf`), the same shape as a
route's `requiredPrivileges`. Use the API privilege your feature already registers, for example the
one behind `ApiPrivileges.manage('...')`. The registry holds the literal string. Start logs an error
if no registered feature declares it; it does not fail, because the owning plugin can be absent from a
deployment.

- The list and unread routes report every privilege the registry gates on through
  `extendedPrivileges`, so one check per request answers for all types.
- Types the caller does not satisfy are excluded in the query itself, before collapse and before the
  result cap, in both the list and the unread count. An unknown privilege name fails closed.
- A type with no declaration is visible to everyone with Notification Center access.
- If the owning plugin is disabled, its privilege exists nowhere. Elasticsearch still answers every
  requested privilege (as not granted), so both routes keep working and the type is hidden from
  everyone except superusers, who hold every privilege. Only a response that omitted a requested
  privilege would make Kibana's check throw, which `has_privileges` does not do.
- Policy lives in the registry, not on documents, so changing it needs a deploy but no reindex.

An older high-severity notification can now fall outside the cap; server-side pagination and/or a higher cap will address this.

### Read state

Read state is per user, lives in `userStorage`, and never touches the notification document. The
list route **annotates** each item with `isRead` and returns the same order to every caller.

- `readAllBefore` is a single timestamp marker for a user ("mark all as read")
  any notifications whose timestamp is at or before this show up as read.
  It is stamped on the user's first read, so a new user doesn't get a giant unread backlog.
- `_mark_all_read` advances the marker to now and clears the individual overrides
- `_mark_read` adds an override for a specific notification id with a timestamp.
  a later re-push of the same `notification_id` postdates the override and shows as unread again.
  marking it read again updates the override timestamp (i.e. this is not "mute")
- Callers with no user profile (API keys, headless consumers) get the list with `isRead` absent
  rather than a 403. The mark routes reject them, since there is no read state to write.
- `_unread_status` answers "is there anything unread" as a single boolean for the bell badge,
  resolved against the same collapsed representatives as the list. It is a read, so it stamps
  `readAllBefore` for a first-time user just as the list does.

## Submitting notifications (`forType`)

The server **setup** contract exposes `forType(ref)`, which binds a submitter to a registered
notification type.

- Pass a registry ref (`NOTIFICATION_TYPES.<namespace>.<type>`)
- the returned `submit` takes only the notification content and the type's id parts.
- NC supplies `namespace`, `type`, the `notification_id` (built from the type's `kind`), and `@timestamp`.

Re-pushing a `state` notification with the same parts appends another document; at query time
duplicates are collapsed and a daily cleanup task enforces severity retention while keeping the
index size under control. Invalid
content throws `NotificationValidationError` and nothing is written.

`submit` returns a promise with value: `{ status: 'submitted' | 'skipped_disabled' }`.
In the case of notification with a `feature_flag` that is disabled, submit resolves with `skipped_disabled`.

### Example usage

A plugin declares `notificationCenter` in `optionalPlugins` (or `requiredPlugins`) and calls
`forType` wherever its own logic lives.

```jsonc
// kibana.jsonc
{ "plugin": { "optionalPlugins": ["notificationCenter"] } }
```

```ts
// deprecation_check.ts
import { NOTIFICATION_TYPES, SEVERITY } from '@kbn/notification-center-plugin/common';
import type { NotificationCenterPluginSetup } from '@kbn/notification-center-plugin/server';

export const reportDeprecatedEndpoint = async (
  notificationCenter: NotificationCenterPluginSetup
) => {
  const endpoint = await findDeprecatedEndpoint();
  await notificationCenter.forType(NOTIFICATION_TYPES.inference.modelStatus).submit({
    entity: endpoint.id,
    state: 'deprecated',
    severity: SEVERITY.warning,
    title: `${endpoint.name} is deprecated`,
    // Link only. A locator replaces this path, so each notification keeps its own search.
    cta: {
      link: `/app/management/modelManagement/elastic_inference_service?q=${endpoint.searchQuery}`,
      linkText: 'View model',
    },
    // optional: address users, limit to spaces, and record who sent it
    // profile_uid: [user.profile_uid],
    // space_ids: [spaceId],
    // sender: { id: 'inference.lifecycle', name: 'Inference' },
  });
};
```

### Checking it landed

Read it back from ES:

```
GET /.kibana-notifications/_search
```

`.kibana-notifications` is registered as a system data stream, so Elasticsearch only serves a
direct read to a caller sending `x-elastic-product-origin: kibana`. Dev Tools does not send it,
so use `curl`:

```
curl -u elastic:changeme -H 'x-elastic-product-origin: kibana' \
  'http://localhost:9200/.kibana-notifications/_search'
```

## Seeding a local dev stack

`./scripts/seed_notifications.js` appends a fixed chunk of notifications to the data stream, so
the list route and the bell have something to show without waiting for a real producer.

It is a dev script: it assumes Kibana is already running with
`xpack.notificationCenter.enabled: true`, and that you pass it a matching pair of URLs. Point it
somewhere else and it will happily seed somewhere else.

```bash
SEED=x-pack/platform/plugins/shared/notification_center/scripts/seed_notifications.js

node $SEED --help

# stateful
node $SEED --kibana-url http://localhost:5611/kbn --es-url http://localhost:9201 \
  --include-unregistered

# serverless: its own Kibana credentials, and Elasticsearch on HTTPS
node $SEED --kibana-url http://localhost:5601 --es-url https://localhost:9200 \
  --kibana-username elastic_serverless

node $SEED --kibana-url http://localhost:5611/kbn --es-url http://localhost:9201 --clean
```

`--kibana-url` must include the base path, which a dev Kibana mounts itself under. The script
writes straight to Elasticsearch: `.kibana-notifications` resolves to the system data stream
descriptor, so the first write creates the data stream from it and nothing has to touch Kibana
first.

Elasticsearch and Kibana take separate credentials because they need different users.

`.kibana-notifications` is a system data stream, so the writes need a user holding
`allow_restricted_indices`. `superuser` role grants that for reads only, so `elastic` cannot seed.
`--es-username` therefore defaults to `system_indices_superuser`, the test-only role `kbn-es`
creates for exactly this.

The client also sends `x-elastic-product-origin: kibana`, which Elasticsearch requires before
it serves the stream at all.

`--kibana-username` is the user whose bell you will open, and defaults to `elastic`. Serverless
needs `elastic_serverless`. SAML is only the default _UI_ provider there, and basic auth still
works.

The plugin's `notificationWriteSchema` rejects an unknown `namespace` or `type`. `--include-unregistered`
writes those directly to the cluster to exercise the read path and the UI against a mixed feed.

Every fixture is backdated, and a user's catch-up marker is stamped at `now` the first time they
open the bell — which is always after seeding — so the whole chunk would otherwise arrive already
read. The script therefore logs in as `--kibana-username` and backdates that marker to 30 days
ago, leaving the newer fixtures unread. `--read-horizon` takes an age (`12h`) or a date
(`2026-09-01`) instead, and `--clean` drops the marker and per-id overrides. Read state is per user
profile: if you browse Kibana as somebody other than `--kibana-username`, their bell is unaffected.

## Running tests

Run everything below from the Kibana repo root, with the Node version from `engines.node` in the
root `package.json` active. Kibana refuses to run on any other patch version.

### Unit tests

```bash
node scripts/jest --config x-pack/platform/plugins/shared/notification_center/jest.config.js
```

Add a path to run one file, for example `server/lib/visibility.test.ts`. Type check the plugin and
its Scout specs with:

```bash
node scripts/type_check --project x-pack/platform/plugins/shared/notification_center/tsconfig.json
node scripts/type_check --project x-pack/platform/plugins/shared/notification_center/test/scout_notification_center/api/tsconfig.json
```

### API integration tests (Scout)

These seed notifications straight into the `.kibana-notifications` data stream and call the real
routes as several users, so they need a running Elasticsearch and Kibana. They are tagged for
stateful classic only. The Elasticsearch build must carry the notifications data stream
descriptor, which maps `profile_uid` and `space_ids` as `keyword`. Without it the visibility
filters match nothing and the specs fail.

The plugin is off by default (`xpack.notificationCenter.enabled`), so the servers need the
`notification_center` config set, which turns it on. `run-tests` picks it from the Playwright config
path (the `scout_notification_center` folder), so pass `--config`. `--serverConfigSet` exists only on
`start-server`. Servers started with the default config set answer every Notification Center route
with 404 and every spec fails. If Scout servers are already running from another config set, stop
them first: `run-tests` starts its own.

One command starts the servers, runs the specs and stops the servers:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic \
  --config x-pack/platform/plugins/shared/notification_center/test/scout_notification_center/api/playwright.config.ts
```

To run one spec, keep `--config` and narrow with Playwright's grep once the servers are up (below),
or pass `--testFiles`. `--testFiles` derives the Playwright config from the spec path and then
follows the same path as `--config`, so it starts the same `notification_center` config set
(per `parseTestFlags` in `kbn-scout`; read from the code, not run end to end).

To keep the servers up between runs, start them in one terminal and run the tests from another:

```bash
node scripts/scout start-server --arch stateful --domain classic --serverConfigSet notification_center
```

```bash
npx playwright test \
  --config x-pack/platform/plugins/shared/notification_center/test/scout_notification_center/api/playwright.config.ts \
  --project local \
  -g "visibility by space, user and privilege"
```

The `--project local` name can differ by Scout version. If Playwright reports no matching project,
run `npx playwright test --list --config <the same config>` to see the project names. See
`src/platform/packages/shared/kbn-scout/README.md` for the full command reference.

What the specs cover:

| Spec | Checks |
| --- | --- |
| `visibility.spec.ts` | Who sees what: space scoping, `profile_uid` addressing, system notifications, and a type gated by `visible_with_privilege` |
| `privileges.spec.ts` | Feature privileges: no access, Read and All against every route |
| `get_notifications.spec.ts`, `unread_status.spec.ts`, `read_annotation.spec.ts`, `mark_read.spec.ts`, `mark_all_read.spec.ts`, `forbidden.spec.ts` | Route contracts and read state |

Notes for `visibility.spec.ts`:

- It creates a space named `nc-visibility-space` and deletes it afterwards. A run killed midway
  leaves the space and its docs behind, and the next run replaces the space and clears the docs.
- It uses the built-in `viewer`, `editor` and `admin` users plus one custom role. Scout allows one
  custom role per worker, so the custom role carries both the space-admin and the inference-manage
  cases.
- Model lifecycle docs live in the shared `inference` namespace. The spec tells them apart by the
  `vis-` id prefix and removes them by that prefix.
