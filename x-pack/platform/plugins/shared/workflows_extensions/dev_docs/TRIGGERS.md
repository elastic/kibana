# Event-driven triggers: contributing and approval

## Contributing Event-Driven Triggers

This section provides a complete guide for contributors who want to add event-driven triggers so workflows can subscribe and run when events occur. Triggers are registered from **your plugin**, not from inside `workflows_extensions` (same ownership rule as [custom steps](STEPS.md#contributing-custom-step-types)).

**Agent skill:** Cursor and Claude agents should use the [`workflows-custom-triggers`](../.claude/skills/workflows-custom-triggers/SKILL.md) skill for plugin discovery, file layout conventions, and review checklists. This doc remains the canonical source for implementation steps and code templates.

**Quick checklist:**

1. Define common trigger (id, eventSchema, title, description; optional documentation and snippets) in your plugin
2. Register on server and public in plugin `setup()`
3. Emit events via request context or direct `emitEvent`
4. Add to approved list and get workflows-eng approval

### Trigger ID and naming conventions

Trigger IDs use the following convention:

- Format: `<namespace>.<event>` — use **kebab-case** for the namespace, **camelCase** for the event
- ✅ Good: `"my-namespace.customTrigger"`, `"cases.updated"`, `"custom-feature.alertFired"`
- ⚠️ Allowed: Inherited forms from OpenAPI/connectors/platform-owned contracts
- ❌ Bad: `"my_trigger"` (no namespace), `"custom_trigger"` (event not camelCase)

### Step 1: Define common trigger (id, eventSchema, title, description; optional documentation and snippets)

Create a shared definition (e.g. `common/triggers/my_trigger.ts`) in your plugin. **title** and **description** are required. **documentation** (details + YAML examples) and **snippets** (e.g. a default `on.condition`) are optional but strongly recommended so the YAML editor, hover docs, and agent tools can guide users (aligned with custom steps):

```typescript
import { i18n } from '@kbn/i18n';
import { z } from '@kbn/zod/v4';
import type { CommonTriggerDefinition } from '@kbn/workflows-extensions/common';

/** Trigger id: kebab-case namespace, camelCase event */
export const MY_TRIGGER_ID = 'my-plugin.myTrigger' as const;

export const myTriggerEventSchema = z.object({
  message: z.string().describe('The message text for the event.'),
  source: z.string().optional().describe('The source that emitted the event.'),
  category: z.string().optional().describe('Category for filtering in workflow conditions.'),
});

export type MyTriggerEvent = z.infer<typeof myTriggerEventSchema>;

export const commonMyTriggerDefinition: CommonTriggerDefinition = {
  id: MY_TRIGGER_ID,
  stability: 'tech_preview',
  eventSchema: myTriggerEventSchema,
  title: i18n.translate('myPlugin.myTrigger.title', { defaultMessage: 'My trigger' }),
  description: i18n.translate('myPlugin.myTrigger.description', {
    defaultMessage: 'Emitted when something happens.',
  }),
  documentation: {
    details: 'Filter when this workflow runs using KQL on event properties (e.g. event.category, event.message).',
    examples: [
      `## Match by category\n\`\`\`yaml\ntriggers:\n  - type: ${MY_TRIGGER_ID}\n    on:\n      condition: 'event.category: "alerts"'\n\`\`\``,
    ],
  },
  snippets: { condition: 'event.category: "alerts"' },
};
```

- Set `stability` (required) to `'tech_preview'`, `'beta'`, or `'stable'` based on the trigger's maturity. Use `'stable'` for GA triggers (no badge in the editor).
- Use `.describe()` on schema fields so the UI and docs show helpful text.
- `eventSchema` must be a Zod object schema; payloads are validated at emit time.
- When you provide `documentation.examples`, each example must only reference fields present on `eventSchema` (agents pattern-match YAML examples).
- When you provide `snippets.condition`, it must be valid KQL using only `event.*` fields from `eventSchema` (validated at registration).

### Step 2: Register on server

In your plugin's server `setup()`, register the **same** common definition:

```typescript
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import { commonMyTriggerDefinition } from '../common/triggers/my_trigger';

export const registerTriggers = (workflowsExtensions: WorkflowsExtensionsServerPluginSetup) => {
  workflowsExtensions.registerTriggerDefinition(commonMyTriggerDefinition);
};

