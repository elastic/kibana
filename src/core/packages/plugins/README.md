# Plugins

The [server](/src/core/packages/plugins/server-internal/src/plugins_service.ts) discovers plugins and tells the browser which UI plugins to load. The [browser](/src/core/packages/plugins/browser-internal/src/plugins_service.ts) runs those plugins in the order supplied by the server. Each runtime builds its own contracts. A plugin with only a server implementation doesn't supply a browser contract.

## Where a plugin gets its dependencies

The first argument to `setup` or `start` is Core's API for that phase. The [server context](/src/core/packages/plugins/server-internal/src/plugin_context.ts) and [browser context](/src/core/packages/plugins/browser-internal/src/plugin_context.ts) show what each plugin receives and where Core binds calls to its identity.

The second argument contains **other plugins'** contracts for the same phase. Declare dependencies in `kibana.jsonc` and use the contracts passed in. Check that an optional dependency is present before calling it.

If you register a callback during setup that needs start services, call `core.getStartServices()` inside the callback when it runs after startup. Don't await it in `setup`: the plugin hasn't started yet.

The [runtime contract resolver](/src/core/packages/plugins/common/README.md) is a temporary workaround for dependency cycles. Adding a plugin to `runtimePluginDependencies` permits a later lookup; it doesn't move that plugin earlier in the [startup order](/src/core/packages/plugins/server-internal/src/plugins_system.ts) or add its contract to the second argument.
