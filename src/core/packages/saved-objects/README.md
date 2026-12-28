# Saved Objects

[Saved Objects](/docs/extend/key-concepts/saved-objects.md) let plugins persist Kibana data in Elasticsearch without managing indices themselves. A dashboard, for example, has attributes of its own and references to other saved objects. Its **type** tells Core how to store it, which spaces it can belong to and how to read data written by older versions.

## Follow a saved object

1. During setup, the plugin calls `core.savedObjects.registerType` with a [type definition](/src/core/packages/saved-objects/server/src/saved_objects_type.ts). The [service](/src/core/packages/saved-objects/server-internal/README.md) controls when registration is open. The [registry](/src/core/packages/saved-objects/base-server/README.md) checks declarations and shares them with the other packages.
2. At startup, [migrations](/src/core/packages/saved-objects/migration-server/README.md) use the registered types to bring indices and documents up to date. To change the shape of a type, start with its [model versions](/src/core/packages/saved-objects/server/docs/model_versions.md).
3. In a route, use `(await context.core).savedObjects.client`. The [client and repository](/src/core/packages/saved-objects/api-server-internal/README.md) apply the request's scope and translate operations on `(type, id)` into Elasticsearch requests. Changing an [HTTP route](/src/core/packages/saved-objects/server-internal/src/routes) alone won't affect callers that use the client directly.
4. To move a dashboard and its dependencies between deployments, [import and export](/src/core/packages/saved-objects/import-export-server/README.md) work through that same client. They transfer objects and references, not raw index documents.

The [plugin contracts](server/src/saved_objects_contracts.ts) live outside the service implementation so the packages it assembles can share the contracts without depending on the service itself. The [client and repository contracts](api-server/index.ts) are also separate from their Core implementation.

## Testing a change

Use the [service mock](server-internal/mocks.ts) for lifecycle tests, [registry and serializer mocks](base-server/mocks.ts) for type handling and [client and repository mocks](api-server-internal/mocks.ts) for consumers. The [import](import-export-server/src/import) and [export](import-export-server/src/export) directories each contain their own implementation, test doubles and tests.
