# @kbn/content-list-toolbar

Search, filter, sort, and selection controls for a Content List. See [Search and filters](../../../../../../../docs-dev/content-list/toolbar.md) for provider capabilities and custom controls.

## Adding a built-in filter

1. Register the field or flag in the provider's [query model](../kbn-content-list-provider/README.md#internals). Add capability detection in the provider when the filter depends on a service.
2. Implement the renderer under `src/filters/`. The shared `SelectableFilterPopover` handles include and exclude options. Use `useFilterToggle` for query updates. The Tags and Created by renderers use `useFilterFacets` to fetch counts on open.
3. Declare the preset with `filter.createPreset`, expose it on the `Filters` namespace, and wire it into the defaults in `src/hooks/use_filters.ts`.
4. Update data sources and mocks that support the feature so the filter changes the results.
