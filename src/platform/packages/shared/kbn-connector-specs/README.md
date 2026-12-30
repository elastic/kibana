# @kbn/connector-specs

A TypeScript-based specification framework for defining Kibana connectors using a **single-file approach**. This package enables developers to define complete connector specifications that are automatically discovered and registered to the actions registry.

## Overview

The `@kbn/connector-specs` package provides a simplified, declarative way to define connectors for Kibana's Stack Connectors system. Instead of manually registering connectors across multiple files, you define a connector spec in `src/specs/<connector>/<connector>.ts`, and it will be automatically picked up and registered once exported from `src/all_specs.ts`.

### Key Features

- **Single-File Connector Definitions**: Define complete connector specs in one TypeScript file
- **Automatic Registration**: Connectors are automatically discovered and registered to the actions registry
- **Type-Safe**: Built on Zod schemas for validation and type safety
- **UI Derivation**: UI forms are automatically generated from schemas using metadata extensions
- **Standard Auth Patterns**: Reusable authentication schemas (Basic, Bearer, Headers)
- **Policy-Based Configuration**: Built-in support for rate limiting, retry policies, pagination, and more
- **Inbound events**: The same spec can receive vendor webhooks (`events`) and call the vendor (`actions`)

## Quick Start (Recommended): Build a Connector with AI

This package includes Agent Skills that automate the full connector development lifecycle.
The `/build-connector` skill orchestrates creating a connector spec, workflows, tests, documentation, activation in Kibana, and end-to-end testing via Agent Builder.

### Prerequisites

Agent Skills must be loaded. If you do not see them already available, it's usually sufficient to prompt:

```
> Load all **/SKILL.md skills
```

or:

```
> Look for connector and agent builder SKILL.md files, and load those skills
```


### Usage

In your AI Assistant of choice, run:

```
/build-connector <service-name>
```

For example: `/build-connector Figma`

This will walk through 12 tasks: generating code, reviewing it, activating the connector in a running Kibana, creating a test agent, chatting with it, iterating on quality, and delivering a final result.

### Other available skills

| Skill | Description |
|-------|-------------|
| `/create-connector <name>` | Generate just the connector spec, workflows, tests, and docs (no activation or testing) |
| `/activate-connector <type>` | Create a connector instance in a running Kibana via the Actions API |
| `/review-connector` | Review connector spec changes against a quality checklist |
| `/update-connector <id> [issue]` | Follow a vendor API change: fix a drift issue from the weekly check, refresh the connector's vendor API artifacts and open a draft PR |

## Alternate: Generate a New Connector Spec

Use the generator to create the folder structure and wire everything up:

```bash
node scripts/generate connector my_connector --id ".myConnector" --owner "@elastic/<team-name>"
```

This will:
- Create `src/specs/my_connector/my_connector.ts` (spec scaffold)
- Create `src/specs/my_connector/icon/index.tsx` (placeholder icon component)
- Update `src/all_specs.ts`
- Update `src/connector_icons_map.ts`
- Append a CODEOWNERS rule for the new folder

### Connector ID constraints

- Must start with `.`
- Allowed characters: `A-Z`, `a-z`, `0-9`, `.`, `_`, `-`
- Max length: **64**

## The “1.5 Files” Approach (Manual)

This package still follows a **1.5 files approach** for defining connectors:

1. **1 folder**: Create a connector folder (e.g., `src/specs/my_connector/`) containing `my_connector.ts`
2. **0.5 file**: Add a single export line to `src/all_specs.ts`:
   ```typescript
   export * from './specs/my_connector/my_connector';
   ```

That's it! Once exported from `all_specs.ts`, the connector spec is automatically discovered and registered to the actions registry during plugin initialization.

### How It Works

The registration happens automatically in both server and public plugin setup:

- **Server-side**: Connector specs are iterated and registered via `actions.registerSubActionConnectorType()`
- **Public-side**: Connector specs are registered to the UI registry

The `createConnectorTypeFromSpec()` function converts the `SingleFileConnectorDefinition` into the format expected by the actions registry.

## Quick Start

### Creating a New Connector

1. **Create the spec file** in `src/specs/<connector>/<connector>.ts`:

