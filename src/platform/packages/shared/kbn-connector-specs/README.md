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
- Pre-configured schema helpers (`UISchemas.secret()`, `UISchemas.textarea()`, etc.)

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

// Multi-line text
message: UISchemas.textarea({ rows: 5 }).describe('Message')

// JSON editor
config: UISchemas.json().describe('Configuration')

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

## Contract Tests

`createContractContext` (in `src/test/vendor_api`) runs actions offline against the vendor's OpenAPI spec, using [`@kbn/connector-emulate`](../kbn-connector-emulate/README.md). The handler gets a real axios client, authenticated by the connector's own auth type, whose requests are validated and answered by the mock:

```typescript
import { createContractContext } from '../../test/vendor_api/create_contract_context';

const { runAction, mock } = await createContractContext({
  connector: FirecrawlConnector,
  specs: [firecrawlOpenApiSpec],
});

await runAction('scrape', { url: 'https://example.com' });
expect(mock.calls.flatMap(({ requestViolations }) => requestViolations)).toEqual([]);
```

Inputs are parsed with the action's schema first. Auth secrets the test leaves out get the auth type's defaults, or placeholders its schema accepts; `serviceAccountJson` gets a service account key with a throwaway RSA key, so GCP auth types can sign their JWTs. OAuth auth types get a fixed access token.

`AuthContext` and `ActionContext` have an optional `fetchTestOnly`, set only by contract contexts (never in Kibana, where the global `fetch` is used). It exists so auth helpers that exchange tokens themselves, such as GCP's, can reach the mock, which answers token URLs. Do not use it for vendor calls: those must go through `client`, which applies Kibana's proxy and SSL settings. While a contract context configures its auth type or runs an action, the global `fetch` throws, so a request that bypasses the mock fails instead of reaching the network.

## Vendor API artifacts

