# Isomer

Hosts Kibana's shared Isomer runtime with its primitive packs. The server-only plugin is always enabled and registers no routes, saved objects, or UI.

Its start contract carries `getRuntime()`, which resolves a `createKibanaIsomerRuntime` with `@kbn/isomer-components`' `componentsPack` and `@elastic/isomer-primitives-charts`' `chartsPack`. No chart engine is registered, so a chart renders as text, except on Slack, which draws one it can show faithfully as a native `data_visualization` block. The runtime keeps the SDK's input budget rather than the larger one the charts pack declares for dashboards, so every consumer validates against the same limits. Primitive schemas stay in memory for the life of the process once built, so the runtime and its packs load on the first call rather than at startup, and every later call shares that runtime. Call `getRuntime()` when a request needs it, not during `setup` or `start`.
