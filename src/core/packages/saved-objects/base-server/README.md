# @kbn/core-saved-objects-base-server

The [repository](/src/core/packages/saved-objects/api-server-internal/README.md) and [migrator](/src/core/packages/saved-objects/migration-server/README.md) must agree on what a stored document means. They share a [type registry](src/registry/saved_objects_type_registry.ts) and [serializer](src/serialization/serializer.ts).

For example, the same object ID in two spaces can mean two different documents. For a single-namespace type in a non-default space, the serializer prefixes the raw Elasticsearch ID with the namespace: `namespace:type:id`. Multi-namespace types use `type:id` and store membership in `namespaces`. A raw ID alone doesn't establish that an object belongs to the requested space.

## Which check failed?

- **Registration:** the registry rejects duplicate names, names reserved for [removed types](/src/core/packages/saved-objects/server-internal/removed_types.json) and incompatible options. For example, a type with `management.onExport` must opt into `management.importableAndExportable`.
- **Document validation:** the [validator](src/validation/validator.ts) chooses the latest schema at or before the applicable version. [Mappings](src/mappings) describe how Elasticsearch indexes fields; they don't replace validation.

The [registry and serializer mocks](mocks.ts) let Core tests isolate these decisions from Elasticsearch.

## Entry points

- `@kbn/core-saved-objects-base-server/internal`: Core implementation.
- `@kbn/core-saved-objects-base-server/mocks`: test doubles.