```typescript
// src/specs/my_connector/my_connector.ts
import { z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';

export const MyConnector: ConnectorSpec = {
  metadata: {
    id: '.my_connector',
    displayName: 'My Connector',
    description: 'A custom connector example',
    minimumLicense: 'gold',
    // See "Intermediate release state" below: a new connector type ships with
    // ['agentBuilder'] and gains its remaining feature IDs in a follow-up PR.
    supportedFeatureIds: ['agentBuilder'],
  },

  auth: {
    types: ['bearer'],
    headers: {
      'Content-Type': 'application/json',
    }
  },

  schema: z.object({
    url: z.string().url().describe('API URL'),
  }),

  actions: {
    execute: {
      isTool: true,
      input: z.object({
        message: z.string().describe('Message to send'),
      }),
      handler: async (ctx, input) => {
        const response = await ctx.client.post(`${ctx.config.url}/api/endpoint`, {
          data: input,
        });
        return response.data;
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.get(`${ctx.config.url}/health`);
      return {};
    },
    enabled: true,
  },
};
```

2. **Export from `all_specs.ts`**:

```typescript
// src/all_specs.ts
export * from './specs/my_connector/my_connector';
```

3. **Done!** The connector will automatically appear in the Kibana UI.

## Architecture

### Core Components

#### `connector_spec.ts`
The main specification file that defines:
- `SingleFileConnectorDefinition` - The main interface for connector definitions
- Standard authentication schemas (Basic, Bearer, Headers)
- Policy interfaces (RateLimit, Pagination, Retry, Error, Streaming)
- Action definitions and context types
- Helper utilities

#### `connector_spec_ui.ts`
UI metadata extension system that enables:
- Automatic UI form generation from Zod schemas
- Field-level UI hints (sensitive fields, widgets, sections, ordering)
- Conditional field visibility
- Dynamic option loading from actions
- Pre-configured schema helpers (`UISchemas.secret()`, `UISchemas.url()`, etc.)

#### `specs/`
Directory containing actual connector implementations

#### `specs/<connector>/icon/`
Directory containing per-connector icon components (and optional assets)

### Design Principles

1. **Single Schema**: Config and secrets are defined together in one schema, with secrets marked using `meta.sensitive`
2. **Zod as Source of Truth**: Validation and UI are both derived from Zod schemas
3. **Standard Auth Patterns**: Reusable authentication schemas reduce boilerplate
4. **UI Derivation**: Forms are automatically generated from schemas with optional metadata hints
5. **Type Safety**: Full TypeScript support with proper typing throughout

## Connector Definition Structure

A `SingleFileConnectorDefinition` consists of:

### Metadata

```typescript
metadata: {
  id: '.connector_id',              // Unique connector identifier
  displayName: 'Connector Name',     // User-facing name
  description: 'Description',        // Connector description
  icon?: string,                     // EUI icon name (e.g., 'addDataApp', 'globe') - only for built-in EUI icons
  docsUrl?: string,                  // Link to documentation
  minimumLicense: 'basic' | 'gold' | 'platinum' | 'enterprise',
  supportedFeatureIds: ['workflows', 'alerting', 'cases', ...],
}
```

#### Intermediate release state

A new connector type must reach Production-NonCanary before it can declare user-facing
features. Serverless rollouts and rollbacks leave nodes on different Kibana versions for a
while, and a user action referencing a connector type that a node does not have breaks on
that node. So adding a connector takes two PRs:

1. Ship the connector with `supportedFeatureIds: ['agentBuilder']` and no `events`.
2. Once the connector is registered in every Production-NonCanary version, add `'workflows'`,
   any other user-facing feature IDs, and `events` in a follow-up PR.

`events` wait for that follow-up too. Workflow triggers are registered from `events.definitions`
without reading `supportedFeatureIds`, and the workflows connector list includes a type that has
events even when `'workflows'` is absent. Leaving the feature id at `['agentBuilder']` does not
hide them. A saved workflow that names the new event id breaks on a node that does not have the
connector type yet.

