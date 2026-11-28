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

## Overrides

`HotkeysService.start({ overrides })` takes a `HotkeyOverridesSource`, an observable map of hotkey id to
`HotkeyOverride` (`keys` to remap, `disabled` to turn off). Nothing provides one yet, so by default no
hotkey is overridden.

- The service keeps the latest map and applies it when a hotkey registers, so an override can arrive
  before the plugin that registers its hotkey has loaded.
- Only `editable` hotkeys are overridden. A hotkey can be turned off but never on: whether it is enabled
  at all stays up to the code that registered it.
- If the registering code declares new keys while an override is active, the override stays and the new
  keys become the declared `defaultKeys`.
