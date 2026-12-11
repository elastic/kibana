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

## Third-party hotkeys

A `kind: '3p'` definition describes a shortcut that something else listens for. It is not registered with
the hotkey manager. It is kept in a small registry owned by the service and merged into
`getRegistrations$()` after the native hotkeys. Ids are shared across kinds, so registering an id as one
kind replaces an earlier registration of the other. Overrides never apply to `3p` hotkeys, as Kibana cannot
rebind a shortcut it does not listen for.

## App scopes

`HotkeysService.start({ currentAppId$ })` activates one scope of the hotkey manager, `app:<id>`, while that
app is the current one. A `native` hotkey with `scope: 'app'` and an `appId` is registered in its app's scope,
so the manager keeps it suspended while the user is in another app. `global` and `context` hotkeys are not
scoped: a `context` hotkey is active for as long as it is registered.

When an app hotkey and a global one use the same keys, the app hotkey handles them while the user is in that
app, because the manager gives precedence to the most recently activated scope.

## Conflicts

In development, registering a hotkey that can be triggered by the same keys as another one logs a warning
that names both. Keys conflict when they are the same, or when one starts the other (`G` and `G D`).
Hotkeys compete only if they can be active at the same time: a `global` hotkey, or a `context` hotkey that
does not name an app, meets every app, while an app's hotkeys meet only that app's. Hotkeys bound to
different elements never compete, and neither do disabled ones. `3p` hotkeys are included, as they are
for the whole page.

Both hotkeys stay registered. Only Kibana's hotkeys are compared, and the hotkey manager's own
`conflictBehavior` is set to `allow`, so its console warning and its `error` option do not apply.