Each connector can have a `vendor_api/` folder next to its spec, recording the vendor API it depends on ([#295685](https://github.com/elastic/kibana/issues/295685)). `recordActions` (in `src/test/vendor_api`) produces most of it: it runs every action against the contract mock, with inputs generated from the action's schema, and records the vendor operations each one calls. The inputs are:

- one without optional properties, and one with them;
- one at the schema's upper bounds: longest strings (`max` up to 65,536 characters, or 1024 characters when unbounded), largest numbers, fullest arrays and the last enum value;
- one per enum value, so every value the schema allows is sent once.

The vendor spec rejecting any of them fails recording, so the action's schema has to be at least as strict as the vendor's: a limit the vendor doesn't have is fine, a looser one isn't.

```sh
# Before writing the connector: list what a vendor spec offers, which adds it to manifest.json
node scripts/connector_vendor_api --inspect --connector datadog --source v1=https://… --grep monitor
# Then describe the operations to call
node scripts/connector_vendor_api --inspect --connector datadog --operation 'GET /api/v1/monitor'
# First recording: against the inspected sources, or name each vendor spec; YAML or JSON, external $refs are bundled
node scripts/connector_vendor_api --connector datadog [--source v1=https://… --source v2=https://…]
# After changing the connector: record offline against the committed snapshots
node scripts/connector_vendor_api --connector datadog
# Pick up vendor changes: fetch every source in manifest.json again
node scripts/connector_vendor_api --connector datadog --refresh
# CI: write nothing, fail if anything would change
node scripts/connector_vendor_api --connector datadog --check
# Specs of tens of megabytes, such as Microsoft Graph's, need a larger heap to fetch
NODE_OPTIONS=--max-old-space-size=8192 node scripts/connector_vendor_api --connector microsoft-teams --refresh
```

Fetched documents are kept by URL in `data/connector_vendor_api` (not committed), and the manifest's `fetchedAt` says when. A spec inspected before writing a connector is then the one it is recorded against, even when the vendor publishes it from a moving branch. `--refresh` fetches every source again.

`--inspect` needs no connector code, so it can run before any exists. It loads specs the way recording does (converted to OpenAPI 3, `$ref`s bundled, and with `--connector`, the connector's manifest sources and overlay). With `--connector`, `--source` specs the manifest doesn't have yet are added to it, so the source is declared once; a source it has can only be moved by recording with `--source`. A connector that isn't written yet keeps them in `specs/<id>/vendor_api`, with underscores for the id's hyphens, so write its spec in that folder. It then either lists operations (`METHOD path operationId summary`, up to 200 per source; narrow with `--grep`) or, for each `--operation` (`METHOD /path` or an `operationId`), prints as YAML what an action needs to call it: servers, security schemes and required scopes, every parameter with its location and effective `style`/`explode`, the request body and success response schemas with `$ref`s inlined `--depth` levels deep (default 4), and the `pagination` descriptor recording would propose. Examples and `x-` extensions are left out and descriptions shortened, so even a large spec gives a short answer.

Vendors that publish their API reference as Markdown pages with an [`llms.txt`](https://llmstxt.org) index, instead of a spec, are recorded from those pages. `--format` names the template the pages follow (`databricks-markdown` or `brave-markdown`, see the `@kbn/connector-emulate` README), and the source's URL is the index. `--pages` limits the pages fetched to URL prefixes, absolute or relative to the index, such as the folders of the API groups the connector calls; without it, every page the index links to on its own origin is fetched. Both are kept in `manifest.json`, so `--refresh` needs neither:

```sh
node scripts/connector_vendor_api --connector brave-search --source search=https://api-dashboard.search.brave.com/llms.txt --format search=brave-markdown --pages search=api-reference/web/search/
node scripts/connector_vendor_api --connector databricks --source docs=https://docs.databricks.com/api/llms.txt --format docs=databricks-markdown --pages docs=jobs/v2/ --pages docs=clusters/v2/ --pages docs=warehouses/v1/ --pages docs=alerts/v1/
```

The pages are converted to OpenAPI with `convertMarkdownReference`, and recorded, projected and snapshotted like any other source. A prefix that selects no page fails the run, as the vendor may have moved the group. `--inspect` takes `--format` and `--pages` too, and adds them to the manifest with the source.

The folder holds:

- `manifest.json`: the sources and the operations each action calls.
- `snapshots/<source>.openapi.json`: each vendor spec, converted to OpenAPI 3 if needed (from Swagger 2.0, from a Google API Discovery document such as `https://gmail.googleapis.com/$discovery/rest?version=v1`, or from an AWS Smithy model, such as the files in [`aws/api-models-aws`](https://github.com/aws/api-models-aws), read from `main` so that drift sees a change; `awsJson1_0` and `awsJson1_1` services, such as CloudWatch, become an operation per `POST /<Operation>`, marked `x-amz-json` so the mock serves them by `X-Amz-Target`) and cut down to the recorded operations (under `paths`, or AutoRest's `x-ms-paths` for specs such as Azure Blob Storage's) and what they reference. Descriptions, examples and `x-` extensions other than `x-speakeasy-pagination`, `x-ms-pageable` and `x-ms-skip-url-encoding` (which marks a path parameter that spans segments, such as Azure's `{scope}`), and the routing that converted Smithy models carry (`x-path-parameter` for S3's virtual-hosted buckets, `x-optional-fixed-query` for its `x-id`) are dropped so that wording changes don't produce diffs. Snapshots are the vendor's spec as published: the overlay is not applied to them, but they keep the components its updates reference.
- `snapshots/<source>.graphql` and `snapshots/<source>.mcp.json`: for GraphQL and MCP sources, the root fields or tools the actions call and what they reach, without documentation. See [GraphQL and MCP sources](#graphql-and-mcp-sources).
- `overlay.yaml` (optional): an [OpenAPI Overlay](https://spec.openapis.org/overlay/latest.html) correcting the vendor specs, applied whenever they are loaded, including while recording. An action that matches nothing in specs fetched from the vendor (`--refresh`, `--drift`) is reported, as the vendor may have fixed the spec. Offline runs (`--check`) don't report it: a snapshot only has the operations the connector calls, so the action may still be needed.
- `fixtures.json` (optional): see below.

Actions run with a connector config sampled from the connector's `schema`, required properties only, so optional settings such as custom base URLs keep their defaults. They run under each auth type in `auth.types`, with placeholder secrets, and the manifest lists the operations reached under any of them, so an action that only some auth types allow (such as Gmail's write actions, which Elastic-managed OAuth refuses) is still recorded.

Connectors that can't have a vendor spec, such as ones that talk to a database driver instead of an HTTP API, are listed in `src/test/vendor_api/vendor_api_exemptions.json`, by `metadata.id` with a reason. Existing connectors without a `vendor_api` folder are simply not recorded yet; [#295688](https://github.com/elastic/kibana/issues/295688) backfills them.

Recording checks each action's `scope`. A `read` action may only send `GET`, `HEAD` or `OPTIONS`, or call the operations its fixture lists in `queries`, so other tools (such as live verification) can rely on `scope: 'read'` meaning the action changes no vendor state.

Recording also checks OAuth scopes. Auth types that get a token through `getToken` (such as `oauth_authorization_code` and `oauth_client_credentials`) receive one carrying the `scope` they request, usually the auth type's `defaults`, and the mock runs with `checkScopes: 'report'`: a request whose operation needs a scope the token lacks is still answered, so the recording doesn't change, but it is reported with the granted scopes and those that would do. The scopes a spec lists for an operation are read as alternatives, as vendors mean them. Scopes the contract context samples aren't checked: an auth type without a default `scope` requests its own fallback, as it would in Kibana. Where the vendor's spec is wrong about scopes, correct it in `overlay.yaml`.

The script fails when:

- a request breaks the spec;
- a `read` action sends any other request;
- an operation an action calls needs OAuth scopes its auth type doesn't request;
- a `queries` entry is never needed;
- a response override breaks the spec;
- a request matches no operation and isn't listed in `unmatched`;
- an operation looks like it returns a collection, but has no `pagination` and none could be proposed;
- an action throws before sending a request under every auth type, so nothing it calls would be recorded.

Other handler errors, auth types that can't be used against the contract mock, and proposed `pagination` descriptors are reported as warnings. An action's errors under an auth type it refuses are left out when another auth type works.

### Contract test

`src/test/vendor_api/connector_spec_vendor_api_contract.test.ts` runs in the package's Jest config, offline. It fails when:

- a connector has both a `vendor_api/manifest.json` and an exemption, or an exemption names no connector;
- coverage shrinks since the merge base (`GITHUB_PR_MERGE_BASE` in CI, otherwise the merge base with `upstream/main` or `origin/main`): a connector that had a `vendor_api/manifest.json` there no longer has one, or a new connector has neither a `vendor_api/manifest.json` nor an exemption. Without a merge base, this check is skipped;
- re-recording a connector against its committed snapshots finds a problem from the list above, or would change `manifest.json` or a snapshot. This catches actions added or changed without rerunning the script.

### `manifest.json`

```json
{
  "sources": {
    "v1": {
      "format": "openapi",
      "url": "https://example.com/openapi.json",
      "apiVersion": "1.0",
      "fetchedAt": "2026-10-07T00:00:00Z"
    }
  },
  "operations": {
    "search": [
      {
        "source": "v1",
        "method": "get",
        "path": "/search",
        "pagination": {
          "style": "cursor",
          "request": { "cursorParam": "cursor", "sizeParam": "limit" },
          "response": { "itemsPath": "results", "nextPath": "next_cursor" }
        }
      }
    ]
  },
  "unmatched": {
    "mute": [{ "method": "post", "path": "/v1/monitor/{id}/mute", "reason": "Missing from the spec; see #123" }]
  }
}
```

- `sources`: one entry per vendor spec. `format` is what the vendor publishes (`openapi`, `swagger`, `discovery` or `smithy`, or the template of a Markdown reference, whose `url` is its `llms.txt` index and `pages` the URL prefixes fetched). `apiVersion` is the spec's `info.version`; Markdown references have none. `fetchedAt` only changes when the snapshot changes. An optional `note`, written by hand and kept on updates, explains an unusual source, such as a vendor test fixture.
- `operations`: per action, the operations its runs matched, by source, lowercase method and path template, sorted.
- `pagination`: how an operation pages, as the contract mock takes it (see the `@kbn/connector-emulate` README), or `"none"` for one that returns everything at once. Operations look like they return a collection when they take a cursor, offset or page parameter, a page size next to an array in the response, or return a bare array. For those without one, the script proposes a descriptor from `x-speakeasy-pagination`, `x-ms-pageable` or parameter and field names, and warns so it gets reviewed; when it can't, it fails until one is declared. Declared descriptors are kept on every run.
- `unmatched`: per action, requests that match no operation in any source, with the reason that's expected. A `{name}` path segment matches any value, as the generated inputs vary. A request that matches nothing and isn't listed fails the script.

Keys are sorted at every depth (`serializeManifest`), so regenerating without vendor changes produces no diff. `vendorApiManifestSchema` is the schema.

### `fixtures.json` (optional)

```json
{
  "getCard": {
    "input": { "cardId": "5f0c1e2d3b4a596877665544" },
    "responses": [{ "method": "GET", "path": "/cards/{id}", "status": 200, "body": { "id": "5f0c1e2d3b4a596877665544" } }]
  },
  "searchCards": {
    "queries": [{ "source": "v1", "method": "POST", "path": "/cards/search" }]
  }
}
```

Per action:

- `input`: merged into each generated input, for values the schema can't describe, such as cross-field rules or IDs with a vendor format. A list of inputs generates the inputs once per entry, for rules no single value satisfies in every input, such as two mutually exclusive options.
- `config`: merged into the connector config for the action's runs. Recording samples only the required config fields, so use this to set an optional field the action needs, such as a second server URL.
- `queries`: for a `read` action, operations that use another method but only query, such as a search sent as `POST`. Each entry states that the operation changes no vendor state, so reviewers should check it. A `source` restricts an entry to one spec. Requests that match no operation (those in `"unmatched"`, such as calls to a vendor's MCP server) are matched by their path, where a `{name}` segment matches any segment.
- `responses`: served by the mock for the action's runs instead of sampled responses, so handlers that branch on a response take the intended path. A `source` restricts an override to one spec, and a `when` (`path`, `query` and `headers` by value, and the `body` fields it lists) to the requests with those values. Overrides that break the spec, or name an operation it lacks, are reported.

`vendorApiFixturesSchema` is the schema.

### GraphQL and MCP sources

Connectors that call a GraphQL API or an MCP server have no paths to record, so their operations go by name: `{ "source": "main", "name": "query boards" }` for a GraphQL root field, and `tools/call search` for an MCP tool. A connector can mix them with OpenAPI sources. Name the format, and the URLs the connector calls, as the spec's URL doesn't tell:

```bash
node scripts/connector_vendor_api --connector monday_com \
  --source main=https://example.com/schema.graphql --format main=graphql \
  --endpoint main=https://api.monday.com/v2
```

- A `graphql` source's URL serves SDL or an introspection result, and an `mcp` source's serves a `tools/list` result, wrapped in JSON-RPC or not. The URL is only read with `GET`, so a server that needs an introspection request or an MCP session, or credentials, is captured once and served from a file.
- Where an MCP server's own `tools/list` needs a session or credentials but its vendor publishes a document per tool, `--tool name=url` pins those instead, as URLs absolute or relative to the source's URL. GitHub's server is an example: its repository publishes a definition per tool. This excerpt lists two of them, and a real source lists every tool the connector's actions call, as recording runs them all:

  ```bash
  node scripts/connector_vendor_api --connector github \
    --source mcp=https://raw.githubusercontent.com/github/github-mcp-server/main/pkg/github/__toolsnaps__/ \
    --format mcp=mcp --endpoint mcp=https://api.githubcopilot.com/mcp/ \
    --tool mcp=get_me.snap --tool mcp=search_code.snap
  ```

  Every listed document must be fetched, so a tool the vendor stops publishing fails the source rather than leaving the snapshot quietly short of it. The source's own URL is then never read, and the tools are kept in the order they are listed.
- Where the vendor publishes nothing at all and only serves the spec to a request carrying credentials, the source is **captured** once and committed as the snapshot. Fetch the document yourself, with credentials, save it to a file, and record against it with `--capture`, plus a `--note` saying what capturing it took:

  ```bash
  node scripts/connector_vendor_api --connector box \
    --source mcp=https://mcp.box.com --format mcp=mcp --endpoint mcp=https://mcp.box.com \
    --capture mcp=box_tools.json --note mcp="tools/list of mcp.box.com, called with a developer token"
  ```

  The file has to be the whole document, as the URL serves it: it is the only thing read, so a spec that `$ref`s other files fails, and a Markdown reference, read from an index and the pages it links to, can't be captured. A first capture needs `--note`; a capture again keeps the note unless `--note` replaces it. The source is marked `"captured": true` and is never fetched again: `--refresh` keeps the snapshot, and `--drift` reports the source as `captured` instead of trying to fetch it, which would only answer 401 and open an issue every week. To refresh it, capture it again the same way; the new capture replaces the snapshot, and can also change the source's URL, format or endpoints. Without `--capture`, `--source`, `--format`, `--pages`, `--endpoint` and `--tool` can't change a captured source, as its snapshot was taken from the URL the manifest names. A server such as Box's, whose `tools/list` only answers to credentials, is pinned this way.
- Follow the vendor where you can: a moving branch such as `main`, or a URL that always serves the latest file. A URL pinned to a commit always returns the same document, so `--drift` could never see a vendor change in it. Where the vendor only publishes a file per release or a dated file, with no URL for the latest (UniFi's `/network/v10.4.57/openapi.json`, Google's `GTI_API_v3_openapi_spec_10022025.json`), mark the source `"pinned": true` in `manifest.json` and give it a `note` saying why it can't follow the vendor. It is fetched like any other, so a vendor that removes the file still raises an issue and a change is still reported. Drift reports its status as for any source and adds `pinned: true`, as `unchanged` can't show a vendor change at a fixed URL; a drift issue shows it as `pinned URL`. Refreshing it means moving its URL with `--source`, which keeps `pinned` and `latest`; remove them by hand once a source follows the vendor. A source whose URL names a version can say where the vendor announces newer ones, with `"latest": { "url": ..., "pattern": ... }`: a page or API response, and a pattern with one capture group that finds a version in it and in the source's URL (`/network/(v\d+(?:\.\d+)+)` for UniFi, whose `/network/` page links the latest release). `--drift` fetches the page and, when the highest version it names is above the URL's, reports the source and opens an issue, since nothing else would show a version that is a new file. The newer version alone doesn't hold back the refresh PR: the snapshot of the version the URL names keeps refreshing, and the issue lists only the newer version, as the refresh PR has the spec changes. A page that names no version only logs a warning. Moving to the new version is a connector update: `--source <name>=<url>` refreshes the snapshot and shows what changed. A path that carries an API version, such as Azure's `stable/2021-04-10/`, has the same limit on `main`: a new version is a new file. For Azure, point `latest` at the GitHub contents API listing of the `stable` folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/contents/<folder>/stable`, pattern `stable/(\d{4}-\d{2}-\d{2})`), but only where every version folder holds the file the source reads: a folder shared by several specs, such as Monitor's `Insights/stable`, lists versions that lack it, and would report one that isn't there. For those, point `latest` at the recursive Git tree of the folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/git/trees/main:<folder>?recursive=1`) and name the file in the pattern (`stable/(\d{4}-\d{2}-\d{2})/actionGroups_API\.json`), so only versions that hold it count.
- `--inspect` skips GraphQL and MCP sources, as it reads OpenAPI operations, and captured sources, as the vendor wouldn't serve them to a plain fetch.
- A `read` action may call GraphQL queries and MCP tools annotated `readOnlyHint`. Anything else needs a `{ "name": "..." }` entry in the action's `queries` in `fixtures.json`, which says it changes no vendor state.
- `--drift` classifies changes to the operations the connector calls, as `oasdiff` does for OpenAPI. A response that widens is breaking, as a connector reading it may not handle the new value: for GraphQL a new value of an enum a response can hold, or a new union member (`findSchemaChanges`), and for MCP a new output enum value. New optional input is non-breaking, as is a new value of an enum only requests send. An MCP tool losing its `readOnlyHint` is breaking, as read actions may only call read-only tools. Any other change to an MCP schema, such as a tighter bound, is treated as breaking.

### Drift detection

`--drift` compares a connector's committed artifacts with the vendor's latest specs, without writing them:

```bash
# One connector, or every connector with a manifest when --connector is left out
node scripts/connector_vendor_api --drift --connector firecrawl --report target/drift.json
```

For each connector it:

- fetches every source in `manifest.json` (a source that doesn't load is reported as unreachable);
- records the actions against the committed snapshots and against the latest specs, with the overlay applied, as a refresh would, but in a temporary copy of the folder;
- compares each regenerated snapshot with the committed one and classifies the changes with [`oasdiff`](https://github.com/oasdiff/oasdiff) `changelog`. The binary is `OASDIFF_BIN`, else `oasdiff` on the `PATH`, as for `@kbn/api-contracts`; Kibana's CI agents have it. A response that widens (a new enum value, a longer string) is breaking, since a connector reading the field may not handle it; deprecations are their own kind;
- reports overlay actions that no longer match the latest specs.

Each connector in the JSON report gets a `verdict`: `healthy`, `vendor-drift` (the actions pass against the snapshots but not the latest specs), `kibana-regression` (they fail against the snapshots already) or `unknown` (a spec didn't load). Its `outcome` says what to do: `none`, `refresh` (only non-breaking changes, or the actions now call other operations, and everything passes; a run with `--refresh` updates the artifacts) or `issue` (anything breaking, deprecated, unreachable, unclassified without `oasdiff`, failing, or a stale overlay action). A new `info.version` alone changes nothing, since some vendors bump it on every deploy.

Each source gets a `status`: `unchanged` or `changed` (its latest spec loaded and is the same as, or differs from, the snapshot), `unreachable` (it didn't load), `captured` (never fetched) or `not-compared` (it loaded, but another source of the connector didn't, and the actions are only recorded against all of them at once). A source with `latest` also gets `newerVersion` when the vendor names a higher version, which opens an issue without holding back a refresh, or `newerVersionError` when the page couldn't be read. A source marked `pinned` in the manifest gets `pinned: true`.

A connector the check can't run on at all is reported with an `error` instead.

`--surface` turns a report into GitHub issues, with `gh` and its `GITHUB_TOKEN`:

```bash
node scripts/connector_vendor_api --surface --report target/drift.json --github-repo elastic/kibana --dry-run
```

Each connector whose outcome is `issue` gets one issue labelled `connector-validation`, found again on later runs by a marker in its body. The issue reports the two-mock result, the classified changes, the problems and the stale overlay actions, and mentions the CODEOWNERS of the connector's folder. A later run updates it when the findings change, reopens it when the connector drifts again, and closes it once the connector no longer needs an issue or no longer has vendor API artifacts. The issue points to the `/update-connector` skill, which fixes the connector. The summary (`--summary`, default `target/connector_vendor_api/drift_summary.json`) lists the connectors to refresh, with the body of the refresh PR. `--dry-run` reads the issues but only logs what it would write.

The `kibana / connector vendor API drift` Buildkite pipeline (`.buildkite/pipelines/connector_vendor_api_drift.yml`) runs both weekly, creates the `connector-validation` label if it's missing, and refreshes the artifacts of the `refresh` connectors in a single bot PR, which it closes once there is nothing left to refresh. Start a build by hand to check now; set `CONNECTOR_VENDOR_API_CONNECTOR` on the build to check one connector, which leaves the refresh PR alone. `CONNECTOR_VENDOR_API_GITHUB_REPO` in its resource definition switches it from a dry run (empty) to a sandbox repository or to `elastic/kibana`.

`--coverage` writes one JSON document per connector as NDJSON (default `target/connector_vendor_api/coverage.ndjson`, or `--report`; `--json` writes one JSON array to `coverage.json` instead), from the committed artifacts and without network access: its direction (actions, events or both), API types (the format of each source, plus `mcp` when actions call an MCP server no source describes; for an exempt connector, one type read from the exemption's free-text reason) with `api_type_actions`, how many actions call each (monday.com: 11 MCP, 7 GraphQL; an action that calls two kinds counts under both), `total_actions`, every action it declares (`api_type_actions` counts an action under each kind of API it calls, and an action whose requests the manifest only lists as unmatched falls into a bucket just when those requests are MCP, so its values both double-count and omit: urlscan.io declares 7 actions and buckets 3. It gives each type's share of the declared actions, not a unique count of the actions a vendor spec covers, so `total_actions` is the denominator to measure coverage against), auth types, whether the emulator can serve it and what stops it, where its mock responses come from, whether it has a vendor spec to check for drift, and where it is available (Workflows, Agent Builder). A coverage dashboard reads it.

```bash
node scripts/connector_vendor_api --coverage
```

### Running a connector in Kibana against its contract mock

`node scripts/connector_emulate` serves a connector's contract mock as an HTTP forward proxy (see the server mode section of `@kbn/connector-emulate`'s README), so a running Kibana can execute the connector without vendor credentials:

```bash
# Answers from the committed snapshots, with the overlay applied
node scripts/connector_emulate --connector firecrawl
# Answers from each source's current vendor spec instead
node scripts/connector_emulate --connector firecrawl --spec latest --port 5691
```

The mock answers with the manifest's pagination, but not with the per-action `responses` in `fixtures.json`, because a proxied request doesn't say which action sent it. To serve specific responses for one run, such as an empty inbox or a rate limit, pass them with `--fixtures` and `--recordings`:

```bash
# fixtures.json-style responses: [{ "method": "POST", "path": "/scrape", "status": 200, "body": { ... } }]
node scripts/connector_emulate --connector firecrawl --fixtures scenarios/empty_results.json
# Recordings ({ "exchanges": [{ operation, request, response }] }): one file, or a folder of them
node scripts/connector_emulate --connector firecrawl --recordings scenarios/recorded/
```

A fixture can take a `when`, to answer only some requests. A request gets the matching fixture that checks the most values, else the operation's fixture without `when`. Fixtures are served as written, so on a paginated operation, give one per page:

```json
[
  { "method": "GET", "path": "/items", "status": 200, "body": { "items": [{ "id": "1" }], "next": "two" } },
  { "method": "GET", "path": "/items", "when": { "query": { "cursor": "two" } }, "status": 200, "body": { "items": [] } },
  { "method": "GET", "path": "/items/{id}", "when": { "path": { "id": "missing" } }, "status": 404 }
]
```

For an action that polls until a job finishes, such as Firecrawl's `crawlAndWait`, give `responses` in place of `status`, `headers` and `body`. The requests the fixture answers get them in turn, the last one repeating, and `POST /_mock/reset` starts the sequence again:

```json
[
  {
    "method": "GET",
    "path": "/crawl/{id}",
    "responses": [
      { "status": 200, "body": { "status": "scraping" } },
      { "status": 200, "body": { "status": "completed", "data": [] } }
    ]
  }
]
```

Paths are the spec's path templates, relative to its server URL. Fixtures are served first, then conforming recordings (those given for the run ahead of any committed in `vendor_api/recordings/`), then the spec's examples and samples. Fixtures and recordings the spec rejects are listed on startup.

It logs every request with its status, where the response came from (`[fixture]` or `[recording]`), and the violations of failed ones. Tests read and reset the calls through the control endpoints on the proxy's own origin (`GET /_mock/calls`, `POST /_mock/reset`, `GET /_mock/operations`, or `createEmulatorControl` from `@kbn/connector-emulate`). On startup it prints the Kibana settings to use: `xpack.actions.proxyUrl` pointing at the proxy, and `xpack.actions.customHostSettings` entries that trust its CA for the vendor hosts in the specs, including per-operation servers and OAuth token URLs. Vendor hosts that come from connector config, such as a tenant's subdomain, need the CA trusted for every host instead, by starting Kibana with `NODE_EXTRA_CA_CERTS=data/connector_emulate/ca.crt`. The CA is created there on first use and reused afterwards, so Kibana keeps trusting it when the mock restarts.

#### Several connectors in one Kibana

One proxy can serve several connectors, so one Kibana runs all their tests:

```bash
node scripts/connector_emulate --connector outlook,one_drive
# Every connector with a vendor_api/manifest.json
node scripts/connector_emulate --all
# Run fixtures and recordings name their connector
node scripts/connector_emulate --connector outlook,one_drive --fixtures outlook=scenarios/empty_inbox.json
```

Each connector is answered from its own specs, overlay, fixtures and recordings. A request goes to the connector whose credential it carries: `emulate-<id>`, e.g. `emulate-one_drive`, as an API key, token, Basic auth user or password, OAuth client ID, or a claim of a JWT assertion. The tokens its token URLs issue carry the credential too, so OAuth connectors only need it as their client ID. Other requests go to the first connector whose specs name the URL's host, else the first whose specs match it with a relative server, as self-hosted products' specs declare. Vendor hosts that several connectors call, such as `graph.microsoft.com`, are listed on startup: give those connectors the credential so they get their own responses.

The control endpoints take `?connector=<id>` (`createEmulatorControl(proxyUrl, { connector })`) to see or reset only that connector's calls, so tests running in parallel don't read or clear each other's. Start Kibana with `NODE_EXTRA_CA_CERTS` rather than the printed `customHostSettings`, which list every vendor host. To compare the committed snapshots with the latest vendor specs, run one proxy and one Kibana per `--spec`, as Kibana has one `xpack.actions.proxyUrl`.

## Related Documentation

- [Connector Spec](./src/connector_spec.ts) - Full API reference
- [Inbound events](./src/connector_spec_events.ts) - `events`, `handleEvents`, and ingress context
- [UI Metadata System](./src/connector_spec_ui.ts) - UI derivation documentation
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
