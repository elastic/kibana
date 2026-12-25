# Fields Metadata Plugin

The `@kbn/fields-metadata-plugin` is designed to provide a centralized and asynchronous way to consume field metadata across Kibana. This plugin addresses the need for on-demand retrieval of field metadata from static ECS/Metadata definitions and integration manifests, with the flexibility to extend to additional resolution sources in the future.

## Components and Mechanisms

### Semantic catalog (prototype)

The catalog is additive: existing `find` and `getByName` resolution and precedence are unchanged.
`findSemanticDefinitions` returns separate definitions, provenance and signal/entity usage for
each exact field name; matching names do not establish equivalence. The bundled OTel registry is
Weaver `resolved/2.0`, generated with Weaver 0.28.0 from semantic-conventions commit
`7292ae8851c0e19eb5ce8308b89221f054a485b8` (an unreleased snapshot). The existing OTel field
dictionary is generated independently and may be from a different revision. The ECS adapter
preserves the original ECS field, including its type, allowed values and OTel relations, under
`definition.annotations.elastic.ecs`. It is an in-memory adapter, not an upstream Weaver-validated
ECS registry. The catalog does not apply schema transformations, query rewriting, or entity
reconciliation. It currently indexes registry attributes and signal/entity references, not
refinements or separately packaged registry dependencies.

Administrators can add independently resolved JSON or YAML registries in `kibana.yml`:

```yaml
xpack.fields_metadata.semanticRegistries:
  - id: checkout
    path: /absolute/path/to/checkout_registry.json
```

An example is in `examples/checkout_registry.json`. Restart Kibana after changing configuration or
registry files. Registry IDs must be unique and cannot be `ecs` or `otel`. Malformed files and
missing referenced attributes fail startup. All configured registries are **global and readable by
all Kibana users** via the internal catalog API; do not configure private, space-specific or
sensitive data. The API accepts at most 100 field names, each at most 1024 characters:

```http
POST /internal/fields_metadata/semantic_catalog
Content-Type: application/json
elastic-api-version: 1
kbn-xsrf: true

{"fieldNames":["service.name"]}
```

The Streams schema field summary and ES|QL completion documentation display catalog results for
existing fields. Catalog entries do not create mappings or suggest fields that do not exist.
To regenerate the OTel snapshot, run Weaver 0.28.0 `registry package --v2` against the pinned
semantic-conventions model, then run
`node x-pack/platform/plugins/shared/fields_metadata/scripts/generate_otel_registry.js <resolved.yaml>`.
The existing OTel sync job also regenerates the catalog artifact when its legacy snapshot changes.

### FieldsMetadataService (Server-side)

The `FieldsMetadataService` is instantiated during the plugin setup/start lifecycle on the server side. It exposes a client that can be used to consume field metadata and provides tools for registering external dependencies.

#### Start Contract

The start contract exposes a `FieldsMetadataClient` instance, which offers the following methods:
- `getByName(name: string, params? {integration: string, dataset?: string})`: Retrieves a single `FieldMetadata` instance by name.
- `find(params?: {fieldNames?: string[], integration?: string, dataset?: string})`: Retrieves a record of matching `FieldMetadata` instances based on the query parameters.
- `getFieldChildren(fieldName: string, params?)`: Returns immediate child fields of a parent name (one extra dot segment only), as a `FieldsMetadataDictionary`.
- `matchesAnyTypeForEventCategory(categories: string[], expectedTypes: string[])`: Returns whether any expected event type is allowed for any of the given ECS `event.category` values, using ECS `allowed_values` / `expected_event_types` metadata.

```ts
const timestampField = await client.getByName('@timestamp')
/*
{
  dashed_name: 'timestamp',
  type: 'date',
  ...
}
*/
```

**`find` parameters**
| Name | Type | Example | Optional |
|---|---|---|---|
| fieldNames | <EcsFieldName \| string>[] | ['@timestamp', 'onepassword.client.platform_version'] | ✅ |
| integration | string | 1password | ✅ |
| dataset | string | 1password.item_usages | ✅ |
| source | Array<'ecs' | 'metadata' | 'otel' | 'integration'> | ecs | ✅ |

```ts
const fields = await client.find({
  fieldNames: ['@timestamp', 'onepassword.client.platform_version'], 
  integration: '1password',
  dataset: '*'
})
/*
{
  '@timestamp': {
    dashed_name: 'timestamp',
    type: 'date',
    ...
  },
  'onepassword.client.platform_version': {
    name: 'platform_version',
    type: 'keyword',
    ...
  },
}
*/
```

> The service will try to extract the integration and dataset name as they are conventionally named in their static definition, providing a much simpler usage of this API for integration fields.

> N.B. Passing the `dataset` name parameter to `.find` helps narrowing the scope of the integration assets that need to be fetched, increasing the performance of the request. 
In case the exact dataset for a field is unknown, is it still possible to pass a `*` value as `dataset` parameter to access all the integration datasets' fields. 
Still, is recommended always passing the `dataset` as well if known or unless the required fields come from different datasets of the same integration.

> N.B. In case the `fieldNames` parameter is not passed to `.find`, the result will give the whole list of ECS fields by default. This should be avoided as much as possible, although it helps covering cases where we might need the whole ECS fields list.

##### `getFieldChildren`

Returns a `FieldsMetadataDictionary` of **immediate** children of `fieldName`: keys are exactly one dot segment below the parent (for example, under `host` you get `host.name`, but not `host.name.grandchild`). Implementation uses the same merged field map as `find` without `fieldNames`, then filters keys; the optional `source` filter matches `find` / `getByName` (omit or pass `[]` to include all sources).

