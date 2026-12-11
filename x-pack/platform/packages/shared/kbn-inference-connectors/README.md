# @kbn/inference-connectors

Browser helpers for loading and selecting the AI models (inference endpoints and connectors) a feature can use.

## Model selector

Use the shared model selector instead of building your own.

### `FeatureModelSelector` (recommended)

Pass your feature's `featureId`. The selector loads the models configured for that feature and lists them in priority order: the models an admin saved for the feature on the Feature Settings page, otherwise the global default model, then the feature's recommended models, then the rest. When nothing valid is selected, it selects the first model in the list.

```tsx
import { FeatureModelSelector } from '@kbn/inference-connectors';

<FeatureModelSelector
  featureId="my_feature"
  http={http}
  toasts={notifications.toasts}
  selectedConnectorId={connectorId}
  onChange={({ id }) => setConnectorId(id)}
/>;
```

### `ModelSelector`

Use this only when you already have the list of models. It shows the list in the order you pass and does not load anything.

```tsx
import { ModelSelector } from '@kbn/inference-connectors';

<ModelSelector connectors={connectors} selectedConnectorId={connectorId} onChange={onChange} />;
```

### Props

| Prop | Description |
| --- | --- |
| `selectedConnectorId` | ID of the selected model. |
| `onChange` | Called with the selected model. |
| `isDisabled` | Disables the selector. |
| `fullWidth` | Makes the selector fill its container. |
| `data-test-subj` | Prefix for test IDs. Defaults to `inferenceModelSelector`. |

`FeatureModelSelector` also takes `featureId`, `http`, and optional `toasts`. `ModelSelector` also takes `connectors` and `isLoading`.
