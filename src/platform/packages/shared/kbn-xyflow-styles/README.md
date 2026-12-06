# @kbn/xyflow-styles

Loads React Flow's stylesheet for Kibana. Import it once wherever you render a React Flow canvas, instead of `@xyflow/react/dist/style.css`:

```ts
import '@kbn/xyflow-styles';
```

React Flow 13 puts its styles in the `xyflow` cascade layer. EUI's global reset is not in a layer, so it wins over every React Flow rule that sets margin, padding or border on a `div`, or styles a `button`: panels lose their margin, controls lose their padding and borders, handles lose their border. This package loads React Flow's stylesheet and then restores those properties outside any layer, which gives the same result Kibana had with React Flow 12.

When upgrading `@xyflow/react`, compare `xyflow_reset_overrides.css` with the matching rules in `@xyflow/react/dist/style.css`.
