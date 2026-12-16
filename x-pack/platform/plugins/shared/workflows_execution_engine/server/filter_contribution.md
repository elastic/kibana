# Adding New Filters/Tags Guide

This guide covers the complete process of adding custom filters to the templating engine. Custom
tags are not supported, see [Custom Tags](#custom-tags).

Adding a new filter requires updates in multiple places:

1. **Engine registration** (one place, shared by server-side execution, YAML validation and hover evaluation)
2. **Autocompletion** (UI suggestions in Monaco editor)
3. **Foreach schema awareness** (if the filter changes the output type, e.g. object → array)
4. **Tests** (server-side and schema tests)
5. **OSS contribution** (optional, recommended)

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

Add your filter to the autocompletion provider:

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

**File:** `x-pack/platform/plugins/shared/workflows_management/public/features/workflow_context/lib/get_foreach_state_schema.ts`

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
(e.g., object → array). Filters that preserve the type (e.g., `json_parse`, `upcase`) don't need this.

## Step 4: Write Tests

Add tests for your filter:

```typescript
// x-pack/platform/plugins/shared/workflows_execution_engine/server/templating_engine.test.ts

describe('my_custom_filter', () => {
  it('should add prefix to string', () => {
    const template = '{{ name | prefix: "Mr. " }}';
    const context = { name: 'John' };
    const result = templatingEngine.render(template, context);
    expect(result).toBe('Mr. John');
  });

  it('should handle non-string values', () => {
    const template = '{{ number | prefix: "prefix" }}';
    const context = { number: 123 };
    const result = templatingEngine.render(template, context);
    expect(result).toBe('123'); // Returns original value
  });
});
```

## Step 5: Contribute to OSS (Optional)

If you want to contribute your filter to the [liquidjs](https://github.com/harttle/liquidjs) project:

1. Open an issue or PR on the liquidjs repository
2. Once your contribution is merged and released:
   - **Update liquidjs version** in `package.json`
   - **Remove custom registration** from Kibana code (filter now built-in)
   - **Update autocompletion** to reflect it's now a standard filter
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

1. **Naming**: Use snake_case for filter names (Liquid convention)
2. **Type Safety**: Check input types before processing
3. **Error Handling**: Return original value on errors (graceful degradation)
4. **Documentation**: Document filter behavior and examples
5. **Testing**: Cover edge cases (null, undefined, wrong types)
6. **OSS First**: Contribute to liquidjs when possible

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
2. Run tests: `pnpm test templating_engine`
3. Test error message extraction
4. Validate UI parsing
5. Update documentation if behavior changes

---

## Additional Resources

- [Liquid Template Language](https://shopify.github.io/liquid/)
- [liquidjs Documentation](https://liquidjs.com/)
- [liquidjs GitHub](https://github.com/harttle/liquidjs)
