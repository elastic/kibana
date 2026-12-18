# @kbn/core-hotkeys-browser

Public types for core's browser-side hotkeys service, exposed as `core.hotkeys` on `CoreStart`.

See the [Hotkeys service guide](../README.mdx) for how to use it.

The package describes the contract only. Key types (`RegisterableHotkey`, `Hotkey`) come from
[`@tanstack/hotkeys`](https://tanstack.com/hotkeys), which implements the key matching.

- **Registering**: `HotkeysStart.register` / `registerMany` take a `HotkeyDefinition` and return a
  `HotkeyHandle` used to update or unregister it.
- **App-level shortcuts**: `HotkeysStart.forApp(appId)` registers hotkeys with `scope: 'app'` and the app's id.
  They only fire while the user is in that app. Call `dispose()` on the result when the app unmounts.
- **Third-party shortcuts**: a definition with `kind: '3p'` only describes a shortcut that something else
  listens for (a code editor, for example), so it has no handler and cannot be remapped through Kibana.
- **Discovering**: `HotkeysStart.getRegistrations$()` emits a read-only `HotkeyRegistration` projection of
  everything currently registered, including the chord that is bound (`keys`) and the chord that
  was declared (`defaultKeys`). A user override can remap a hotkey or turn it off; the registration
  reports it as `userDisabled`.

## Accessibility

Character-key shortcuts (a bare letter, digit or symbol) must follow WCAG 2.1.4: the user can turn
them off, remap them, or they are active only while their component has focus. Pass a `target` to scope
a shortcut to its component. Otherwise the service keeps it editable and reports `characterKey: true`,
so a discovery UI can offer both controls.