// In plugin.ts setup():
registerTriggers(plugins.workflowsExtensions);
```

Reference: `examples/workflows_extensions_example/server/triggers/index.ts`.

### Step 3: Register on public

Spread the common definition and add **icon** only (browser-only UI):

```typescript
import type { PublicTriggerDefinition } from '@kbn/workflows-extensions/public';
import React from 'react';
import { commonMyTriggerDefinition } from '../common/triggers/my_trigger';

export const myTriggerPublicDefinition: PublicTriggerDefinition = {
  ...commonMyTriggerDefinition,
  icon: React.lazy(() =>
    import('@elastic/eui/es/components/icon/assets/star').then(({ icon }) => ({ default: icon }))
  ),
};

// In public plugin setup():
plugins.workflowsExtensions.registerTriggerDefinition(myTriggerPublicDefinition);
```

**Async registration (optional):** To keep your plugin's main bundle small, you can register a **loader** instead of the definition. The workflows app awaits `workflowsExtensions.isReady()` before rendering, so trigger definitions are available when the UI needs them:

```typescript
// In public plugin setup():
plugins.workflowsExtensions.registerTriggerDefinition(() =>
  import('./triggers/custom_trigger').then((m) => m.myTriggerPublicDefinition)
);
```

Reference: `examples/workflows_extensions_example/public/triggers/custom_trigger.ts` and `public/triggers/index.ts`.

### Step 4: Emit events — two ways

**Option A — From a route (request context, recommended)**

When you have an HTTP request, use the request-scoped client so space and request are taken from the current context:

1. Add `workflowsExtensions` to your plugin's `requiredPlugins` in `kibana.jsonc`.
2. Type your route handler context to include `workflows: WorkflowsApiRequestHandlerContext` (from `@kbn/workflows/server`).
3. In the route handler:

```typescript
const workflows = await context.workflows;
await workflows.emitEvent(MY_TRIGGER_ID, { message: request.body.message, source: 'my-api', category: 'alerts' });
```

Reference: `examples/workflows_extensions_example/server/plugin.ts` and `server/routes/emit_event.ts`.

**Option B — Direct (when you have request and space)**

1. Add `workflowsExtensions` to your plugin's `requiredPlugins` in `kibana.jsonc`.
2. When emitting from background code (e.g. a job) where you have a `KibanaRequest`, you can get the workflows client from the start contract of the `workflowsExtension` plugin, to emit an event:

```typescript
const workflowsClient = await plugins.workflowsExtensions.getClient(request);
await workflowsClient.emitEvent(MY_TRIGGER_ID, { message: 'Event from job', source: 'background', category: 'audit' });
```

Payload is validated against the trigger's `eventSchema`; if validation fails, `emitEvent` throws. A trigger event handler must be registered (e.g. by `workflows_management`) for workflows to run.

### Step 5: Trigger approval

All new triggers must be approved. See [Trigger Definition Approval Process](#trigger-definition-approval-process) below.

### Example workflow YAML

Users subscribe to your trigger in a workflow:

```yaml
triggers:
  - type: my-plugin.myTrigger
    on:
      condition: 'event.category: "alerts"'
steps:
  - name: handle_event
    type: console.log
    with:
      message: "Event: {{ context.event.message }}"
```

Event payload is available in workflows as `context.event`.

### Trigger quotas

Add `quota` to a trigger to limit how many runs it can start in a time window. For example, these two triggers share a limit of 20 runs per day for active alerts. Other status changes can still start runs and do not count.

```yaml
triggers:
  - type: alerting.v1.alertStatusChanged
    quota:
      key: alerts
      max: 20
      window: 1d
      condition: 'event.alert.status: "active"'
  - type: alerting.alertStatusChanged
    quota:
      key: alerts
      max: 20
      window: 1d
      condition: 'event.alert.status: "active"'