Mention the required follow-up PR, including the event keys, in the first PR's description so it
is not forgotten. An inbound-only connector uses the same split: the first PR registers the type
with no `events`, and the follow-up adds `events` with `supportedFeatureIds: ['workflows']`.

### Auth Type

Specify which standard auth schemas (if any) are supported by this connector. If none
are specified, defaults to no authentication. Can also specify a custom schema for the authType
which will be used in place of the default

```typescript
auth: {
  types: [
    // use basic auth type with the default schema
    'basic',
    // use api_key_header auth type with a custom header field
    {
      type: 'api_key_header',
      defaults: {
        headerField: 'custom-api-key-field'
      }
    }
  ],
  // optionally add headers that will be added to all requests
  headers: {
    'Content-Type': 'application/json',
  }
}
```

The shared `webhook` auth type stores a sensitive `webhookUrl` and validates it against the
Actions allowed-host configuration. Connector actions send requests to this URL explicitly.

### Schema

A single Zod schema containing all connector config fields and any secrets fields outside of the standard auth schemas

```typescript
schema: z.object({
  // Config fields
  url: z.string().url().describe('API URL'),
  
  // Secret fields (marked with meta.sensitive)
  apiKey: UISchemas.secret().describe('API Key'),
})
```

### Actions

Actions define what the connector can do:

```typescript
actions: {
  actionName: {
    isTool?: boolean,              // Whether this action is a tool (for AI workflows)
    supportedAuthTypes?: ['basic'], // Auth types allowed to execute this action
    unsupportedAuthTypeMessages?: { // Optional auth-specific execution errors
      oauth: 'Use basic authentication for this action.',
    },
    input: z.ZodSchema,            // Input validation schema
    output?: z.ZodSchema,          // Output validation schema (optional)
    handler: async (ctx, input) => {
      // Action implementation
      return result;
    },
    description?: string,
    actionGroup?: string,
    supportsStreaming?: boolean,
  },
}
```

Omit `supportedAuthTypes` when every auth type can execute the action. When present, the list is
validated against the connector's declared auth types and enforced before the action handler runs.
Workflows also uses it to mark actions that the selected connector can't run. Use
`unsupportedAuthTypeMessages` when an auth type needs a clearer error than the generic one.

### Test

Optional connection test shown in the connector Test tab when `enabled: true`:

```typescript
test: {
  handler: async (ctx) => {
    await ctx.client.get(`${ctx.config.url}/health`);
    return {};
  },
  description?: string,
  enabled?: boolean, // requires throw-on-failure handler contract below
}
```

Test handler contract: **throw on failure**; do not return an `{ ok }` flag. A resolved
return value (including `{}` or optional data) is treated as success. Set `enabled: true` only
after migrating the handler to this contract. An inbound-only spec (events, no actions) keeps
`enabled: false`: Test is an outbound call.

The contract test treats the connection test as a read. If it sends a `POST`, for example a test message
to a webhook, list that request in the `queries` of `_test` in `vendor_api/fixtures.json`.

### Policies (Optional)

Configure connector behavior:

```typescript
policies: {
  rateLimit?: RateLimitPolicy,
  pagination?: PaginationPolicy,
  retry?: RetryPolicy,
  error?: ErrorPolicy,
  streaming?: StreamingPolicy,
}
```

## Inbound events

Outbound `actions` call the vendor. Inbound `events` are the other direction: the vendor POSTs to Kibana, and the spec turns that body into typed events. A bi-directional connector (the response-ops shape: ServiceNow, and the same pattern on Slack, GitHub, Datadog, and Microsoft Teams) declares `actions` and `events` together.

| Shape | What the spec has | Examples |
| --- | --- | --- |
| Dual | `actions` and `events` | `.servicenow_search` (incident, comment, work note, change approval), `.slack2`, `.github`, `.datadog` (`datadog.alert`), `.microsoft-teams` |
| Inbound-only | `events`, `actions: {}`, `test.enabled: false` | `.inboundWebhook` (`inboundWebhook.received`) |
| Outbound-only | `actions`, no `events` | Connectors that only call the vendor |

