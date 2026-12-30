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

When several panels share a page, pass each panel's `child` context with its own requests using `HttpFetchOptions.context`. Reserve `useExecutionContext` for a single active component: the hook writes to shared state, so one panel can overwrite another's context or clear the page context on unmount.

```ts
await core.http.fetch('/api/my_plugin/do_something', {
  context: {
    child: { type: 'visualization', name: embeddableType, id: embeddableId },
  },
});
```

[HTTP](/src/core/packages/http/browser-internal/src/fetch.ts) calls `withGlobalContext` to merge those fields over the current context without changing it. The merge is shallow: a supplied `child` replaces the existing one.

Keep values short and omit sensitive data, especially in `description` and `meta`. Core [URI-encodes the JSON](src/execution_context_container.ts) for the `x-kbn-context` header and truncates it at 1,024 encoded characters. If the [server](/src/core/packages/execution-context/server/README.md) can't decode or parse the result, it loses the entire browser context.

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `executionContextServiceMock` from [`@kbn/core-execution-context-browser/mocks`](mocks.ts).
