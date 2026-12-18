# Managed workflows: registration and rollout patterns

> **AI agent skill:** For Cursor/Claude-assisted registration and PR review, see [workflows-managed-workflows SKILL.md](../.claude/skills/workflows-managed-workflows/SKILL.md).

This guide explains how plugin owners declare, install, and run **managed workflows** through `workflows_extensions`. Managed workflows are workflow documents owned by code (not by users): the platform creates and maintains them based on definitions you ship with your plugin.

This guide covers:

- ownership registration (setup)
- client initialization (start)
- when and where to install
- space-scoped vs global installs
- workflow identity (custom id, suffix, the reserved `system-` prefix)
- lifecycle policies (`lifecycle`, `versionStrategy`, `enablement`)
- billing declaration (`billable`)
- selector visibility (`visibility`)
- `yaml` vs `yamlTemplate`
- checking managed workflow status
- executing managed workflows

## Concepts

| Concept | Meaning |
|---|---|
| **Definition** | Code-owned descriptor: `id`, `pluginId`, `version`, `billable`, optional `visibility` and `callableFromUnmanaged`, `yaml` or `yamlTemplate`, `management` policy. Lives in `@kbn/workflows/managed`. |
| **Owner plugin** | Plugin that owns a definition (`pluginId`). Drives reconciliation and orphan cleanup. |
| **Installed document** | Persisted workflow in `.workflows-*` indices, identified by `workflowId` + `spaceId`. |
| **Reserved namespace** | All managed definition ids start with `system-`. The platform rejects this prefix for user-defined workflows. |

Concrete flow:

1. Define a managed workflow in `@kbn/workflows/managed`.
2. From your plugin, register the owner during `setup()`.
3. Initialize a plugin-scoped client during `start()`.
4. Install instances when you have all the inputs (at `start()` or on-demand later).
5. Optionally execute via `managed.execute(...)`, with a request.

## 1) Register the owner (setup)

Register your plugin id during `setup()`. This is what tells the platform that your plugin is a legitimate owner of managed workflows.

```ts
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';

const MY_PLUGIN_ID = 'myPlugin';

export const setupManagedWorkflows = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup
) => {
  workflowsExtensions.registerManagedWorkflowOwner(MY_PLUGIN_ID);
};
```

Why it matters:

- **Orphan cleanup** removes managed documents whose owner plugin is not registered.
- **Auto-update reconciliation** uses registered owners to decide what may be re-applied at startup.

> Do not call `install` from `setup()`. Setup is for registration only.

## 2) Initialize the plugin-scoped client (start)

Initialize once in `start()`. The plugin id is bound to the client, so it is reused for every `install`/`uninstall`.

```ts
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';

const MY_PLUGIN_ID = 'myPlugin';

const managed = await workflowsExtensions.initManagedWorkflowsClient(MY_PLUGIN_ID);
```

Client surface:

