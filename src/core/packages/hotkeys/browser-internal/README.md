# @kbn/core-hotkeys-browser-internal

Implementation of core's browser-side hotkeys service. It is a thin layer over the singleton
`HotkeyManager` from [`@tanstack/hotkeys`](https://tanstack.com/hotkeys), which stays the single source
of truth for what is registered:

- Every registration carries Kibana metadata (`meta.kibana`) so `getRegistrations$()` is a pure
  projection of the manager's `registrations` store.
- The service keeps only a small id → handle index, used for last-registration-wins semantics and
  for ignoring stale handles.
- The service never calls `HotkeyManager.destroy()`: the manager is a process-wide singleton, so `stop()`
  only unregisters what this service registered.
