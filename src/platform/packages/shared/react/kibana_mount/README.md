# `@kbn/react-kibana-mount`

Helpers for mounting React trees inside Kibana with Kibana's rendering context (`coreStart.rendering`).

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
  concurrent: useConcurrentRoot,
});
```

## `toMountPoint`

Converts a React node into a `MountPoint` function for APIs that still accept `MountPoint` (such as overlays). It defaults to legacy `ReactDOM.render` to preserve existing behavior. Pass `{ concurrent: true }` to opt into React 18 `createRoot`.

```tsx
import { toMountPoint } from '@kbn/react-kibana-mount';

const mountPoint = toMountPoint(<MyFlyout />, coreStart.rendering, {
  concurrent: true,
});
```
