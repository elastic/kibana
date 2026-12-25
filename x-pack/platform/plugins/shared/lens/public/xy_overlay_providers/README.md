# Lens XY overlay providers

An XY overlay provider lets a plugin draw extra content, such as points, on top of existing Lens XY
charts without changing the chart. Lens decides at render time whether a provider applies, fetches
its overlay after the chart has loaded, and routes clicks on the overlay back to the provider. The
only thing a chart stores is the switch a user flipped to hide an overlay.

Use it to show data that relates to a chart but doesn't belong in its query, such as exemplars,
deployments or alerts, on every chart where it makes sense: dashboards, Discover and any app that
embeds Lens.

> This API is experimental and might change even in minor versions.

## Scope

- **XY charts only.** XY charts (`lnsXY`) are the only Lens charts that render overlays, so Lens
  never evaluates providers for other visualizations.
- **ES|QL layers only.** Only ES|QL layers are passed to providers. Form-based layers, built from
  the field picker, are skipped.
- **Points only.** `fetchOverlay` returns a points overlay today. Other overlay shapes would be added
  to the `LensXYOverlay` union.
- **Additive only.** A provider can't change the chart's own data, columns or saved state.

## Registering a provider

Register providers in the `setup` lifecycle of your public plugin:

```ts
import type { CoreSetup } from '@kbn/core/public';
import type { LensPublicSetup } from '@kbn/lens-plugin/public';
import type { LensXYOverlayProvider } from '@kbn/lens-common';

const exemplarsProvider: LensXYOverlayProvider = {
  id: 'myPlugin.exemplars',
  isApplicable: ({ executionContext }, { esql }) =>
    executionContext?.type === 'dashboard' && esql.includes('STATS'),
  fetchOverlay: async ({ layer, executeEsql }) => {
    const { rows } = await executeEsql(`SET exemplars={"limit": 200};\n${layer.esql}`, {
      title: 'Exemplars',
      description: 'Fetches the exemplars drawn on the chart.',
    });
    return {
      type: 'points',
      title: 'Exemplars',
      data: rows,
      xAccessor: (row) => Date.parse(String(row['@timestamp'])),
      yAccessor: 'value',
    };
  },
  onPointClick: ({ datum }) => {
    // `datum` is the clicked row: open a flyout, navigate, ...
  },
};

export class MyPlugin {
  setup(core: CoreSetup, { lens }: { lens: LensPublicSetup }) {
    lens.registerXYOverlayProvider(exemplarsProvider);
  }
}
```

Provider ids must be unique and namespaced (`<plugin>.<feature>`). Registering the same id twice
throws.

## The provider contract

### `isApplicable(context, layer)`

Called once per ES|QL layer of every XY chart Lens renders, on every chart load. Return `true` to
fetch an overlay for that layer. It must be synchronous and cheap: dashboards render many charts, and
each match costs at least one extra query. A rule that throws skips the provider for that layer, and
the chart shows a warning badge that names the provider and the error.

- `layer.layerId` is the id of the layer.
- `layer.esql` is the ES|QL query of the layer.
- `context.layers` lists every ES|QL layer of the chart.
- `context.executionContext` identifies the surface rendering the chart. It is the chart's context
  merged with the app-level one, the same context its requests report. Apps rendering the chart
  without a context of their own report `type: 'application'` and their app id as `name`:

| Surface | `executionContext.type` | `executionContext.name` |
|---|---|---|
| Dashboard panel | `dashboard` | |
| Discover histogram | `application` | `discover` |
| App embedding the Lens component | whatever the app passes in the `executionContext` prop, by convention its app id | |

To use a feature flag or other plugin state in the rule, read it in your plugin and let the provider
read the cached value, because `isApplicable` gets no services. Lens checks the rule on every chart
load, so a flag change applies on the next refresh.

### `fetchOverlay(context)`

Called after the base chart has rendered, once per matching layer. Resolve to the overlay, or to
`undefined` when there is nothing to draw.

Use `context.executeEsql(esql, meta)` to query data. It runs the query with the same scope as the
chart:

