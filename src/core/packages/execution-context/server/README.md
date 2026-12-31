# @kbn/core-execution-context-server

Execution context connects an Elasticsearch request to the Kibana page or background task that issued it. In a route handler, Core already propagates the [browser context](/src/core/packages/execution-context/browser/README.md). You don't need to forward headers yourself.

[Core HTTP](/src/core/packages/http/server-internal/src/http_server.ts) reads `x-kbn-context` and stores the decoded context and request ID in [AsyncLocalStorage](src/execution_context_service.ts). The [Elasticsearch transport](/src/core/packages/elasticsearch/client-server-internal/src/create_transport.ts) uses the resulting `x-opaque-id` unless the caller supplies an `opaqueId`.

In Elasticsearch slow logs, look for the request ID followed by `;kibana:` and a [compact `type:name:id` entry](src/execution_context_container.ts) for the parent and each child, separated by semicolons. Without a context, Core sends just the request ID. See [Trace an Elasticsearch query in Kibana](https://www.elastic.co/docs/troubleshoot/kibana/trace-elasticsearch-query-to-the-origin-in-kibana).

## Background work

[Task Manager](/x-pack/platform/plugins/shared/task_manager/server/task_running/task_runner.ts) already sets the task name and ID for each run. Inside a task, use `withContext` only to identify more specific work, such as evaluating an individual rule.

For background work outside Task Manager, supply the [context](/src/core/packages/execution-context/common/src/types.ts) yourself:

```ts
import type { KibanaExecutionContext } from '@kbn/core-execution-context-common';

const ctx: KibanaExecutionContext = {
  type: 'task',
  name: 'myPluginSync',
  id: taskId,
};

return core.executionContext.withContext(ctx, runTask);
```

Async work started inside the callback inherits the context. If a parent is already active, the new context replaces its `child` within that scope. Without a request ID, the opaque ID starts with `unknownId`.

## Debugging

If context is missing, check [`execution_context.enabled`](src/execution_context_config.ts) (default `true`). When disabled, `withContext` still runs the callback but Core doesn't generate an opaque ID. To inspect the full context, including fields omitted from the opaque ID, enable debug logging in `kibana.yml`:

```yml
logging:
  loggers:
    - name: execution_context
      level: debug
```

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `executionContextServiceMock` from [`@kbn/core-execution-context-server/mocks`](mocks.ts).
