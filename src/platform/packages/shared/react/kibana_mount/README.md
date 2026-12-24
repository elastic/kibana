# `@kbn/react-kibana-mount`

Helpers for mounting React trees inside Kibana with Kibana's rendering context (`coreStart.rendering`).

`mountReactRoot` defaults to `createRoot` because it mounts a tree the caller owns. `toMountPoint` defaults to legacy rendering because it renders callers' trees into core overlays, and that default flips before the React 19 upgrade ([#241990](https://github.com/elastic/kibana/issues/241990)).

## `mountReactRoot`

Mounts a React node into a DOM element using React 18 `createRoot` by default and returns an unmount callback suitable for application `mount` handlers.

```tsx
import React from 'react';
import type { AppMountParameters, CoreStart } from '@kbn/core/public';
import { mountReactRoot } from '@kbn/react-kibana-mount';

export const renderApp = (
  coreStart: CoreStart,
  { element }: AppMountParameters
) => {
  return mountReactRoot(element, <MyApp />, coreStart.rendering);
};
```

### Rollback flag

Pass `{ concurrent: false }` to fall back to legacy `ReactDOM.render` (for example, behind a per-app rollback flag during migration).

```tsx
return mountReactRoot(element, <MyApp />, coreStart.rendering, {
  concurrent: isConcurrentRootEnabled,
});
```

### What changes with `createRoot`

- Rendering is asynchronous, so the tree is not in the DOM yet when the mount call returns. In tests, wrap the mount in `act` or wait with `findBy*`/`waitFor`.
- State updates are batched everywhere, including in promises, timeouts, and RxJS subscriptions.

## `toMountPoint`

Converts a React node into a `MountPoint` function for APIs that still accept `MountPoint` (such as overlays). It defaults to legacy `ReactDOM.render` to preserve existing behavior. Pass `{ concurrent: true }` to opt into React 18 `createRoot`.

```tsx
import { toMountPoint } from '@kbn/react-kibana-mount';

const mountPoint = toMountPoint(<MyFlyout />, coreStart.rendering, {
  concurrent: true,
});
```