Workflows register one trigger per `events.definitions` entry (`requiresConnectorId: true`) whenever inbound events are enabled. That registration does not read `supportedFeatureIds`. On a brand-new connector type, declare `events` in the follow-up PR described under [Intermediate release state](#intermediate-release-state), together with `'workflows'`.

### Allowlist

`SPECS_ALLOWED_EVENTS` in [`src/specs_allowed_events.ts`](./src/specs_allowed_events.ts) is a temporary CI gate, not a runtime registry. A spec that sets `events` must list its `metadata.id` there, or `connector_spec_contract.test.ts` fails. Add the id in the same PR. Current members: `.datadog`, `.github`, `.inboundWebhook`, `.microsoft-teams`, `.servicenow_search`, `.slack2`.

The ingest route is gated by `xpack.actions.inboundEvents.enabled` (default `true`). LaunchDarkly `actions.inboundEventsEnabled` can force ingress off. Dual specs stay registered when ingress is off. Inbound-only types are unregistered.

### Ingest

```
POST {publicBaseUrl}/s/{spaceId}/api/actions/events/{connector_type_id}/{connector_id}
```

The `default` space has no `/s/{spaceId}` prefix. `{connector_type_id}` is the connector id with or without the leading dot. Auth is a connector-scoped ingest token: `Authorization: Bearer`, or `?token=` when `Authorization` is absent. The hub verifies that token before `handleEvents` runs. `handleEvents` does not receive secrets. Do not add `ingestTokenHash` to the connector schema; the factory injects it.

On a dual connector, Receive events stays off until it is turned on for that instance. The ingest token comes from rotate.

The hub accepts JSON and `application/x-www-form-urlencoded`. A form webhook may arrive as an object whose `payload` field is a JSON string (GitHub does this).

### Declaring events

Define the event in `@kbn/connector-topics` first (`src/events/<connector>.ts`, exported from the package index). The export is `{ name, eventSchema }`. `name` is the public event id and equals `buildEventId(metadata.id, definitionKey)`: `.github` + `issues` → `github.issues`. `eventSchema` is the spoke payload, a `z.object` wrapped in `lazySchema()`, with `.describe()` on each field. Leave `title`, `description`, and the hub fields off it.

In `src/specs/<connector>/events.ts`, build the spec event with `toConnectorSpecEvent` from that export. `title` and `description` stay on the spec and go through `i18n.translate`. Assign the export to `events` on the spec, next to `actions`. `handleEvents` emits `name`. Do not keep a second schema or a second event id on the spec.

Keep the payload flat. The hub rejects more than 32 keys, an `eventId` or `correlationKey` over 128 characters, more than 25 events per request by default (cap 250), or payloads over `xpack.actions.inboundEvents.maxBodyBytes` (default 1mb). The hub also adds `connectorId`, `connectorTypeId`, `spaceId`, and `correlationKey` onto the workflow trigger schema, so leave those off `eventSchema`.

```typescript
// @kbn/connector-topics src/events/my_connector.ts
import { lazySchema, z } from '@kbn/zod/v4';

const ItemCreatedEventSchema = lazySchema(() =>
  z.object({
    id: z.string().min(1).max(128).describe('Vendor id of the item.'),
    name: z.string().min(1).max(1024).describe('Item name.'),
  })
);

export const myConnectorItemCreated = {
  name: 'my_connector.item_created' as const,
  eventSchema: ItemCreatedEventSchema,
};
```

```typescript
// src/specs/my_connector/events.ts
import { i18n } from '@kbn/i18n';
import { myConnectorItemCreated } from '@kbn/connector-topics';
import {
  toConnectorSpecEvent,
  type ConnectorIngressContext,
  type ConnectorSpecEvents,
  type HandleEventsResult,
} from '../../connector_spec_events';

export const myConnectorEvents: ConnectorSpecEvents = {
  definitions: {
    item_created: toConnectorSpecEvent(myConnectorItemCreated, {
      title: i18n.translate('connectorSpecs.myConnector.events.itemCreated.title', {
        defaultMessage: 'Item created',
      }),
      description: i18n.translate('connectorSpecs.myConnector.events.itemCreated.description', {
        defaultMessage: 'An item was created.',
      }),
    }),
  },
  handleEvents: async (ctx: ConnectorIngressContext): Promise<HandleEventsResult> => {
    const parsed = myConnectorItemCreated.eventSchema.safeParse(ctx.rawBody);
    if (!parsed.success) {
      return { type: 'emit', events: [] };
    }
    return {
      type: 'emit',
      events: [
        {
          eventId: myConnectorItemCreated.name,
          correlationKey: parsed.data.id,
          payload: parsed.data,
        },
      ],
    };
  },
};
```

Declare a typed event when you can name the payload. A body you do not recognize returns `{ type: 'emit', events: [] }`. A vendor handshake (URL verification, a `validationToken` query, a top-level `challenge`) returns an HTTP ack and does not emit:

```typescript
return {
  type: 'http',
  httpResponse: { status: 200, body: { challenge } },
};
```

An emit may also set `httpResponse` when the vendor requires a specific response and the events must still be scheduled (Slack slash commands return HTTP 200 with an empty body). Ack bodies are at most 8KB. Response headers may only be `content-type` and `cache-control`.

`correlationKey` should be a vendor id when the payload has one (`event_id`, `sys_id`, a delivery id), so a retry is the same key. Fall back to a UUID only when the vendor sends none.

`ConnectorIngressContext` provides `rawBody`, `config` (no secrets), `connectorId`, `connectorTypeId`, `spaceId`, `log`, `query` (the ingest token is already removed), and `headers`. `headers` contains only the lowercase names listed on `events.headers`. Never list `authorization` or `cookie`. Do not log `rawBody` at info.

### Tests and docs

`events.test.ts` should cover:

- the connector id is in `SPECS_ALLOWED_EVENTS`
- every `eventId` is the `@kbn/connector-topics` `name`, which equals `buildEventId(metadata.id, key)`
- a recognized body emits that id and `validateEmittedEvents` accepts it
- an unrecognized body emits no events
- a handshake, when you have one, returns `type: 'http'` and does not emit

The connector doc page (`docs/reference/connectors-kibana/{type}-action-type.md`) states the ingest URL for this type id, how the vendor sends the token (`?token=` or a Bearer header), an example body, and which `event.*` fields a workflow should read.

## Authentication Patterns

When adding an auth type, put its implementation and tests in `src/auth_types` and add a CODEOWNERS rule for the implementing team. Export the definition from `src/all_auth_types.ts`. If it needs Node-only code, export the server implementation from `server.ts` under the same name and reuse the shared schema.

The auth type contract suite in `server.test.ts` checks every registered type. Add tests for the auth type's own behavior, including how it uses credentials and handles errors, with external requests mocked.

Use the client supplied by Actions for connector requests and `AuthContext.getToken` for token exchanges supported by the platform. The auth network contract in `src/auth_type_network_contract.test.ts` checks for direct network calls in auth modules and exercises each registered type with external requests blocked. If a type needs a new token exchange, use a platform-provided request function and declare the expected calls in that test. An auth type may also send its token request through the supplied client while configuring it, as the GCP types do, if it declares that token URL in `tokenRequests` with `sentThroughClient: true`: the network contract checks this, and Actions then exempts POSTs to that URL from `xpack.actions.allowedHosts` on that connector's client. Token URLs requested through `getToken` don't set it, as `getToken` checks them itself.

### Header-Based Authentication

```typescript
import { HeaderAuthSchema } from '../connector_spec';

schema: z.discriminatedUnion('method', [
  z.object({
    method: z.literal('headers'),
    headers: z.object({
      'X-API-Key': UISchemas.secret().describe('API Key'),
    }),
  }),
])
```

### Bearer Token Authentication

```typescript
import { BearerAuthSchema } from '../connector_spec';

schema: z.object({
  url: z.string().url(),
  ...BearerAuthSchema.shape,
})
```

### Basic Authentication

```typescript
import { BasicAuthSchema } from '../connector_spec';

schema: z.object({
  url: z.string().url(),
  ...BasicAuthSchema.shape,
})
```

## UI Metadata

Use the `withUIMeta` helper or `UISchemas` to add UI hints:

```typescript
import { withUIMeta, UISchemas } from '../connector_spec_ui';

// Sensitive field (password/token)
apiKey: UISchemas.secret('sk-...').describe('API Key')

// URL field
serverUrl: UISchemas.url('https://example.com').describe('Server URL')

// With custom metadata
field: withUIMeta(z.string(), {
  sensitive: true,
  section: 'Authentication',
  order: 1,
  placeholder: 'Enter value...',
  helpText: 'Additional help text',
}).describe('Field Label')
```

## Advanced Features

### Dynamic Options

Load dropdown options from another action:

```typescript
channel: z.string().meta({
  optionsFrom: {
    action: 'getChannels',
    map: (result) => result.channels.map(c => ({ 
      value: c.id, 
      label: c.name 
    })),
    cacheDuration: 300,
  },
}).describe('Channel')
```

### Conditional Fields

Show/hide fields based on other field values:

```typescript
customHost: z.string().meta({
  when: {
    field: 'serviceType',
    is: 'custom',
    then: 'show',
  },
}).describe('Custom Host')
```

### Streaming Support

Enable streaming responses:

```typescript
policies: {
  streaming: {
    enabled: true,
    mechanism: 'sse',  // or 'chunked', 'websocket'
    parser: 'ndjson',  // or 'json', 'text', 'custom'
  },
}
```

### Rate Limiting

Configure rate limit handling:

```typescript
policies: {
  rateLimit: {
    strategy: 'header',
    remainingHeader: 'X-RateLimit-Remaining',
    resetHeader: 'X-RateLimit-Reset',
  },
}
```

## Icons

Icons can be provided in two ways: **built-in EUI icons** (for simple cases) or **lazy-loaded React components** (for custom icons).

### Method 1: Built-in EUI Icons

For connectors that don't need custom branding, you can use any built-in EUI icon by setting the icon name in metadata:

```typescript
metadata: {
  id: '.my_connector',
  displayName: 'My Connector',
  icon: 'addDataApp',  // Any EUI icon name (e.g., 'globe', 'link', 'cloud', etc.)
}
```

**Pros**: Simple, no additional files needed, no bundle size impact  
**Cons**: Limited to EUI's built-in icon set

**Note**: The `icon` field in metadata should **only** be used for EUI icon names. For custom icons, use the lazy-loaded approach below.

### Method 2: Lazy-Loaded Custom Icons (For Custom Branding)

For custom icons (logos, branded images, etc.), use lazy-loaded React components. This approach keeps custom icon assets out of the main bundle and loads them on-demand. To use lazy icons:

1. **Create an icon component** in `src/specs/{connector_folder}/icon/`:

**Option A: Using EuiIcon with an image file**

```typescript
// src/specs/my_connector/icon/index.tsx
import React from 'react';
import { EuiIcon } from '@elastic/eui';
import type { ConnectorIconProps } from '../../../types';
import myIcon from './my_connector.png'; // or .jpg, .svg

export default (props: ConnectorIconProps) => {
  return <EuiIcon type={myIcon} {...props} />;
};
```

**Option B: Using a custom SVG component**

```typescript
// src/icons/my_connector.tsx
import React from 'react';
import type { ConnectorIconProps } from '../types';

export default (props: ConnectorIconProps) => {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="#00A6C1" {...props}>
      <path d="M88.5,20.3c0-3.5-3.8-6.7-7.8-6.7H46V30h42.5L88.5,20.3z" />
    </svg>
  );
};
```

2. **Register the icon** in `src/connector_icons_map.ts`:

```typescript
// src/connector_icons_map.ts
import { lazy } from 'react';
import type { ConnectorIconProps } from './types';

export const ConnectorIconsMap: Map<
  string,
  React.LazyExoticComponent<React.ComponentType<ConnectorIconProps>>
> = new Map([
  // ... existing icons ...
  [
    '.my_connector',
    lazy(() => import(/* webpackChunkName: "connectorIconMyConnector" */ './specs/my_connector/icon')),
  ],
]);
```

3. **Omit the icon from metadata** (or leave it undefined):

```typescript
// src/specs/my_connector.ts
export const MyConnector: SingleFileConnectorDefinition = {
  metadata: {
    id: '.my_connector',  // Must match the key in ConnectorIconsMap
    displayName: 'My Connector',
    // icon is optional - will be resolved from ConnectorIconsMap
  },
  // ... rest of the definition
};
```

**Pros**: Better performance, code splitting, icons loaded on-demand, supports custom branding  
**Cons**: Requires additional files and registration

### Icon Resolution Priority

The system resolves icons in the following order:

1. If `metadata.icon` is set (EUI icon name), it's used directly
2. If `metadata.icon` is not set, the system looks up the connector ID in `ConnectorIconsMap`
3. If no icon is found, defaults to the `'globe'` icon

## TypeScript Support

The package provides full TypeScript support:

```typescript
import type { 
  ConnectorSpec,
  ActionDefinition,
  ConnectorMetadata,
} from '@kbn/connector-specs';
```

## Vendor API artifacts and contract tests

Each connector can have a `vendor_api/` folder next to its spec, recording the vendor API it depends on. Contract tests run its actions offline against that API, and a weekly drift check compares it with the vendor's latest specs. The [`@kbn/connector-vendor-api-tooling` README](../kbn-connector-vendor-api-tooling/README.md) describes the artifacts, the `node scripts/connector_vendor_api` commands, drift detection and running a connector against its contract emulator.

## Related Documentation

- [Connector Spec](./src/connector_spec.ts) - Full API reference
- [Inbound events](./src/connector_spec_events.ts) - `events`, `handleEvents`, and ingress context
- [UI Metadata System](./src/connector_spec_ui.ts) - UI derivation documentation
- [Vendor API tooling](../kbn-connector-vendor-api-tooling/README.md) - Vendor API artifacts, contract tests and drift detection
- [Client types](./src/lib/clients/README.md) - Authoring and review checklist for pooled `ctx.getClient` client types

## Contributing

When adding a new **pooled client type** (`ctx.getClient`), follow [src/lib/clients/README.md](./src/lib/clients/README.md) — keep the client self-contained under `lib/<client>/`, apply `networkSettings` in `build`, register it on `clientTypes`, and leave `create_connector_from_spec.ts` alone unless you need an Actions-only override. Registration is a deliberate production enablement.

When adding a new connector:

1. Create the connector folder in `src/specs/<connector>/` with `<connector>.ts`
2. Export it from `src/all_specs.ts`
3. (Optional) Add an icon:
   - For simple cases: Use a built-in EUI icon by setting `metadata.icon` to an EUI icon name (e.g., `'globe'`, `'addDataApp'`)
   - For custom branding: Create a lazy icon component in `src/specs/<connector>/icon/` and register it in `src/connector_icons_map.ts`
4. Follow the existing patterns for consistency
5. Include proper TypeScript types
6. Add appropriate UI metadata for better UX
7. Consider adding a test file (`src/specs/{connector}.test.ts`) to validate your action handlers. See existing connector tests for examples.
8. When the vendor pushes webhooks, subscriptions, or callbacks, add `events` on this same spec (see [Inbound events](#inbound-events)). On a brand-new connector type, that waits for the follow-up PR in [Intermediate release state](#intermediate-release-state), together with `'workflows'`. Add the connector id to `SPECS_ALLOWED_EVENTS` and cover `handleEvents` in `{connector}/events.test.ts`.
9. End-user documentation for connectors lives in `docs/reference/connectors-kibana/{connector-name}-action-type.md`. See existing connector docs for the expected structure. Don't forget to update the TOC and relevant `_snippets/` files! A connector with `events` documents the ingest URL, the token, and an example payload.

### Adding a Lazy Icon

When creating a new connector with a lazy icon:

1. Create the icon component file(s):
   - For simple SVGs: `src/specs/{connector_folder}/icon/index.tsx`
   - For icons with assets: `src/specs/{connector_folder}/icon/index.tsx` and asset files
2. Register in `src/connector_icons_map.ts`:
   ```typescript
   [
     '.your_connector_id',
     lazy(() => import(/* webpackChunkName: "connectorIconYourConnector" */ './specs/your_connector_folder/icon')),
   ],
   ```
3. Ensure `metadata.id` in your spec matches the key in the map (including the leading dot)

## License

Elastic License 2.0 OR AGPL-3.0-only OR SSPL-1.0
