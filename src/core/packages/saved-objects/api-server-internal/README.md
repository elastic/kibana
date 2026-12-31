# @kbn/core-saved-objects-api-server-internal

Follow a read from the [HTTP handler](/src/core/packages/saved-objects/server-internal/src/routes/get.ts) through [SavedObjectsClient](src/saved_objects_client.ts) to the [repository](src/lib/repository.ts). The repository supplies the allowed types, registry, serializer, Elasticsearch client and request extensions. [performGet](src/lib/apis/get.ts) implements the read.

A “not found” response doesn't necessarily mean the document is absent. The type may be hidden from this client, the object may be outside the current namespace, or object-level security may hide it. Check the [scoped client provider](src/lib/scoped_client_provider.ts) and the operation's checks before investigating [raw IDs](/src/core/packages/saved-objects/base-server/README.md).

## Why this package is separate

The API implementation depends on the Saved Objects service contract (`server`), which in turn imports the API contract (`api-server`). Moving the implementation into `api-server` would make the two contract projects depend on each other.

## Where to put operation logic

Keep behavior specific to one operation in its [API file](src/lib/apis). For shared code, the distinction is what the caller needs to supply:

- [Utilities](src/lib/apis/utils) work mostly with call arguments, such as an ID or update payload.
- [Helpers](src/lib/apis/helpers) capture repository context, such as the type registry and mappings, so callers don't have to pass it repeatedly.
- [Internal operations](src/lib/apis/internals) implement multi-step behavior shared by APIs, such as [preflight checks for creates](src/lib/apis/internals/preflight_check_for_create.ts) and [bulk resolution](src/lib/apis/internals/internal_bulk_resolve.ts).

Keep unit tests beside the implementation. Use the [client and repository mocks](mocks.ts) for consumers. Duplicate a small fixture locally when that makes the cases under test clearer.

## Entry points

- `@kbn/core-saved-objects-api-server-internal`: Core implementation.
- `@kbn/core-saved-objects-api-server-internal/mocks`: test doubles.
