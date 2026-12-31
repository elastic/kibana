# @kbn/core-saved-objects-import-export-server

An export moves saved objects between Kibana deployments. The [HTTP routes](/src/core/packages/saved-objects/server-internal/src/routes) handle NDJSON and supply a scoped client. The importer and exporter work on streams of objects through that client. Types opt in with `management.importableAndExportable` in the [registry](/src/core/packages/saved-objects/base-server/src/registry/saved_objects_type_registry.ts).

## Moving a dashboard

The [exporter](src/export/saved_objects_exporter.ts) fetches selected objects by ID or searches by type. Set `includeReferencesDeep` to [follow references](src/export/collect_exported_objects.ts) to objects the dashboard needs. Check the final export details for missing references and exclusions. The export omits namespaces by default and always removes `acl`. Preserve `coreMigrationVersion` and `typeMigrationVersion` so a newer Kibana can migrate the objects.

The [importer](src/import/import_saved_objects.ts) checks references against both the file and the destination, resolves ID and origin conflicts, then creates objects in bulk. `createNewCopies` regenerates IDs and resets origins. The [import route](/src/core/packages/saved-objects/server-internal/src/routes/import.ts) rejects combining it with `overwrite` or `compatibilityMode`.

**Imports can partially succeed.** Inspect `successResults` and `errors`. [Error resolution](src/import/resolve_import_errors.ts) reads the file again and applies retry decisions, including replacement references, to the selected objects.

For size errors, distinguish the object count (`savedObjects.maxImportExportSize`) from the upload byte limit (`savedObjects.maxImportPayloadBytes`).

## Entry points

- `@kbn/core-saved-objects-import-export-server/internal`: Core implementation.
- `@kbn/core-saved-objects-import-export-server/mocks`: test doubles.
