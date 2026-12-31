# @kbn/core-analytics-server

Server plugins use `core.analytics` to report events from server operations through Event-Based Telemetry (EBT). The [service](src/analytics_service.ts) adds build information and looks up the active trace ID from Elastic APM or OpenTelemetry.

The server uses one client across [preboot, setup and start](src/analytics_contracts.ts). Register event types and their schemas in `setup` (or `preboot` for a preboot plugin). By `start`, plugins can still report events but can't register new types. The [browser client](/src/core/packages/analytics/browser/README.md) has its own registry, so registering a type there doesn't register it on the server.

Calling `reportEvent` hands the event to the client. The [Telemetry plugin](/src/platform/plugins/shared/telemetry/server/plugin.ts) registers the shipper and applies the deployment's opt-in setting. Core shuts down the client when the server stops.
