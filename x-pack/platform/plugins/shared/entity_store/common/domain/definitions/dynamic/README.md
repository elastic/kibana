# Default columns of the dynamic block

The `dynamic` block of an entity definition (`dynamic_block_schema.ts`) can declare which columns the inventory shows by default for its type, and in what order. The field is optional and presentation only: the inventory's generator never reads it. The inventory's `types` response returns it as declared, and leaves it out when the definition does, so the app can tell a type without it from one with it and show every column.

The sources, attributes, `displayLabels` and `suggestedFilters` of the block are described in the [entity store README](../../../../README.md). This page covers the `defaultColumns` field at the block's root.

```ts
dynamic: {
  sources: [
    {
      indexPattern: 'metrics-kubernetes.state_pod-*',
      filter: 'metricset.name == "state_pod"',
      attributes: [
        { name: 'namespace', field: 'kubernetes.namespace' },
        { name: 'k8s.pod.name', field: 'kubernetes.pod.name' },
        { name: 'phase', field: 'kubernetes.pod.status.phase', valueLabels: { Running: 'running' } },
      ],
    },
  ],
  displayLabels: [{ name: 'namespace', label: 'Namespace' }],
  suggestedFilters: ['namespace', 'phase'],
  defaultColumns: ['k8s.pod.name', 'namespace', 'phase', 'last_seen'],
},
```

## Field

`defaultColumns`: the columns visible by default, in display order. At most 1033 names (every identity field, attribute and metric, plus `last_seen`). Each name is a literal field path of at most 512 characters, and none is repeated.

The first column leads the row and names the entity, so the definition sets which field does that (`host.name` first for hosts, rather than the identity's first field `host.id`). When the leading column has no value for an entity, the app shows the first non-null identity field in the identity's ranking order. The app does not read the field yet.

## Rule

One whole-definition rule applies to the list only when `dynamic` is present, at both `entitySchema` and registration. It comes on top of the rules listed in the entity store README.

- Every default column is an identity field, an attribute or a metric of some source, or `last_seen`, but not `entity.id`.

The rule is implemented in `dynamic_definition_rules.ts` and shares one helper with the `suggestedFilters` check.

## Category

`category`: the family the inventory groups the type under, one of `hosts` or `kubernetes` (`DEFINITION_CATEGORIES`). Optional and presentation only, like `defaultColumns`: the generator never reads it, and the inventory's `types` response returns it as declared and leaves it out when the definition does.

```ts
dynamic: {
  sources: [{ indexPattern: 'metrics-kubernetes.state_pod-*' }],
  category: 'kubernetes',
},
```

## Translation

Text a definition authors (`displayLabels`, `valueLabels`) is shown as is, untranslated: definitions are data that customers will edit.
