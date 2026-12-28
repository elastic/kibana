# @kbn/core-analytics-browser

Browser plugins use `core.analytics` to report UI interactions and performance measurements through Event-Based Telemetry (EBT).

Register each event type and its payload schema in `setup`. The [start contract](src/analytics_contracts.ts) lets plugins call `reportEvent`, but it's too late to register a type or a context provider. The [service](src/analytics_service.ts) already adds browser and build information and a [session ID](src/get_session_id.ts) that survives page reloads.

For clicks, Core already [listens on `window`](src/track_clicks.ts). Use [EBT attributes](/src/platform/packages/shared/kbn-ebt-click/README.md) to identify the action on the target or an ancestor. If a handler stops propagation before the click reaches `window`, Core won't see it.

## Enabling debug logging

Most event messages are logged at `debug`, which is off by default. Set `logging.browser.root.level: DEBUG` in `kibana.yml` to see them. This enables debug logging for the whole browser, not just analytics.
