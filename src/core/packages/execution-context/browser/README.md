# @kbn/core-execution-context-browser

Execution context identifies the app, page and saved object behind a request. It lets you trace a slow Elasticsearch query back to a dashboard and even the panel that issued it.

## Set the page context

Use [`useExecutionContext`](/src/platform/plugins/shared/kibana_react/public/use_execution_context/use_execution_context.ts) to set the page's [KibanaExecutionContext](/src/core/packages/execution-context/common/src/types.ts). Give `page` a stable name such as `sessionView` and put the Discover session ID in `id`.

```ts
import type { KibanaExecutionContext } from '@kbn/core-execution-context-common';
import { useExecutionContext } from '@kbn/kibana-react-plugin/public';

const ctx: KibanaExecutionContext = {
  type: 'application',
  name: 'discover',
  page: 'sessionView',
  id: discoverSessionId,
};

useExecutionContext(core.executionContext, ctx);
```

The hook clears the context on unmount. [Core](src/execution_context_service.ts) also resets it to the app defaults when the app changes. [Spaces](/x-pack/platform/plugins/shared/spaces/public/plugin.tsx) keeps `space` in sync with the active space.

## Identify a nested component

Keep the parent context and put the component's `type`, `name` and `id` in `child`, as [ML embeddables](/x-pack/platform/plugins/shared/ml/public/embeddables/common/use_embeddable_execution_context.ts) do. If only one request needs that context, pass it in `HttpFetchOptions.context`:

```ts
await core.http.fetch('/api/my_plugin/do_something', {
  context: {
    child: { type: 'visualization', name: embeddableType, id: embeddableId },
  },
});
```

[HTTP](../../http/browser-internal/src/fetch.ts) calls `withGlobalContext` to merge those fields over the current context without changing it. The merge is shallow: a supplied `child` replaces the existing one.

Keep values short and omit sensitive data, especially in `description` and `meta`. Core [URI-encodes the JSON](src/execution_context_container.ts) for the `x-kbn-context` header and truncates it at 1,024 encoded characters. If the [server](../server/README.md) can't decode or parse the result, it loses the entire browser context.

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `executionContextServiceMock` from [`@kbn/core-execution-context-browser/mocks`](mocks.ts).
