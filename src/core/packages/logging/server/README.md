# @kbn/core-logging-server

In a plugin with ID `myPlugin`, `initializerContext.logger.get('search')` logs under `plugins.myPlugin.search`. The [plugin context](/src/core/packages/plugins/server-internal/src/plugin_context.ts) adds the prefix. Use the full name in `logging.loggers` in `kibana.yml`, but just `search` in the configuration stream you pass to [core.logging.configure](src/contracts.ts).

[LoggingService](src/logging_service.ts) keeps one subscription per plugin context. Calling `configure` again replaces the previous subscription. To change settings over time, emit new configurations on the same stream.

## Where a record goes

[LoggingSystem](src/logging_system.ts) looks for the closest configured context, walking up to `root`. A logger with no appenders of its own [inherits its parent's destinations](src/logging_config.ts). A nonempty list replaces those destinations, so include `default` if you still want the default output. [Browser logging](/src/core/packages/logging/browser/README.md) is configured separately.

Keep the logger you obtained at initialization. Before the first configuration and while replacing appenders, Core buffers records. It switches existing [logger adapters](src/logger_adapter.ts) to the new configuration and replays the buffer through those loggers. An early debug message can therefore be filtered out once the configured level is known.

## Entry points

- `@kbn/core-logging-server`: public logging and configuration types.
- `@kbn/core-logging-server/internal`: private Core implementation.
- `@kbn/core-logging-server/mocks`: test doubles for use in tests only.