```

- `max` (required): An integer from 1 to 10,000. At the limit, matching runs get the `skipped` status. Skipped runs, runs that fail input validation, and runs that never start because their task could not be scheduled do not count. Once a run starts, it counts even if a step fails or the run is cancelled.
- `window` (required): All quota windows use UTC. `1d` resets at 00:00 UTC. `1w` resets on Monday at 00:00 UTC. Shorter windows start at 00:00 UTC, must last at least one minute and must divide a day evenly, for example `15m` or `6h`. You cannot use `30s`, `7h`, `24h`, or `3d`. A schedule's `rrule.tzid` does not change quota resets.
- `key` (optional): A static string. The default is the trigger type. Triggers in the same workflow with the same key must have the same `max` and `window`.
- `condition` (optional): A KQL query on `event.*`. After `on.condition` passes, only matching events use the quota. Omit `quota.condition` to count all admitted runs for that trigger. Only registered event triggers support it, the same as `on.condition`. The `manual`, `alert`, `scheduled` and `form` triggers reject it.

Alert, registered event, form, and scheduled runs use the quota on the trigger that started them. Repeated triggers of the same type (and the same `connector-id`, if set) must have the same quota. Test runs and unsaved inline workflows do not use quotas.

Alerting v2 action policies use the `alert` quota, the same as v1 rule actions. They never use the `manual` quota, even though they pass their payload through the `manual` trigger's inputs. Without a quota on an `alert` trigger, these runs are not limited.

A scheduled trigger still records a `skipped` run for each tick after its quota is full. For example, `every: 1m` with `max: 1` and `window: 1d` records about 1,440 skipped runs per day. Use a longer interval if you do not want them.

Manual runs from the UI, API, or plugins and child runs use the saved workflow's `manual` quota, if set. If a child run is skipped, `workflow.execute` fails with the skip reason. `workflow.executeAsync` returns `status: skipped`.

Quotas are best effort and do not use a cluster lock. Each Kibana node remembers the runs that it admitted, so a single node does not exceed the limit as long as Elasticsearch refreshes the index within 10 seconds of each write. A Kibana node does not see the runs that other nodes admitted since the last index refresh, so runs that start on several nodes at the same time can exceed the limit. If the usage search fails, runs still start and Kibana logs a warning, so usage can exceed the limit. Bulk items without a concurrency key share one usage query per batch. An admitted run counts until the engine skips it or its inputs fail validation. If concurrency skips that run after it was saved (for example, when several nodes fill the group at the same time), its inputs are invalid, or its write fails with an error that can hide a saved run (for example a timeout), the node that admitted it can count it for up to 10 more seconds. Other runs that start in that time can be skipped even though usage ends below the limit. In `bulkScheduleWorkflow`, `scheduled` means the engine recorded an execution ID. Check the execution status to see if the engine skipped the run.

To check usage, send `POST /internal/workflows/quotas` with `elastic-api-version: 1` and a body such as `{"ids":["workflow-a","workflow-b"]}` (1 to 100 workflow IDs). This internal API requires read access to workflows and their executions, including the corresponding managed privileges for managed workflows. The response maps each workflow ID to an array of quotas. Each entry contains `key`, `max`, `window`, `used`, and `resetsAt` (the next reset as an ISO timestamp). Shared keys appear once. A workflow without quotas has an empty array.

### Full example

See `examples/workflows_extensions_example` for a complete trigger: common definition, server and public registration, route that emits via request context, and approval entry.

## Trigger Definition Approval Process

All event-driven trigger definitions must be approved by the workflows-eng team before being merged. This is enforced through a Scout API test that validates registered triggers against an approved list.

### How it works

1. When you register a new trigger, the test detects it during CI runs.
2. Each trigger has a **schema hash** (derived from its `eventSchema`). The test compares registered triggers against the approved list.
3. The approved list lives in `test/scout_nightshift_investigations/api/fixtures/approved_trigger_definitions.ts`. That Scout suite is the **full catalog** on stateful classic: CI boots the `nightshift_investigations` config set so every registered trigger is present, including plugins that default to disabled (Nightshift).

### Adding a new trigger

1. **Register your trigger** (common + server + public) as in [Contributing Event-Driven Triggers](#contributing-event-driven-triggers).
2. **Run the suite** (or start the server with the `nightshift_investigations` Scout config set) and GET `internal/workflows_extensions/trigger_definitions` to obtain the `schemaHash` for your trigger id:

   ```bash
   node scripts/scout.js run-tests --arch stateful --domain classic \
     --config x-pack/platform/plugins/shared/workflows_extensions/test/scout_nightshift_investigations/api/playwright.config.ts
   ```

   Or start the stack separately:

   ```bash
   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet nightshift_investigations
   ```

3. **Add an entry** to `test/scout_nightshift_investigations/api/fixtures/approved_trigger_definitions.ts` (alphabetically by id):

   ```typescript
   export const APPROVED_TRIGGER_DEFINITIONS: Array<{ id: string; schemaHash: string }> = [
     { id: 'my-plugin.myTrigger', schemaHash: 'a1b2c3d4e5f6...' },
   ];
   ```

4. **Get approval** from the workflows-eng team (via PR review).

If you change the trigger's `eventSchema`, the schema hash changes; update the approved list and get re-approval.

### Plugin-gated registration

Some triggers are only registered when the owning plugin is loaded (Kibana `enabled` config, e.g. `xpack.nightshift_investigations.enabled`). That is boot-time config, not a runtime LaunchDarkly flag — `feature_flags.overrides` cannot load a disabled plugin.

The workflows Scout suite turns those flags on via `kbnTestServer.serverArgs` in the `nightshift_investigations` config set (`classic.stateful.config.ts`). If you add a trigger gated by a **new** plugin `enabled` flag, add `--xpack.<plugin>.enabled=true` there.

## Event-driven guardrails

To prevent infinite loops and unbounded workflow executions:

- **Event-chain depth**: Depth is inferred from the request inside `emitEvent` (and propagated on outbound `kibana.request` steps via headers). Each time a trigger event schedules workflow runs, depth is incremented for those runs. If the new depth would exceed the configured maximum, those workflows are **not** scheduled and a server warning is logged.

- **Configuration**: Set the maximum chain depth in `kibana.yml` with **`workflowsExecutionEngine.eventDriven.maxChainDepth`**. Default is **`10`**; minimum is **`1`**. See the [workflows execution engine README](../../workflows_execution_engine/README.md#configuration) and [config](../../workflows_execution_engine/server/config.ts).

- **Same request is required for depth tracking**: Emitters must pass the **same request** from the current code path when calling `emitEvent`. The platform attaches event-chain context (depth, source execution id, and visited workflow ids when present) to that request when a workflow runs; if you use a different request (e.g. a new or unrelated one), the platform cannot infer chain context and cannot enforce the depth limit. **Always use the request you use for attribution/space** so the guardrail works correctly.

- **Per-trigger `on.workflowEvents` (YAML)**: For registered (custom) triggers, workflows may set `triggers[].on.workflowEvents` to **`ignore`**, **`avoid-loop`**, or **`allow-all`**. Omitted defaults to **`avoid-loop`**: the workflow runs on workflow-attributed emits unless the event-chain **cycle** guard blocks it; **`ignore`** skips scheduling when the emit is workflow-attributed; **`allow-all`** opts out of the cycle guard (depth cap still applies).

#### Event-chain depth (loop) demo

The example plugin registers a second trigger `example.loopTrigger` (payload: `{ iteration: number }`) and a route that emits it. You can demonstrate the event-chain depth guardrail (`workflowsExecutionEngine.eventDriven.maxChainDepth`, default `10`) by running a workflow that re-emits the same trigger until the guardrail stops scheduling. Use a **`kibana.request`** step so the execution engine attaches event-chain headers on the outbound call; a generic HTTP connector step does not add those headers and may not propagate depth correctly.

Example workflow (create this in the UI or import as YAML):

```yaml
name: Example loop trigger (event-chain depth demo)
description: >-
  Triggered by example.loopTrigger; calls emit_loop to re-emit with the next iteration until maxChainDepth is reached.
enabled: true

triggers:
  - type: example.loopTrigger

steps:
  - name: reemit_loop
    type: kibana.request
    with:
      method: POST
      path: /api/workflows_extensions_example/emit_loop
      body:
        iteration: '{{ event.iteration | default: 0 | plus: 1 }}'
```

1. **Run Kibana with examples:** `pnpm start --run-examples`.
2. **Create the loop workflow** using the YAML above (trigger `example.loopTrigger` and the `kibana.request` step as shown).
3. **Start the loop:**
   ```bash
   curl -X POST -u elastic:changeme -H 'Content-Type: application/json' \
     'http://localhost:5601/api/workflows_extensions_example/emit_loop' -d '{}'
   ```
   (or `-d '{"iteration":0}'`). Each run executes the `kibana.request` step, which POSTs to `emit_loop` with the next iteration and re-emits the trigger. After the event chain reaches your configured `maxChainDepth` (default `10`), the guardrail stops scheduling further runs.
