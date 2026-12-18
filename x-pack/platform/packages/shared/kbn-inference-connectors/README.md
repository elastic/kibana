# @kbn/inference-connectors

Browser helpers for loading and selecting the AI models (inference endpoints and connectors) a feature can use.

## Model selector

Use the shared model selector instead of building your own.

The selector opens a list with:

- A **Models** header. A **Manage** button that links to Model Settings is shown at the top right for users who can manage models.
- A dismissible "Models shown based on feature compatibility." notice.
- A **Recommended** section followed by an **Other** section. Each section keeps the order the models are returned for the feature, so the order set on the Feature Settings page or in the recommended list is preserved. A section is left out when it has no models. The models are listed without headings when an admin set the models for the feature on the Feature Settings page, or when none of them is recommended (for example, when Feature specific models is turned off and only the global model is shown).
- A search box that matches the model name.
- A provider icon on each model and a check on the selected model. Models whose provider has no icon show a generic model icon.
- A "Model usage incurs costs." footer.

### `FeatureModelSelector`

Pass your feature's `featureId`. The selector loads the models configured for that feature and lists them in priority order: the models an admin saved for the feature on the Feature Settings page, otherwise the global default model, then the feature's recommended models, then the rest. When nothing valid is selected, it selects the first model in the list. It shows the **Manage** button when the user has the `searchInferenceEndpoints.manage` capability. Render it inside a React Query `QueryClientProvider`; it also needs the `searchInferenceEndpoints` plugin to be enabled.

```tsx
import { FeatureModelSelector } from '@kbn/inference-connectors';

<FeatureModelSelector
  featureId="my_feature"
  http={http}
  application={application}
  toasts={notifications.toasts}
  selectedConnectorId={connectorId}
  onChange={({ id }) => setConnectorId(id)}
/>;
```

### Props

| Prop | Description |
| --- | --- |
| `featureId` | Feature whose models are listed. |
| `http` | Kibana `http` service, used to load the models. |
| `application` | Kibana `application` service, used for the **Manage** link and the capability check. |
| `toasts` | Optional. Shows an error toast when the models fail to load. |
| `selectedConnectorId` | ID of the selected model. |
| `onChange` | Called with the selected model. |
| `isDisabled` | Disables the selector. |
| `fullWidth` | Makes the selector fill its container. |
| `data-test-subj` | Prefix for test IDs. Defaults to `inferenceModelSelector`. |