- `install(id, options)` — no request required
- `installMany(items)` — no request required; installs the static set a plugin installs in `start()` in one pass (see [Installing the static set with `installMany`](#32-installing-the-static-set-with-installmany))
- `uninstall(id, options)` — no request required
- `disable(id, options)` — no request required; switches the workflow off and changes nothing else (see [Disabling a managed workflow](#disabling-a-managed-workflow))
- `getWorkflowStatus(id, options)` — no request required
- `execute(request, id, options)` — **request required** (used for attribution and space context)

## 3) When to install

| When | Use it for |
|---|---|
| `setup()` | Never. Registration only. |
| `start()` | Baseline/static workflows you always want available. |
| On-demand (any time after `start()`) | Per-entity / per-tenant / per-space instances created in response to user or system actions. |

The same `install` API is used in both cases — there is no separate "deferred" or "post-start" entry point. As long as the plugin-scoped client has been initialized (see step 2), you can call `managed.install(...)` whenever you have the inputs you need (e.g., once a referenced entity exists, once a user enables a feature, once another plugin emits an event).

```ts
// start(): baseline install.
await managed.install(MY_WORKFLOW_ID, { spaceId: 'default' });

// On-demand: install a per-entity instance whenever it is needed.
async function onEntityCreated(entityId: string, spaceId: string) {
  await managed.install(MY_WORKFLOW_ID, {
    workflowIdSuffix: entityId,
    values: { entityId },
    spaceId,
  });
}
```

Installs are idempotent on `(definition version, persisted values, rendered YAML)`, so it is safe to call `install` again for the same id without checking whether the document already exists.

## 3.1) Signaling readiness (`ready()`)

After installing all **static** workflows in `start()`, call `managed.ready()` to signal that the plugin has completed its startup installs:

```ts
// start()
const managed = await workflowsExtensions.initManagedWorkflowsClient(MY_PLUGIN_ID);

const { failed } = await managed.installMany([
  { id: WORKFLOW_A_ID, spaceId: 'default' },
  { id: WORKFLOW_B_ID, workflowIdSuffix: 'us-east', spaceId: 'us-east' },
  { id: WORKFLOW_B_ID, workflowIdSuffix: 'eu-west', spaceId: 'eu-west' },
]);

if (failed.length === 0) {
  await managed.ready();
}
```

### What `ready()` does

1. **Marks the startup window as closed** for this plugin. Any subsequent `install` of a static workflow logs a warning (the operation still succeeds, but it won't be tracked for reconciliation).
2. **Triggers per-plugin reconciliation** — the platform compares the set of `(workflowDocumentId, spaceId)` pairs that were installed during the startup window against all persisted static documents owned by this plugin. Any persisted document whose key was **not** seen during this startup is deleted as an orphan.

### Best-effort `install` / `ready`

`install()` and `ready()` resolve without throwing when Workflows is unavailable for the environment, Kibana is stopping, or Elasticsearch is not ready for managed writes. **A resolved promise does not mean the workflow was persisted** (same idea as the existing “unavailable → ignore” path).

At startup, `install()` and `installMany()` retry transient Elasticsearch errors themselves: no living connections, connection errors, timeouts, 408/410/429/502/503/504 responses and unavailable shards. A startup install is one without a request, made before the plugin calls `ready()`. Each retry waits for Elasticsearch readiness again, which waits out longer outages, after a wait that doubles from 1 s to 8 s with jitter, about 15 s in all, and stops when Kibana stops. Each retry logs a WARN line, and an install that completes after retries logs an INFO line. `ready()` and the startup orphan cleanup retry the same way. Other installs, such as one a route makes with the user's request, run once so the request does not hang. When an install gets no more retries, `install()` rejects with a `WorkflowsElasticsearchUnavailableError` (`statusCode` 503, with the Elasticsearch error as its `cause`), and `installMany()` reports the workflows that still failed in `failed`. Errors that would fail the same way again, such as a workflow owned by another plugin, are not retried and reject unchanged. A plugin's startup `install` → `ready` sequence therefore takes longer while Elasticsearch is unavailable, but it does not need its own retry.

If any `install` for the plugin was skipped or aborted incomplete this boot, `ready()` **skips destructive orphan cleanup** so still-desired docs are not force-deleted. Installs that were skipped, or still failed after the retries, are retried on a later Kibana boot when the owner runs `install` → `ready` again. **Dynamic auto upgrades still run** once `ready()` itself has passed Elasticsearch readiness (they do not depend on the incomplete static `installedDocKeys` set). Logs WARN when orphan cleanup is skipped and again when upgrades proceed despite an incomplete install pass.

When cleanup does run, each orphan is deleted on its own. A failure to remove one document, for example because it still has a non-terminal execution, is logged at error level and does not stop the others. That document is disabled so no new runs start, and a later boot deletes it.

### Granularity of tracking

Reconciliation tracks installs at the **full document identity** level: `${workflowDocumentId}:${spaceId}`. The `workflowDocumentId` includes any suffix (e.g., `system-my-wf-us-east`). This means:

- Different suffix-based instances are tracked independently.
- The same definition in different spaces is tracked independently.
- Removing one suffix variant or one space from the `start()` install set causes only that specific instance to be cleaned up — other instances of the same definition remain untouched.

**Example:**

Previous startup installed:
- `system-monitor-host-a` in space `prod`
- `system-monitor-host-b` in space `prod`
- `system-monitor-host-a` in space `staging`

This startup only installs:
- `system-monitor-host-b` in space `prod`

After `ready()`: the two instances that were not re-installed (`system-monitor-host-a:prod` and `system-monitor-host-a:staging`) are removed.

### Dynamic workflows are excluded from cleanup

Orphan reconciliation only targets documents whose definition has `lifecycle: 'static'`. Dynamic workflows are never auto-cleaned — their create/remove lifecycle is explicitly managed by the owning plugin via `install`/`uninstall`.

Dynamic workflows with `versionStrategy: 'auto'` are still eligible for startup upgrades: when the owning plugin calls `ready()`, persisted dynamic instances for that plugin are re-applied from the current registry definition while preserving their stored template values.

For installed workflows with `settings.run_as`, automatic upgrades may reuse the existing
SA binding without a user request. This is limited to the registered owning plugin's
code-defined upgrade: the persisted owner, definition ID, space, template values, and
`run_as` must remain unchanged, and the binding must still match. The write uses optimistic
concurrency control and never creates or repairs a binding. User-requested edits, initial
binding, rebinding, and unbinding still require `manage_security` in addition to the normal
Workflows privileges. Requestless deletion of a bound workflow remains unsupported.

## 3.2) Installing the static set with `installMany`

Use `installMany` for the static workflows a plugin installs in `start()`, and `install` for everything installed on demand.

Every write to the workflow index runs on Elasticsearch's small `system_write` thread pool, which login sessions, saved objects and Task Manager also write with. `install` writes one workflow per request with `refresh: true`, so a burst of start-up installs fills that pool and delays logins on a fresh deployment. `installMany` instead:

- reads the stored documents of the whole batch with one real-time multi-get, and skips unchanged workflows, so a restart with nothing to change costs that one read. When the workflow index was just created by another Kibana node or plugin and its shard is not ready yet, it reads again for up to about 3 seconds;
- writes missing and changed workflows with `_bulk`, at most 50 documents or 2 MB per request, one request at a time, each with `refresh: true`. The workflows are readable as soon as the call resolves, and the pass never holds more than one `system_write` thread;
- re-reads workflows that another Kibana node wrote at the same time, and skips them when they are already up to date. Workflows Elasticsearch rejects as too busy (429) are read and written again after a wait of 1 s, then 2 s.

It follows the same rules as `install` for what to write, keep or skip, and resolves with the items it could not install instead of throwing for them:

```ts
const { failed } = await managed.installMany(ids.map((id) => ({ id, spaceId: GLOBAL_WORKFLOW_SPACE_ID })));
for (const { id, error } of failed) {
  logger.error(`Failed to install managed workflow "${id}": ${error.message}`);
}
```

An item fails when its definition is dynamic, belongs to another plugin, appears twice in the batch, collides with a user workflow, one in another space or a deleted one, or sets `settings.run_as`. Static workflows install without a user request, and a service-account binding needs one, so a static definition must not set `run_as` (the registry test enforces this). `install` can still upgrade a bound static workflow, because an automatic upgrade only keeps the binding it already has, but `installMany` fails that item. A plugin that skips `ready()` on any failure would then skip it on every start, so a bound workflow belongs with `install`, not in the batch. The call rejects only when the whole pass fails, such as its first read. At startup, when the pass fails or any item fails on a transient Elasticsearch error, the whole batch runs again, as described in [Best-effort `install` / `ready`](#best-effort-install--ready); unchanged workflows cost only its first read. It is best-effort like `install`: it may resolve without writing when Workflows is unavailable, Kibana is stopping, or Elasticsearch is not ready.

### Templated static workflows

`installMany` does not accept templated workflows (`yamlTemplate`) yet. This is a typing limit, not a runtime one: the batch install renders `values` the same way `install` does. TypeScript infers one type for the whole array, so it cannot check each item's `values` against that item's id, and typing the items as a union of every workflow stops compiling past 25 ids.

Until a static templated workflow needs a batch install, install it with `install`, which checks its `values`. The way to support it in `installMany` is a generic helper function that builds one item per call, so each item is typed by its own id.

## 4) Space-scoped vs global installs

Managed workflows can live in a specific space or in the **global** space (`'*'`, exported as `GLOBAL_WORKFLOW_SPACE_ID` from `@kbn/workflows/server`).

### Space-scoped (`spaceId: 'my-space'`)

Use a specific space when the workflow only makes sense inside that space:

- the related entity is space-aware (e.g., a rule, connector, or saved object that belongs to a single space)
- a user actively runs a flow in a specific space
- the workflow has overrides or template values that are space-specific
- the workflow must not be visible or executable from other spaces

```ts
await managed.install(MY_WORKFLOW_ID, { spaceId: 'my-space' });
```

### Global (`spaceId: '*'`)

Use the global space when the same workflow definition should serve every space, with execution-time isolation:

- the workflow definition is **visible and executable from every space** (one persisted document)
- each execution **runs in the context of the invoking space** — the execution document is stamped with the requesting `spaceId`
- execution results are **only visible inside the space that triggered the run**

This is the right choice for:

- system-level workflows that don't need a per-space copy but still must respect per-space data boundaries at runtime
- workflows that are space-agnostic (their behavior does not depend on the invoking space at all)

> **Scheduled triggers are not supported for global workflows yet.** A scheduled run has no invoking space, so the platform never schedules a global workflow's `scheduled` triggers (it logs a warning instead). Use a space-scoped install per space if you need scheduled runs. Tracked in elastic/security-team#17380.

```ts
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';

await managed.install(MY_WORKFLOW_ID, { spaceId: GLOBAL_WORKFLOW_SPACE_ID });
```

### No default

`spaceId` is required for managed operations. Omitted/empty `spaceId` is rejected. Use
`GLOBAL_WORKFLOW_SPACE_ID` (`'*'`) explicitly when you want a global install.

### Scoping raw request paths at runtime

The `spaceId` above is about where the **workflow definition** lives and which space an
*execution* is stamped with. It has no effect on the HTTP requests a workflow makes while it
runs — that is a separate, step-level concern.

A `kibana.request` step, and any `kibana.*` connector step using `with.request` or
`with.form_data`, is not space-scoped by the engine. `kibana_action_step.ts` checks
`cleanParams.request`, then `cleanParams.form_data`, and only its final `else` branch reaches
`buildKibanaRequest`, whose connector lookup is what applies `applySpacePrefix`. All three shapes
send their `path` verbatim:

| Shape | Applies to |
| --- | --- |
| top-level `path` | `type: kibana.request` |
| `with.request` object | any `kibana.*` type, including generated connectors |
| `with.form_data` with a top-level `path` | any `kibana.*` type |

An unprefixed path in any of these always hits the **default space**, no matter which space the
execution belongs to — including a global (`'*'`) workflow executing on behalf of a named space.
Because `/api/x` and `/s/default/api/x` behave identically, this fails silently in the default
space and only reproduces when verified in a named non-default space.

Prefix the path with the executing space, e.g. `/s/{{ workflow.spaceId }}/...`. `workflow.spaceId`
is correct for most workflows, but it is not the only valid expression: a workflow that takes its
target space as an input or a variable (`{{ inputs.space_id }}`, `{{ variables.spaceId }}`) should
prefix with that instead — the requirement is that the segment resolves to the executing space,
not that it is literally `workflow.spaceId`. Cluster-level routes that are not space-scoped (e.g.
`/api/status`) are the deliberate exception.

This bit the Security Alert Analysis workflow (elastic/kibana#287438): its note-writing steps used
a bare `/api/note`, so every note was written to the default space regardless of which space the
alert was in, and the workflow still reported success.

## 5) Workflow identity

Install options:

- `workflowId` — full custom persisted id
- `workflowIdSuffix` — suffix appended to the definition id

Constraints:

- `workflowId` and `workflowIdSuffix` are mutually exclusive
- a custom `workflowId` must equal the definition id, or start with `${definitionId}-`

### `system-` is reserved

All managed definition ids **must** start with `system-`. The platform rejects this prefix for user-defined workflows, so:

- managed ids never collide with user workflows
- because suffixed ids inherit the `system-` prefix, suffix-based instances stay inside the reserved namespace

For a definition `system-entity-monitor`, valid persisted ids look like:

- `system-entity-monitor`
- `system-entity-monitor-host-42`
- `system-entity-monitor-my-space`

### Why id / suffix matters

Calling `install` repeatedly **without** `workflowId` or `workflowIdSuffix` resolves to the same persisted id (the definition id). Each install **overwrites** the previous document instead of creating a new instance.

To create the same managed workflow as multiple distinct instances, callers must use a deterministic id or suffix.

### Recommended patterns

| Use case | Suffix to use |
|---|---|
| One instance per space | the space id (e.g., `'my-space'`) |
| One instance per entity | a stable entity id (e.g., `'host-42'`, `'rule-uuid'`) |
| One instance per tenant | the tenant id |

Because the suffix is part of the persisted id, the resulting `workflowId` is **deterministic** and re-derivable. Callers can invoke a per-entity workflow later without storing an `entity → workflowId` (or `space → workflowId`) mapping.

```ts
// Per-space instance.
await managed.install(MY_WORKFLOW_ID, {
  workflowIdSuffix: 'my-space',
  spaceId: 'my-space',
});

// Per-entity instance.
await managed.install(MY_WORKFLOW_ID, {
  workflowIdSuffix: 'host-42',
  values: { entityId: 'host-42' },
  spaceId: 'my-space',
});

// Later, derive id and execute:
const workflowId = `${MY_WORKFLOW_ID}-host-42`;
await managed.execute(request, MY_WORKFLOW_ID, {
  workflowId,
  spaceId: 'my-space',
});
```

## 6) Lifecycle policies (`management`)

Every managed definition declares a policy (no default policy is injected at runtime):

```ts
management: {
  lifecycle: 'static' | 'dynamic',
  versionStrategy: 'auto' | 'on_adopt',
  enablement: 'enforced' | 'restorable',
}
```

| Field | Value | Behavior |
|---|---|---|
| `lifecycle` | `static` | Baseline workflow that must be installed every startup before `ready()`. Any persisted static instance not re-installed during the startup window is removed by reconciliation. |
| `lifecycle` | `dynamic` | Instance-like workflow created on-demand from runtime context (per entity / tenant / etc.). Not auto-removed by per-plugin reconciliation, but startup upgrades are applied when paired with `versionStrategy: 'auto'`. |
| `versionStrategy` | `auto` | Startup reconciliation may re-apply updates when the installed managed workflow differs from the current definition. |
| `versionStrategy` | `on_adopt` | Startup never auto-upgrades. Updates only happen on explicit `install`. |
| `enablement` | `enforced` | Managed updates always re-apply enabled state from the definition. |
| `enablement` | `restorable` | User-driven enabled/disabled state is preserved across managed updates. |

Choosing rules of thumb:

- platform-owned background workflow with a fixed set of instances → `static` + `auto` + `enforced`
- per-entity / per-tenant instance created or removed at runtime → `dynamic` + `on_adopt` + `restorable`

Key distinction: **static** workflows are declarative — the set installed at startup is the source of truth and anything not declared is cleaned up. **Dynamic** workflows are imperative — only explicit `uninstall` removes them during normal operation.

> **Global orphan cleanup (both lifecycles):** Regardless of lifecycle, managed documents are removed at startup if their owning plugin is no longer registered or their definition has been removed from `@kbn/workflows/managed`. Each document is removed independently. A document that fails to delete, for example because it still has a non-terminal execution, is logged at error level, disabled, and retried on the next startup.

## 7) Authoring a definition

All managed workflow definitions live in `@kbn/workflows/managed`, organized as **one file per plugin** under the `definitions/` directory. Adding a new definition is a three-step change in that package:

1. **Create or update the plugin's definition file** in `managed/definitions/<your_plugin>.ts`. Declare the id as a `const` and the definition, and export both — the id is the value other code uses to call `install` / `uninstall` / `execute`, and tests reference it.
2. **Register the definition** by adding it to the `managedWorkflowDefinitions` array in `managed/definitions/index.ts`. The platform discovers definitions through this registry (e.g., for orphan cleanup and auto-update reconciliation), so a definition that isn't in this list does not exist as far as the platform is concerned.
3. **Re-export the id** from `managed/definitions/index.ts`; the package entry point forwards those exports so consumers import ids from `@kbn/workflows/managed` rather than from internal paths.

```ts
// packages/kbn-workflows/managed/definitions/my_plugin.ts
export const MY_WORKFLOW_ID = 'system-my-workflow';

export const MY_WORKFLOW: ManagedWorkflowDefinition = {
  id: MY_WORKFLOW_ID,
  pluginId: 'myPlugin',
  version: 1,
  billable: false,
  visibility: {
    selectors: ['rule_action'],
  },
  yaml: '...',
  management: { lifecycle: 'static', versionStrategy: 'auto', enablement: 'enforced' },
};
```

```ts
// packages/kbn-workflows/managed/definitions/index.ts
import { MY_WORKFLOW, MY_WORKFLOW_ID } from './my_plugin';

export const managedWorkflowDefinitions = [
  // ...existing definitions
  MY_WORKFLOW,
] as const;

export { MY_WORKFLOW_ID };
```

Consumers then use the id as a const everywhere:

```ts
import { MY_WORKFLOW_ID } from '@kbn/workflows/managed';

await managed.install(MY_WORKFLOW_ID, { spaceId: 'default' });
```

> Never hardcode the literal `'system-...'` string at call sites — always import the id const. This keeps definition ownership and rename safety in one place.

Validation note: `@kbn/workflows/managed` tests validate YAML syntax and the core workflow shape,
but intentionally tolerate extension-registered triggers, connectors, and plugin-registered steps.
Full validation of those runtime extensions requires a plugin-level schema built from the
workflows extension registries.

> **Form triggers are not supported in managed workflows.** The managed install never creates or retires the workflow form that a `form` trigger needs, and a form belongs to one space, so a global install could not have one. If you need a form, create the workflow in a specific space through the workflows API instead.

## 8) Visibility

Managed workflows are hidden from selector UIs by default. Use the optional `visibility` field when a managed workflow should appear in a specific product surface.

```ts
export const MY_WORKFLOW: ManagedWorkflowDefinition = {
  id: MY_WORKFLOW_ID,
  pluginId: 'myPlugin',
  version: 1,
  billable: false,
  visibility: {
    selectors: ['rule_action'],
    solutions: ['security'],
  },
  yaml: '...',
  management: { lifecycle: 'static', versionStrategy: 'auto', enablement: 'enforced' },
};
```

The platform persists visibility as namespaced contexts such as `selector:rule_action` and `solution:security`. Selectors that opt into managed workflows query with a matching context, which returns:

- all unmanaged workflows visible to the user
- only managed workflows whose definition opted into that context

The context naming is intentionally extensible, so future dimensions can use the same mechanism without adding new selector-specific API fields.

Consumers that render the shared `WorkflowSelector` get this behavior by passing structured `visibility` in the selector config:

```tsx
<WorkflowSelector
  config={{
    visibility: { selectors: ['rule_action'] },
  }}
  selectedWorkflowId={workflowId}
  onWorkflowChange={setWorkflowId}
/>
```

Solution-scoped selectors can use the same object shape with a different field:

```ts
<WorkflowSelector
  config={{
    visibility: { solutions: ['security'] },
  }}
  selectedWorkflowId={workflowId}
  onWorkflowChange={setWorkflowId}
/>
```

Selectors can also provide both fields. Managed workflows matching either context are included:

```ts
<WorkflowSelector
  config={{
    visibility: { selectors: ['rule_action'], solutions: ['security'] },
  }}
  selectedWorkflowId={workflowId}
  onWorkflowChange={setWorkflowId}
/>
```

Direct API consumers can pass one or more flattened contexts as a query parameter:

```ts
import {
  getManagedWorkflowSelectorVisibilityContext,
  getManagedWorkflowSolutionVisibilityContext,
} from '@kbn/workflows';

await workflowsApi.getWorkflows({
  managed: 'all',
  visibilityContext: [
    getManagedWorkflowSelectorVisibilityContext('rule_action'),
    getManagedWorkflowSolutionVisibilityContext('security'),
  ],
});
```

Visibility is metadata for discovery surfaces. It does **not** grant permissions, bypass managed workflow privileges, or trigger a reinstall by itself. If you change only `visibility`, bump the definition `version` only when you explicitly want existing installed managed workflow documents to be rewritten for that metadata change.

## 9) `yaml` vs `yamlTemplate`

A managed definition must provide exactly one of `yaml` or `yamlTemplate`.

### `yaml` — fixed definition

Use when the workflow body is fully static and install-time variables are not needed.

```ts
import type { ManagedWorkflowDefinition } from '@kbn/workflows/managed';

export const HEALTH_CHECK_WORKFLOW_ID = 'system-workflows-management-health-check';

export const HEALTH_CHECK_WORKFLOW: ManagedWorkflowDefinition = {
  id: HEALTH_CHECK_WORKFLOW_ID,
  pluginId: 'workflowsManagement',
  version: 1,
  billable: false,
  yaml: `name: Workflows Management Health Check
enabled: true
triggers:
  - type: scheduled
    with:
      every: 1h
steps:
  - name: ping
    type: console
    with:
      message: "workflows-management is alive"`,
  management: {
    lifecycle: 'static',
    versionStrategy: 'auto',
    enablement: 'enforced',
  },
};

// Install once at start():
await managed.install(HEALTH_CHECK_WORKFLOW_ID, {
  spaceId: GLOBAL_WORKFLOW_SPACE_ID,
});
```

### `yamlTemplate(values)` — install-time parameterization

Use when some values are only known at install time (entity id, connector id, rule id, etc.). The template renders at install/update time, install values are persisted alongside the document, and re-installs are idempotent on `(definition version, persisted values, rendered YAML)`.

The platform hashes the YAML each install renders, so any change to that output, including edits to imported YAML files, render helpers and defaults, reaches installed documents on their next reconciliation without a `version` bump. `yamlTemplate` must return the same YAML for the same values every time: a render that varies, for example with a timestamp or a random id, reinstalls the document on every reconciliation.

```ts
import type { ManagedWorkflowDefinition } from '@kbn/workflows/managed';

interface MyTemplateValues {
  entityId: string;
}

export const MY_TEMPLATE_WORKFLOW_ID = 'system-my-template';

export const MY_TEMPLATE_WORKFLOW = {
  id: MY_TEMPLATE_WORKFLOW_ID,
  pluginId: 'myPlugin',
  version: 1,
  billable: false,
  yamlTemplate: ({ entityId }) => `name: Monitor ${entityId}
enabled: true
triggers:
  - type: scheduled
    with:
      every: 5m
steps:
  - name: check
    type: console
    with:
      message: "Checking ${entityId}"`,
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<MyTemplateValues>;

// Install:
await managed.install(MY_TEMPLATE_WORKFLOW_ID, {
  workflowIdSuffix: 'host-42',
  values: { entityId: 'host-42' },
  spaceId: 'my-space',
});
```

**Why `satisfies` for templates?** `as const satisfies ManagedWorkflowDefinition<MyTemplateValues>` validates the object against the type while preserving the literal `id` and `yamlTemplate` signature for downstream type inference. This allows the platform to infer `TValues` at call sites — `values` is type-checked for this workflow id (`entityId` typo/wrong type fails at compile time).

For `yaml`-based definitions (no template values), a direct annotation (`: ManagedWorkflowDefinition`) is sufficient since there is no `values` type to infer.

### `version` — definition versioning

Every managed definition declares a `version: number` (positive integer, starting at 1).

- **`version` participates in reconciliation.** An install is skipped only when both the `definitionHash` (SHA-256 of the YAML content; for a `yamlTemplate`, of the YAML rendered with the document's values) and the stored `managedVersion` match the definition's current values. A version bump alone (without YAML changes) is enough to trigger a managed update — this is how non-YAML config changes (e.g. `billable`) are propagated.
- `version` is not auto-derived from the hash — it is an explicit declaration that the owner controls.

The definition's `version` is persisted as `managedVersion` on the workflow document. It serves three main purposes:

1. **Owner-defined template migration** — The platform does not migrate `yamlTemplate` value shapes. Owners must version and migrate persisted values before calling `ready()` when automatic reconciliation could render them with a new template.
2. **Telemetry & visibility** — The `managedVersion` is a human-readable label logged in telemetry and audit events, and returned in API responses (to the user in the GET workflow endpoint, or plugin-to-plugin via `managedWorkflowClient.getWorkflowStatus`). It helps answer "is this workflow up to date?"
3. **Non-YAML config updates** — While YAML content changes trigger managed workflow updates automatically (based on content hash), other config properties (e.g. `billable`) do not. Bumping the version explicitly forces the workflow and its full config to be updated.

**When to bump `version`:**

- **Bump** when the change involves non-YAML config (e.g. `billable`, `management` policy changes), or when it is a YAML change you want explicit visibility/auditability for. Telemetry reports `managedVersion`, not the hash, so a change without a bump keeps the same `managedVersion` there.
- **Optional** for YAML-only changes on a fixed `yaml` definition because its content hash triggers the upgrade.
- **Optional** for `yamlTemplate` changes, including edits to imported YAML, render helpers and defaults, because each document's hash covers the YAML its values render.

### `billable` — execution metering

Every managed definition must declare `billable: boolean`. Set it to `true` only when executions of this managed workflow should be billed; otherwise set it to `false`.

This value is persisted with the managed workflow and included in metering metadata for directly executed managed workflows. If you are not sure whether your workflow should be billable, ask the Workflows team before adding or changing the definition.

## 10) Checking managed workflow status

Use `getWorkflowStatus` when a plugin needs a read-only pre-flight check before executing or depending on a managed workflow. The API is plugin-scoped: a plugin can only query definitions it owns. Unknown ids and ids owned by another plugin throw before workflow storage is queried.

```ts
const managed = await workflowsExtensions.initManagedWorkflowsClient(MY_PLUGIN_ID);

const status = await managed.getWorkflowStatus(MY_WORKFLOW_ID, {
  workflowIdSuffix: 'host-42',
  spaceId: 'my-space',
});

if (status.status !== 'intact') {
  logger.warn('Managed workflow is not ready', { status });
  return;
}
```

Status values:

| Status | Meaning |
|---|---|
| `intact` | The document exists, is managed by this plugin, is valid, enabled, and matches the registered definition hash and version. |
| `missing` | The document does not exist or is soft-deleted. |
| `disabled` | The document exists and is valid, but `enabled === false`. |
| `invalid` | The document exists but has no valid parsed workflow definition. |
| `drifted` | The document exists, but its stored `definitionHash`, `managedVersion`, or origin definition id differs from the registered definition. |
| `not_managed` | A workflow document exists at the resolved id, but it is not a managed workflow. |

If multiple conditions apply, the API reports the first matching status in this priority order: `missing`, `not_managed`, `invalid`, `disabled`, `drifted`, `intact`.

For a `yamlTemplate` definition, the registered hash (`registryHash`) is the hash of the template rendered with the document's stored values. It is `null` when there is no document, the document holds no values, or the template throws for them. An installed document with a `null` hash is reported as `drifted` unless an earlier status in the order above applies.

The status API accepts the same identity options as install/uninstall, except template `values` are not needed:

- omit `workflowId` and `workflowIdSuffix` to check the fixed definition id
- pass `workflowId` to check a known full persisted id
- pass `workflowIdSuffix` to check a deterministic suffixed instance

`getWorkflowStatus` does not mutate workflow state. To repair `missing` or `drifted` workflows, call `install` through the same plugin-scoped client.

### Reading persisted owner state

Owners that need persisted template values can read them through the same plugin-scoped client. Ownership is bound by `initManagedWorkflowsClient`, so callers cannot read another plugin's managed workflows.

```ts
const state = await managed.getInstalledWorkflowState(status.workflowId, 'my-space');

if (state?.templateValues) {
  await migrateTemplateValues(state.templateValues);
}
```

Use `listInstalledWorkflowStates()` when the owner must inspect all of its installed instances across spaces, such as migrating versioned template values before calling `ready()`. These methods expose persisted managed-workflow state to the owner plugin only; they are not public HTTP workflow APIs.

### Disabling a managed workflow

`disable` switches one of the plugin's own managed workflows off without a request:

```ts
const disabled = await managed.disable(MY_WORKFLOW_ID, { spaceId: 'my-space' });
```

It takes the same identity options as `getWorkflowStatus` and changes nothing but `enabled`, so it also works on workflows bound to a service account (`settings.run_as`). Turning a bound workflow back on still requires a user with `manage_security`.

> **Caveat:** a disable lasts only until the next managed update when the definition uses `enablement: 'enforced'`. That update re-applies `enabled` from the definition's YAML without a request, so it switches a disabled workflow back on, including a bound one. Use `enablement: 'restorable'` for a workflow that must stay off across updates.

It resolves to `true` when this call switched the workflow off, and to `false` when the workflow is missing, deleted, not managed, already off, or Workflows is unavailable. The read that guards the write makes this decision, so a workflow switched off or deleted during the call also resolves to `false` and is not written. It throws for an unknown id or a workflow managed by another plugin or definition (`403`).

## 11) Executing managed workflows

Execution always runs in the context of a `KibanaRequest`:

- the **request** is required for user attribution and authorization.
- the **execution document's `spaceId`** is taken from `options.spaceId` — pass the requesting space explicitly so the execution and its results are scoped to that space (this is what makes per-space visibility work for global workflows).
- `options.spaceId` is required. Omitting it rejects the managed operation.

```ts
const executionId = await managed.execute(request, MY_WORKFLOW_ID, {
  spaceId: 'my-space',
  inputs: { foo: 'bar' },
  triggeredBy: 'manual',
});
```

For a per-entity instance installed with a deterministic suffix, pass the resolved `workflowId`:

```ts
const workflowId = `${MY_WORKFLOW_ID}-host-42`;

await managed.execute(request, MY_WORKFLOW_ID, {
  workflowId,
  spaceId: 'my-space',
  inputs: { reason: 'periodic-check' },
});
```

### Pausing new executions

An owner can pass `canStartExecution` to `registerManagedWorkflowOwner`. Register each owner ID once. Registering the same ID twice throws. The async check receives the registered `definitionId` and the execution `spaceId`. Keep this check inexpensive because the engine calls it for each new execution of the owner's managed workflows.

When the check returns `false`, the engine skips the scheduled tick and keeps the schedule. `executeWorkflow` and step test runs return a 409 conflict. Bulk scheduling returns an error for that item. The event dispatcher counts an event-triggered refusal as a scheduling failure and logs a warning. Runs admitted before the pause can continue.

If the check throws or rejects, the scheduled tick fails and execution requests receive the error.

### Global workflows at execution time

Global workflows (`spaceId: '*'`) are visible from any space, but each execution must still be stamped with a real space so results stay scoped:

- the workflow lookup uses `includeGlobal: true`, so the global document is found from any space.
- the execution document is stamped with the `spaceId` you pass in `options` — pass the requesting user's space, not `'*'`.
- consequence: results of a global workflow run are visible only inside the space that triggered the run.

### Calling a managed workflow from a user's workflow

A `workflow.execute` or `workflow.executeAsync` step in an unmanaged workflow cannot see managed or global workflows, so it fails with `Workflow not found`. A definition can opt in with `callableFromUnmanaged: true`:

```ts
export const MY_ENTRY_WORKFLOW: ManagedWorkflowDefinition = {
  id: MY_ENTRY_WORKFLOW_ID,
  pluginId: 'myPlugin',
  version: 1,
  billable: false,
  callableFromUnmanaged: true,
  yaml: '...',
  management: { lifecycle: 'static', versionStrategy: 'auto', enablement: 'enforced' },
};
```

- The engine reads the flag from the registry at execution time, by the installed document's `originManagedWorkflowId`, so a change to it takes effect without a reinstall.
- Only the entry point needs it. Its run is managed, so the managed workflows it calls resolve as they always do. Keep the set small: each one is callable by every user's workflow.
- The run executes as the caller. An unmanaged parent cannot delegate a service account, so a step with `run-as-mode: inherit` fails. Branch on `execution.effectiveIdentity` to forward with `inherit` only when the run has an identity to pass on.
- The Workflows editor suggests and validates it in unmanaged workflows, for users who can read managed workflows. The install stores the `selector:workflow_execute` visibility context on the document, and the editor lists workflows by it. `workflow_execute` is a computed selector (`COMPUTED_MANAGED_WORKFLOW_SELECTORS`): it always comes from the flag, and a definition cannot declare it in `visibility`. Like any visibility change, it reaches installed documents only when they are reinstalled, so bump the definition `version` when you add the flag to a definition that is already installed.
- The editor's dependency analysis (the workflows a workflow runs, and the ones that run it) reads the flag from the registry the same way the engine does, so it grades calls from unmanaged workflows instead of reporting that only managed workflows can run it.

## 12) Global workflows: user-facing behavior

Global managed workflows (`spaceId: '*'`) are stored **once** but have important cross-space implications that affect both end-users and plugin authors:

### Execution visibility is space-scoped

Although a global workflow is visible from every space, each execution is stamped with the space that triggered it. From the UI a user sees **only their own space's executions** — runs triggered from other spaces are invisible to them. This is by design: one workflow definition, per-space execution isolation.

### Edits and disabling are global

Because there is a **single persisted document** for a global workflow, any edit (YAML, name, tags, description) or enable/disable toggle **affects all spaces immediately**. There is no per-space override mechanism today. Plugin authors should be aware of this when choosing global vs space-scoped installs:

| Action | Scope |
|---|---|
| Edit YAML / name / tags | All spaces (single document) |
| Enable / disable | All spaces (single document) |
| Execute | Space that triggered the run |
| View execution results | Only the triggering space |

> **Future consideration:** Per-space overrides (e.g., enabling a global workflow only in certain spaces) are not yet supported. If your workflow needs per-space enablement control, use space-scoped installs with one document per space instead.

## 13) Rollout checklist

1. Add the definition in `@kbn/workflows/managed` with the correct `pluginId`, a `system-` id, `version: 1`, and an explicit `billable` value; export the id as a const.
2. Add the definition to `managedWorkflowDefinitions` in `managed/definitions/index.ts`, and re-export the id from that definitions barrel.
3. Register the owner plugin id in `setup()`.
4. Initialize the plugin-scoped client in `start()`.
5. Install baseline (static) workflows at `start()`. Use on-demand installs (the same `install` API) for dynamic instances.
6. Call `managed.ready()` after all static installs in `start()` — this triggers per-plugin reconciliation.
7. Pick an explicit `spaceId` strategy: space-scoped or global.
8. For multiple instances, always pass `workflowIdSuffix` (or `workflowId`) — never rely on the definition id alone.
9. Pick lifecycle policy intentionally (`static`/`dynamic`, `auto`/`on_adopt`, `enforced`/`restorable`).
10. Use `yamlTemplate` only when install-time values are required.
11. Ask the Workflows team if you are unsure whether the workflow should be billable.
12. Add `visibility` only when the workflow should appear in a specific selector or product surface.
13. Bump `version` on the definition when changing non-YAML config or when you want explicit visibility for a YAML change. For minor YAML-only fixes, bumping is optional (the content hash triggers the upgrade).
14. Use `managed.getWorkflowStatus(...)` for read-only pre-flight checks before execution.
15. Execute via `managed.execute(request, ...)`; for dynamic instances, pass the deterministic `workflowId`.
16. Prefix every raw request path (`kibana.request`, `with.request`, `with.form_data`) with the executing space — see [Scoping raw request paths at runtime](#scoping-raw-request-paths-at-runtime). A cluster-level route is the deliberate exception.
