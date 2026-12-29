# @kbn/alerting-v2-rule-form

This package provides UI components for creating and editing v2 alerting rules with ES|QL queries.

## Quick Start

### For Discover Integration

Use `DynamicRuleFormFlyout` when the form needs to react to external query changes. The query editor is hidden since the query is controlled externally:

```tsx
import { DynamicRuleFormFlyout } from '@kbn/alerting-v2-rule-form';

function MyComponent({ services, query, onClose }) {
  return (
    <DynamicRuleFormFlyout
      services={services}
      query={query}
      onClose={onClose}
    />
  );
}
```

### For Plugin Integration

Use `StandaloneRuleFormFlyout` for a classic flyout where the user controls everything, including the ES|QL query via a built-in editor:

```tsx
import { StandaloneRuleFormFlyout } from '@kbn/alerting-v2-rule-form';

function MyComponent({ services, initialQuery, onClose }) {
  return (
    <StandaloneRuleFormFlyout
      services={services}
      query={initialQuery}
      onClose={onClose}
    />
  );
}
```

### For Page Integration with Internal Submission

Use `StandaloneRuleForm` with `includeSubmission` to let the form handle the API call internally:

```tsx
import { StandaloneRuleForm } from '@kbn/alerting-v2-rule-form';

function CreateRulePage({ services, onSuccess, onCancel }) {
  return (
    <StandaloneRuleForm
      query="FROM logs-*"
      services={services}
      includeSubmission
      includeYaml
      onSuccess={onSuccess}
      onCancel={onCancel}
      submitLabel="Create rule"
    />
  );
}
```

## Rule Builders

A rule builder lets users describe a rule through guided steps instead of writing ES|QL by hand. Register one from your plugin's `setup`:

```ts
plugins.alertingVTwo.registerRuleBuilder<MyState>({
  type: 'my-builder',
  stepTitle: 'My conditions',
  createOption: {
    title: 'My rule',
    description: 'Shown on the create rule card',
    iconType: 'bell',
    order: 10,
    flyoutTitle: 'Create my rule',
    dataTestSubj: 'createMyRuleCard',
  },
  createDefaultState: () => ({ threshold: 1 }),
  renderStep: ({ builderState, setBuilderState }) => <MyStep ... />,
  renderRecoveryStep: ({ builderState, setBuilderState }) => <MyRecoveryStep ... />,
  parseState: ({ query, recoveryQuery, timeField }) => parseMyQuery(query),
});
```

Registering a definition only renders the card and its steps. A builder cannot save a rule until all four of these hold:

1. **The step writes the query.** The rule is always saved as ES|QL, so `renderStep` must translate its state into the form's `query` field via `setValue('query', { base, breach: { segment } })`. Until it does, the Create rule action stays disabled.
2. **`parseState` round-trips.** Editing an existing rule re-parses the stored ES|QL back into builder state. Return `null` when the query is not recognised and the flyout falls back to ES|QL mode — which is why a builder with `parseState: () => null` can be created but never reopened in builder mode.
3. **The server knows the type.** Call `alertingVTwo.registerBuilderType({ type })` from your server plugin's `setup`, using the same string. The rules API rejects an unregistered `metadata.builder.type` with `BUILDER_TYPE_UNKNOWN`.
4. **State stays your own shape.** `BuilderState` is `unknown`, so state may be an object, an array, or a primitive, and nothing outside the builder rewrites it. Implement the optional `seedFromQuery` to turn the Discover query the flyout was opened from into starting state, returning `null` to ignore it, and the optional `clearRecovery` to drop the builder's own recovery data when the user picks a non-condition recovery strategy.

## Architecture

The package uses a composable architecture with multiple layers:

| Export | Query Editor | Use Case |
|--------|--------------|----------|
| `DynamicRuleFormFlyout` | Hidden | Complete flyout that syncs with external query changes (Discover) |
| `StandaloneRuleFormFlyout` | Visible | Complete flyout with static initialization and editable query (plugins) |
| `RuleFormFlyout` + `DynamicRuleForm` | Hidden | Composable pattern for custom flyout behavior |
| `RuleFormFlyout` + `StandaloneRuleForm` | Visible | Composable pattern for custom flyout behavior |
| `StandaloneRuleForm` with `includeSubmission` | Visible | Standalone form that handles API call internally |

## Composable Pattern

For advanced customization, use the composable pattern with the base `RuleFormFlyout`:

### Dynamic Form (Syncs with Props)

```tsx
import { RuleFormFlyout, DynamicRuleForm } from '@kbn/alerting-v2-rule-form';

function DiscoverRuleFlyout({ services, query, onClose, onSubmit }) {
  return (
    <RuleFormFlyout
      onClose={onClose}
      push={true}
    >
      <DynamicRuleForm
        query={query}
        onSubmit={onSubmit}
        services={{
          http: services.http,
          data: services.data,
          dataViews: services.dataViews,
        }}
      />
    </RuleFormFlyout>
  );
}
```

The `DynamicRuleForm` uses react-hook-form's `values` prop with `resetOptions: { keepDirtyValues: true }` to:
- Automatically sync form state when `query` prop changes
- Preserve user-modified fields (dirty values) during sync

### Standalone Form (Static Initialization)

```tsx
import { RuleFormFlyout, StandaloneRuleForm } from '@kbn/alerting-v2-rule-form';

function PluginRuleFlyout({ services, initialQuery, onClose, onSubmit }) {
  return (
    <RuleFormFlyout
      onClose={onClose}
      push={true}
    >
      <StandaloneRuleForm
        query={initialQuery}
        onSubmit={onSubmit}
        services={{
          http: services.http,
          data: services.data,
          dataViews: services.dataViews,
        }}
      />
    </RuleFormFlyout>
  );
}
```

The `StandaloneRuleForm` uses react-hook-form's `defaultValues` for static initialization - prop changes after mount are ignored.

## FormValues Type

```typescript
interface FormValues {
  kind: RuleKind;
  metadata: {
    name: string;
    enabled: boolean;
    description?: string;
    tags?: string[];
  };
  timeField: string;
  schedule: {
    every: string;    // Duration string like '5m', '1h'
    lookback: string; // Duration string
  };
  query: {
    base: string;             // Root ES|QL query
    breach: { segment: string }; // Condition appended to `base`; '' means no breach condition
  };
  recovery?: {
    strategy: RecoveryStrategy;  // 'no_breach' | 'condition' | 'query' | 'manual'
    segment?: string;            // strategy 'condition'
    query?: string;              // strategy 'query'
  };
  noData?: {
    strategy: NoDataStrategy;    // 'ignore' | 'keep_last' | 'resolve' | 'alert'
    query?: string;
  };
  grouping?: {
    fields: string[];         // Columns to group alerts by
  };
}
```

> `recovery` and `noData` widen the API's discriminated unions so React Hook Form can hold a partially-filled member; `mapFormValuesToRuleRequest` projects the field the selected strategy needs and omits both blocks for `kind: 'signal'`, which the API forbids them on. `query.breach` is dropped from the request when the segment is blank.

## Required Services

All flyout components require:

| Service | Description |
|---------|-------------|
| `http` | Core HTTP service for rule creation API |
| `data` | Data plugin for query column fetching |
| `dataViews` | Data views plugin for time field options |
| `notifications` | For success/error toasts (required for flyouts, optional for forms when using `includeSubmission`) |

## Development

### Storybook

This package includes Storybook stories for visual development and testing.

```bash
pnpm storybook alerting_v2_rule_form
```

Stories are located in `flyout/__stories__/`.
