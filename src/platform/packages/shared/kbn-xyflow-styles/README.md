# @kbn/xyflow-styles

Loads React Flow's stylesheet for Kibana. Import it once wherever you render a React Flow canvas, instead of `@xyflow/react/dist/style.css`:

```ts
import '@kbn/xyflow-styles';
```

React Flow 13 puts its styles in the `xyflow` cascade layer, so EUI's unlayered global styles (its reset, focus ring and link colour) win over them. This package loads React Flow's stylesheet, then restores the overridden rules outside any layer and keeps a canvas without `forceColorMode` on the light colour scheme.

When upgrading `@xyflow/react`, compare `xyflow_reset_overrides.css` with the matching rules in `@xyflow/react/dist/style.css`.
