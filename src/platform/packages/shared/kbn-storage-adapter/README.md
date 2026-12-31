# Storage adapter

Storage adapters are an abstraction for managing & writing data into Elasticsearch, from Kibana plugins.

There are several ways one can use Elasticsearch in Kibana, for instance:

- a simple id-based CRUD table
- timeseries data with regular indices
- timeseries data with data streams

But then there are many choices to be made that make this a very complex problem:

- Elasticsearch asset managmeent
- Authentication
- Schema changes
- Kibana's distributed nature
- Stateful versus serverless

The intent of storage adapters is to come up with an abstraction that allows Kibana developers to have a common interface for writing to and reading data from Elasticsearch. For instance, for setting up your data store, it should not matter how you authenticate (internal user? current user? API keys?).

## Saved objects

Some of these problems are solved by Saved Objects. But Saved Objects come with a lot of baggage - Kibana RBAC, relationships, spaces, all of which might not be
needed for your use case but are still restrictive. One could consider Saved Objects to be the target of an adapter, but Storage Adapters aim to address a wider set of use-cases.

## Philosophy

Storage adapters should largely adhere to the following principles:

- Interfaces are as close to Elasticsearch as possible. Meaning, the `search` method is practically a pass-through for `_search`.
- Strongly-typed. TypeScript types are inferred from the schema. This makes it easy to create fully-typed clients for any storage.
- Lazy writes. No Elasticsearch assets (templates, indices, aliases) get installed unless necessary. Anything that gets persisted to Elasticsearch raises questions (in SDHs, UIs, APIs) and should be avoided when possible. This also helps avoidable upgrade issues (e.g. conflicting mappings for something that never got used).
- Recoverable. If somehow Elasticsearch assets get borked, the adapters should make a best-effort attempt to recover, or log warnings with clear remediation steps.

## Future goals

Currently, we only have the StorageIndexAdapter which writes to plain indices. In the future, we'll want more:

- A StorageDataStreamAdapter
- Federated search
- Data/Index Lifecycle Management
- Migration scripts
- Runtime mappings for older versions

## Usage

### Storage index adapter

To use the storage index adapter, instantiate it with an authenticated Elasticsearch client:

```ts
  const storageSettings = {
    name: '.kibana_streams_assets',
    schema: {
      properties: {
        [ASSET_ASSET_ID]: types.keyword({ required: true }),
        [ASSET_TYPE]: types.enum(Object.values(ASSET_TYPES), { required: true }),
      },
    },
  } satisfies IndexStorageSettings;

  // create and configure the adapter
  const adapter = new StorageIndexAdapter(
    esClient: coreStart.elasticsearch.client.asInternalUser,
    this.logger.get('assets'),
    storageSettings
  );

  // get the client (its interface is shared across all adapters)
  const client = adapter.getClient();

  const response = await client.search('operation_name', {
    track_total_hits: true
  });

```


### Reading and deleting by id

`get` and `delete` address 1 document by `_id`. They don't depend on a refresh.

- `get` is a realtime `GET` through the storage alias. It sees a document as soon as it's written, even before the next refresh.
  - It always returns `_seq_no` and `_primary_term`, so its result can drive a versioned write.
  - A missing document or index throws a 404 `ResponseError`.
  - Besides `id`, it accepts only `_source`, `_source_includes` and `_source_excludes`.
- `delete` deletes by `_id` directly. It returns `{ acknowledged: true, result: 'deleted' | 'not_found' }`.
  - `not_found` means an unversioned delete found no document, or the alias resolves to no index.
  - Pass `if_seq_no` and `if_primary_term` together to delete only the version you read. A stale version throws a 409.
  - A versioned delete of a document that no longer exists also throws a 409, not `not_found`. Elasticsearch treats a missing document as a version conflict. So retrying a versioned delete that already succeeded throws a 409. If "already gone" counts as success for you, catch the 409 and check with `get`.
- Bulk `delete` items also accept `if_seq_no` and `if_primary_term`. A stale version, or a document that no longer exists, fails that item with a 409.
- Both need the alias to resolve to exactly 1 index, marked as the write index (`is_write_index: true`). The adapter never rolls over and always sets the flag, so that's always true unless something outside the adapter changes the alias.
  - With more than 1 index, the adapter logs an error that names the indices, `get` fails, and `delete` and bulk `delete` throw without deleting anything.
  - With 1 index that isn't marked as the write index, `delete` and bulk `delete` throw without deleting anything. The error names the alias and the index.

`search` is near real-time: it can't see a write until the next refresh. That's 1s by default on stateful and 5s on serverless, and longer under load. Never let a search result decide a write. Read by id with `get` instead.

### Safe write patterns

Create once: use the record's natural key as `_id` and create with `op_type: 'create'`. The record is its own lock.

```ts
try {
  await client.index({ id: `${spaceId}:${name}`, document, op_type: 'create' });
} catch (error) {
  if (!isResponseError(error) || error.statusCode !== 409) throw error;
  // Someone else created it first. Read it with `client.get` if you need it.
}
```

Update: read with `get`, write with the version you read, and retry from a fresh `get` on a 409.

```ts
for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
  const current = await client.get({ id });
  try {
    await client.index({
      id,
      document: change(current._source),
      if_seq_no: current._seq_no,
      if_primary_term: current._primary_term,
    });
    return;
  } catch (error) {
    if (!isResponseError(error) || error.statusCode !== 409) throw error;
  }
}
throw new Error(`Could not update ${id}: it kept changing`);
```

Delete what you read: pass `if_seq_no` and `if_primary_term` from `get` to `delete`, or to bulk `delete` items.

# Development

To run integration tests locally, run `node scripts/jest_integration.js --config src/platform/packages/shared/kbn-storage-adapter/jest.integration.config.js`