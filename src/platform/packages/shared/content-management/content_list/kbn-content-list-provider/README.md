# @kbn/content-list-provider

React context for loading content and managing query, sort, pagination, and selection state. See [Providers and data sources](../../../../../../../docs-dev/content-list/providers.md) for the public contract and [Loading and empty states](../../../../../../../docs-dev/content-list/states.md) for render phases.

## Internals

The configuration context stores labels, identity, services, and capabilities. The state context combines reducer state with React Query results. Feature hooks expose slices of that state.

The search box renders the provider's `queryText`. Typing and committed filter changes both update that value. `query_model/` parses the EUI query using built-in and consumer field or flag definitions, resolves display values to IDs, and maps the model into `ActiveFilters`. Unknown syntax stays in the free-text search. URL synchronization reads and writes the same query state.

See [provider components](src/components/README.md) for the connected delete confirmation and its presentational counterpart.
