# Adding New Filters/Tags Guide

This guide covers the complete process of adding custom filters to the templating engine. Custom
tags are not supported, see [Custom Tags](#custom-tags).

## Upstream (`liquidjs`) vs. Kibana-Specific Filters

Before registering a custom filter in Kibana:

1. **Check existing built-ins**: Verify the filter does not already exist in [liquidjs](https://liquidjs.com/filters/overview.html) (or in a newer `liquidjs` release we can upgrade to).
2. **Prefer contributing generic filters upstream**: If the filter is generally useful outside Elastic (string/array/object utilities, encoding, etc.), plan to contribute it to [harttle/liquidjs](https://github.com/harttle/liquidjs) — either before adding it to Kibana, or as a follow-up after shipping it locally. Once released upstream, bump `liquidjs` and remove the custom registration from Kibana.
3. **Keep product-specific filters in Kibana**: Filters that only make sense for Elastic/Workflows use cases (for example, domain-specific helpers that wouldn't fit a general-purpose template library) should stay in Kibana's shared Liquid engine.

Adding a new filter requires updates in multiple places:

1. **Engine registration** (one place, shared by server-side execution, YAML validation, and hover evaluation)
2. **Autocompletion** (UI suggestions in Monaco editor)
3. **Foreach schema awareness** (if the filter changes the output type, e.g. object → array)
4. **Tests** (shared engine filter tests, plus templating/schema tests as needed)
5. **Documentation** (public Elastic docs and AI workflow-generation prompt)
6. **OSS contribution** (when generally applicable)

## Step 1: Register in the Engine

**File:** [`create_workflow_liquid_engine.ts`](../../../../../../src/platform/packages/shared/kbn-workflows/common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine.ts)

Every workflow Liquid engine comes from `createWorkflowLiquidEngine`: the server-side templating
engine, the YAML validation in the editor, and the hover expression evaluator. Register the filter
once in `registerWorkflowLiquidFilters`, and all of them use the same implementation.

```typescript
export const registerWorkflowLiquidFilters = (engine: SafeLiquidEngine): void => {
  // ...the existing filters

  engine.registerFilter('my_custom_filter', (value: unknown, ...args: unknown[]): unknown => {
    if (typeof value !== 'string') {
      return value;
    }
    // Your filter logic here
    return transformedValue;
  });
};
```

Do not build a separate `Liquid` instance to register a filter. Lint allows a liquidjs engine only
through `createSafeLiquidEngine` of `@kbn/liquid-engine`, which `createWorkflowLiquidEngine` uses.

**Important constraints because `create_workflow_liquid_engine.ts` lives in `common/`:**

- **Node + Browser compatibility**: Filters run both on the Kibana server and in the browser (for validation and hover evaluation). Avoid Node-only imports; guard Node globals like `Buffer` when needed (see `decodeBase64Bytes` in `create_workflow_liquid_engine.ts`).
- **Memory limits**: If a filter can allocate large strings, arrays, or buffers, use a `function` (not an arrow function) and charge `this.context.memoryLimit.use(size)` before allocating (see `base64_decode_bytes`).

**Filter Function Signature:**
```typescript
(value: unknown, ...args: unknown[]) => unknown
```

- `value`: The value being filtered (left side of `|`)
- `args`: Additional filter arguments (right side of `:`)
- Return: The transformed value

**Example:**
```typescript
engine.registerFilter('prefix', (value: unknown, prefix: unknown): unknown => {
  if (typeof value !== 'string' || typeof prefix !== 'string') {
    return value;
  }
  return `${prefix}${value}`;
});

// Usage: {{ name | prefix: "Mr. " }}
```

## Step 2: Add to Autocompletion

Add your filter to the autocompletion provider (keep `LIQUID_FILTERS` in alphabetical order):

```typescript
// x-pack/platform/plugins/shared/workflows_management/public/widgets/workflow_yaml_editor/lib/autocomplete/suggestions/liquid/liquid_completions.ts

export const LIQUID_FILTERS = [
  // ... existing filters ...
  {
    name: 'my_custom_filter',
    description: 'Adds a prefix to a string',
    insertText: 'my_custom_filter: "${1:prefix}"',
    example: '{{ "value" | my_custom_filter: "prefix_" }} => "prefix_value"',
  },
];
```

**Fields:**
- `name`: Filter name (must match registration)
- `description`: User-facing description
- `insertText`: Snippet for autocompletion (use `${1:placeholder}` for arguments)
- `example`: Usage example

## Step 3: Update Foreach Schema Awareness (if type-changing)

If your filter transforms the output type (e.g., `entries` converts an object to an array of `{key, value}` pairs),
the foreach schema resolver needs to know about it. Otherwise, the editor will show "Expected array for foreach
iteration, but got object" when using `| your_filter` in a `foreach:` expression.

**File:** [`get_foreach_state_schema.ts`](../../../../../../src/platform/packages/shared/kbn-workflows-yaml/common/validation/context/get_foreach_state_schema.ts)

Add a check for your filter in the `getForeachItemSchema` function, before the final `else` branch
that throws `InvalidForeachParameterError`:

```typescript
} else if (iterableSchema instanceof z.ZodObject && hasMyFilter) {
  // my_filter converts objects to arrays of a known shape
  return z.object({ /* your item schema */ });
} else {
  throw new InvalidForeachParameterError(...);
}
```

**When is this needed?** Only when the filter changes the type in a way that affects `foreach` iteration
(e.g., object → array). Filters that preserve the type (e.g., `json_parse`, `upcase`, `pick`) don't need this.

## Step 4: Write Tests

1. **Shared engine filter tests (required):**
   [`create_workflow_liquid_engine_filters.test.ts`](../../../../../../src/platform/packages/shared/kbn-workflows/common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine_filters.test.ts)

   Cover normal behavior, edge cases (`null`, `undefined`, wrong input types, invalid args), availability under `strictFilters: true`, and `memoryLimit` enforcement if applicable:

   ```bash
   node scripts/jest src/platform/packages/shared/kbn-workflows/common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine_filters.test.ts
   ```

2. **Server templating engine tests (optional — e.g. `${{ }}` type preservation or chaining):**
   [`templating_engine.test.ts`](./templating_engine.test.ts)

   ```bash
   node scripts/jest x-pack/platform/plugins/shared/workflows_execution_engine/server/templating_engine.test.ts
   ```

3. **Foreach schema tests (if Step 3 applies):**
   [`get_foreach_state_schema.test.ts`](../../../../../../src/platform/packages/shared/kbn-workflows-yaml/common/validation/context/get_foreach_state_schema.test.ts)

4. **Autocomplete tests (if updating `LIQUID_FILTERS` assertions):**
   [`liquid_completions.test.ts`](../../workflows_management/public/widgets/workflow_yaml_editor/lib/autocomplete/suggestions/liquid/liquid_completions.test.ts)

## Step 5: Document the Filter

Autocomplete alone is not enough for discoverability — users reading documentation and AI agents generating workflows also rely on explicit filter docs:

1. **Public Elastic Docs (required for user-facing filters):**
   Add the filter to the [Workflows Liquid filters reference](https://www.elastic.co/docs/explore-analyze/workflows/reference/liquid-filters) (and [Templating](https://www.elastic.co/docs/explore-analyze/workflows/data/templating) if it introduces a notable pattern) in the Elastic docs repository.
2. **AI Workflow Generation Prompt (recommended):**
   Add the filter to the appropriate filter table in [`workflow_docs.ts`](../../../../packages/shared/agent-builder/agent-builder-workflow-gen/generate_workflow/prompts/workflow_docs.ts) so AI-generated workflows know the filter exists and use its exact signature.
3. **Agent Builder Workflow Authoring Skill (optional):**
   If the filter is broadly useful during workflow authoring, consider mentioning it in [`workflow_authoring_skill.ts`](../../agent_builder_workflows/server/skills/workflow_authoring_skill.ts).

## Step 6: Contribute to OSS (When Applicable)

If you want to contribute your filter to the [liquidjs](https://github.com/harttle/liquidjs) project:

1. Open an issue or PR on the liquidjs repository
2. Once your contribution is merged and released:
   - **Update liquidjs version** in `package.json`
   - **Remove custom registration** from `registerWorkflowLiquidFilters` in `create_workflow_liquid_engine.ts` (filter now built-in)
   - **Update autocompletion & docs** if behavior or arguments changed
   - **Update tests** if behavior changed


## Custom Tags

Custom tags are not supported. The workflow engine keeps only the built-in liquidjs tags in
`LIQUID_ALLOWED_TAGS`, and its tag list cannot grow after it is created. `registerTag` is not on its
type, and adding a tag at runtime throws a `TypeError`.

To make a built-in liquidjs tag available, add it to `LIQUID_ALLOWED_TAGS` in
[`create_workflow_liquid_engine.ts`](../../../../../../src/platform/packages/shared/kbn-workflows/common/utils/create_workflow_liquid_engine/create_workflow_liquid_engine.ts). The tags that load files (`include`, `render` and
`layout`) cannot be allowed. A new custom tag needs a change to `@kbn/liquid-engine`, see its
[README](../../../../../../src/platform/packages/shared/kbn-liquid-engine/README.md).

## Best Practices

1. **Naming**: Use `snake_case` for filter names (Liquid convention)
2. **Browser + Node safe**: Keep implementations isomorphic (`common/` runs on both server and browser)
3. **Type Safety**: Check input types before processing
4. **Memory Limits**: Charge `this.context.memoryLimit.use(...)` for filters that can allocate large outputs
5. **Error Handling**: Return original value on errors (graceful degradation)
6. **Documentation**: Update autocomplete, public Elastic docs, and the workflow-generation prompt together
7. **Testing**: Cover edge cases (`null`, `undefined`, wrong types, `strictFilters: true`)
8. **OSS First**: Contribute general-purpose filters to `liquidjs` when they fit

---

## Engine Configuration

### Supported Features

✅ **Standard Liquid Features:**
- Variables and filters
- Tags (if, for, assign, case, etc.)
- Liquid blocks
- Filter chaining
- String, number, boolean, array, object types

✅ **Kibana Extensions:**
- `${{ }}` expression evaluation syntax
- Custom filters
- Recursive object/array rendering
- Enhanced error messages

### Migration Considerations

When upgrading liquidjs:

1. **Check breaking changes**: Review liquidjs changelog
2. **Test custom filters**: Ensure compatibility
3. **Update error handling**: Adjust error message parsing if format changes
4. **Validate templates**: Test existing workflows

### Version Update Process

1. Update `package.json` dependency
2. Run Liquid tests:
   - `node scripts/jest src/platform/packages/shared/kbn-workflows/common/utils/create_workflow_liquid_engine/`
   - `node scripts/jest src/platform/packages/shared/kbn-workflows-yaml/common/liquid/`
   - `node scripts/jest x-pack/platform/plugins/shared/workflows_execution_engine/server/templating_engine.test.ts`
3. Test error message extraction
4. Validate UI parsing
5. Update documentation if behavior changes

---

## Additional Resources

- [Elastic Workflows: Liquid Filters Reference](https://www.elastic.co/docs/explore-analyze/workflows/reference/liquid-filters)
- [Liquid Template Language](https://shopify.github.io/liquid/)
- [liquidjs Documentation](https://liquidjs.com/)
- [liquidjs GitHub](https://github.com/harttle/liquidjs)
