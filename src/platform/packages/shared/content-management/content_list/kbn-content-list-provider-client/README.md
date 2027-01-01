# @kbn/content-list-provider-client

Client-side adapter for bounded saved-object searches. See [Saved-object listings](../../../../../../../docs-dev/content-list/saved-object-listings.md) for the fetch contract, optional services, and Content Editor configuration.

## Internals

`src/strategy.ts` adapts saved-object hits to the base provider's data-source contract. It owns the snapshot cache, decoration, filtering, and sorting. Explicit refetch invalidates the search key. A lightweight refresh can reapply decoration without another server call.

The provider derives facet providers from the cached snapshot and connects the Content Editor to the same invalidation flow. Capability-specific service builders live in `src/services/`.

The public exports include `createClientStrategy` for direct use and `TableListViewFindItemsFn` for the legacy-compatible search signature.