**Parameters**
| Name | Type | Example | Optional |
|---|---|---|---|
| fieldName | FieldName | host | |
| integration | string | 1password | ✅ |
| dataset | string | 1password.item_usages | ✅ |
| source | Array<'ecs' \| 'metadata' \| 'otel' \| 'integration'> | ['ecs'] | ✅ |

```ts
const children = await client.getFieldChildren('host', { source: ['ecs'] });
const fields = children.getFields(); // e.g. { 'host.name': FieldMetadata, ... }
```

##### `matchesAnyTypeForEventCategory`

Loads ECS `event.category` via `getByName('event.category', { source: ['ecs'] })` and returns `true` if **any** value in `expectedTypes` is listed in `expected_event_types` for **any** `allowed_values` entry whose `name` matches **any** value in `categories`. If `event.category` is missing or has no `allowed_values`, returns `false`.

**Parameters**
| Name | Type | Example | Optional |
|---|---|---|---|
| categories | string[] | ['process', 'network'] | |
| expectedTypes | string[] | ['start', 'connection'] | |

```ts
const allowed = await client.matchesAnyTypeForEventCategory(['process'], ['start']);
```

#### Source Repositories

The `FieldsMetadataClient` relies on source repositories to fetch field metadata. Currently, there are two repository sources:
- `EcsFieldsRepository`: Fetches static ECS field metadata.
- `IntegrationFieldsRepository`: Fetches fields from an integration package from the Elastic Package Registry (EPR). This requires the `fleet` plugin to be enabled to access the registered fields extractor.

To improve performance, a caching layer is applied to the results retrieved from external sources, minimizing latency and enhancing efficiency.

### Fields Metadata API

A REST API endpoint is exposed to facilitate the retrieval of field metadata:

- `GET /internal/fields_metadata/find`: Supports query parameters to filter and find field metadata, optimizing the payload served to the client.

**Parameters**
| Name | Type | Example | Optional |
|---|---|---|---|
| fieldNames | <EcsFieldName \| string>[] | ['@timestamp', 'onepassword.client.platform_version'] | ✅ |
| attributes | FieldAttribute[] | ['type', 'description', 'name'] | ✅ |
| integration | string | 1password | ✅ |
| dataset | string | 1password.item_usages | ✅ |
| source | Array<'ecs' | 'metadata' | 'otel' | 'integration'> | ecs | ✅ |

### FieldsMetadataService (Client-side)

The client-side counterpart of the `FieldsMetadataService` ensures safe consumption of the exposed API and performs necessary validation steps. The client is returned by the public start contract of the plugin, allowing other parts of Kibana to use fields metadata directly.

With this client request/response validation, error handling and client-side caching are all handled out of the box.

Typical use cases for this client are integrating fields metadata on existing state management solutions or early metadata retrieval on initialization.

```ts
export class FieldsMetadataPlugin implements Plugin {
  ...

  public start(core: CoreStart, plugins) {
    const myFieldsMetadata = plugins.fieldsMetadata.client.find(/* ... */);
    ...
  }
}
```

### useFieldsMetadata (React Hook)

For simpler use cases, the `useFieldsMetadata` React custom hook is provided. This hook is pre-configured with the required dependencies and allows quick access to field metadata client-side. It is essential to retrieve this hook from the start contract of the plugin to ensure proper dependency injection.

**Parameters**
| Name | Type | Example | Optional |
|---|---|---|---|
| fieldNames | <EcsFieldName \| string>[] | ['@timestamp', 'onepassword.client.platform_version'] | ✅ |
| attributes | FieldAttribute[] | ['type', 'description', 'name'] | ✅ |
| integration | string | 1password | ✅ |
| dataset | string | 1password.item_usages | ✅ |
| source | Array<'ecs' | 'metadata' | 'otel' | 'integration'> | ecs | ✅ |

It also accepts a second argument, an array of dependencies to determine when the hook should update the retrieved data.

```ts
const FieldsComponent = () => {
  const {
    fieldsMetadata: { useFieldsMetadata },
  } = useServices(); // Or useKibana and any other utility to get the plugin deps

  const { fieldsMetadata, error, loading } = useFieldsMetadata({ 
    fieldsName: ['@timestamp', 'agent.name'],
    attributes: ['name', 'type']
  }, []);

  if (loading) {
    return <div>Loading...</div>;
  }

  if (error) {
    return <div>Error: {error.message}</div>;
  }

  return (
    <div>
      {fieldsMetadata.map(field => (
        <div key={field.name}>{field.name}: {field.type}</div>
      ))}
    </div>
  );
};
```

### registerIntegrationFieldsExtractor

To handle the complexity of fetching fields from an integration dataset, the `PackageService.prototype.getPackageFieldsMetadata()` method is implemented. This method maintains the separation of concerns and avoids direct dependency on the fleet plugin. During the fleet plugin setup, a `registerIntegrationFieldsExtractor` service is created to register a callback that retrieves fields by given parameters.

```ts
import { registerIntegrationFieldsExtractor } from '@kbn/fields-metadata-plugin/server';

registerIntegrationFieldsExtractor((params) => {
  // Custom logic to retrieve fields from an integration
  const fields = getFieldsFromIntegration(params);
  return fields;
});
```
```ts
export class FleetPluginServer implements Plugin {
  public setup(core: CoreStart, plugins) {
    plugins.fieldsMetadata.registerIntegrationFieldsExtractor((params) => {
      // Custom logic to retrieve fields from an integration
      const fields = getFieldsFromIntegration(params);
      return fields;
    });
  }
}
```