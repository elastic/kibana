# @kbn/core-saved-objects-server-internal

[SavedObjectsService](src/saved_objects_service.ts) turns the types and extension factories registered during plugin setup into the clients and factories on the [start contract](/src/core/packages/saved-objects/server/src/saved_objects_contracts.ts). Register types during setup: the migrator needs the complete registry before it builds mappings. The service rejects registrations after startup.

## Why this package is separate

The service uses the repository implementation in `api-server-internal`. That project already depends on the public service contract in `server`. Moving this service into `server` would create a TypeScript project cycle between the service and the repository.

## What holds up startup?

Core checks registered [work-in-progress types](wip_types.json) against `migrations.allowWipTypes`, prepares document transforms, waits for compatible Elasticsearch nodes and awaits [index migrations](/src/core/packages/saved-objects/migration-server/README.md). For v2, nodes with the background tasks role but no UI role wait for another instance to migrate. [Service status](src/status.ts) reflects both migration progress and Elasticsearch health.

`migrations.skip` or uninitialized plugins skip the startup migration, **not** document migration on reads and writes.

## Which client handles a request?

The [route context](src/saved_objects_route_handler_context.ts) lazily creates and caches `savedObjects.client` for the request. `getClient(options)` builds a separate client, for example to include a hidden type. The [provider](/src/core/packages/saved-objects/api-server-internal/src/lib/scoped_client_provider.ts) binds extensions to the request and passes them to the client factory.

`getUnsafeInternalClient()` is for system work. It uses Kibana's Elasticsearch identity and omits both the security and object-level security extensions. Don't use it to serve a user request. For lifecycle tests, use the [service mock](mocks.ts).

## Entry points

- `@kbn/core-saved-objects-server-internal`: Core implementation.
- `@kbn/core-saved-objects-server-internal/mocks`: test doubles.