- the chart's time range, resolved to absolute dates at the same `now` as the chart, and its time
  field for `?_tstart` / `?_tend`;
- the dashboard or app filters and KQL query, unless the layer ignores global filters;
- ES|QL control variables, project routing and the approximation setting;
- the chart's search session, so a refresh re-runs it;
- the chart's abort signal, so a superseded load cancels it.

The request is listed in the chart Inspector under `meta.title` and `meta.description`. The context
also exposes `timeRange`, `filters`, `queries`, `esqlVariables` and `abortSignal` for providers that
build their own requests. `filters` and `queries` follow the same rules as `executeEsql`: they're
empty when the layer ignores global filters.

Return the rows to draw in `data`, for example the rows from `executeEsql`, and tell Lens where to read
the coordinates with `xAccessor` and `yAccessor`. Each accessor is a column name, or a function for
values that need converting. On time charts `x` must be a timestamp in milliseconds, so ES|QL dates,
which are ISO strings, need a function such as `(row) => Date.parse(String(row['@timestamp']))`.
Points are bound to the Y axis of the layer they were fetched for, and use the same X and Y scales as
the layer. The overlay is dropped if that layer isn't drawn or has a categorical X axis.

Lens draws at most 1,000 points per overlay. Extra points are dropped, and the chart shows a warning
badge. Query only what you plan to draw.

### `onPointClick(event)`

Optional. Called when the user clicks a point of the provider's overlay, with `providerId`, `layerId`
and `datum`: the clicked row, the same object the provider returned in `data`. Put everything the
click needs in the row, so the provider doesn't have to keep state between `fetchOverlay` and the
click. Clicks aren't dispatched when the host disables the chart's triggers. When a click hits both
an overlay point and a bar or line point, the overlay gets it. Without `onPointClick`, the click
goes to the chart and applies its filter as usual.

Open UI through core services, for example `core.overlays.openFlyout`, so it works on every surface
and not only inside your own app.

### `configuration`

Optional. Set it to give users a switch for the overlay in the chart's configuration flyout, under
an Overlays button next to Legend and Style. The button only shows up when at least one provider
offers a switch for that chart. Without `configuration`, the overlay can only be turned off by the
host that renders the chart.

```ts
configuration: {
  label: 'Exemplars',
  description: 'Sample measurements drawn on the chart.',
  isConfigurable: ({ esql }) => esql.includes('STATS'),
}
```

`isConfigurable(layer)` decides whether the chart gets the switch. It is a separate rule from
`isApplicable` because the configuration flyout doesn't know the surface the chart will be rendered
on, so it only gets the layer. Keep it to the part of your rule that doesn't read the execution
context. Like `isApplicable`, it must be synchronous and cheap, and a rule that throws drops the
switch.

Only ES|QL charts get a switch, the same layers a provider ever sees. Lens saves the switch in the
chart, so it follows the chart into a dashboard panel or a saved Discover session.

## Lifecycle and failures

- Overlays never delay the chart: they're fetched after the base data has rendered.
- On every chart reload Lens drops the previous overlays and fetches new ones.
- Providers run independently. A rejected `fetchOverlay` doesn't affect other providers or the chart.
  The chart shows a warning badge that names the provider and the error. The badge is cleared on the
  next overlay load.
- Results of a load that was superseded or aborted are discarded.

## Turning providers off from the host

An app that renders the Lens component can switch providers off for that chart with the runtime-only
`xyOverlayProviders` prop, keyed by provider id. `false` turns a provider off; `true` or a missing
entry lets the provider's rules decide. Toggling it refreshes only the overlays, not the chart, and it
is never persisted. It is merged with the switch saved in the chart: `false` in either one turns the
provider off, and neither one can force it on.

```tsx
<lens.EmbeddableComponent
  // ...
  executionContext={{ type: 'myApp' }}
  xyOverlayProviders={{ 'myPlugin.exemplars': showExemplars }}
/>
```

## Example

`x-pack/examples/lens_exemplars_example` registers an exemplars provider. It applies to the example
app, dashboards and Discover, is gated by a feature flag, and opens a flyout when an exemplar is
clicked. Run it with `pnpm start --run-examples`.
