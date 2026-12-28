# @kbn/core-rendering-browser

`application.register` gives your mount function a DOM element, not React context. If you call `createRoot` or `ReactDOM.render` on `params.element`, wrap the application with [addContext](src/rendering_service.tsx) so the new tree receives Kibana's theme, i18n and analytics.

```tsx
const root = createRoot(params.element);
root.render(coreStart.rendering.addContext(<MyApplication />));
return () => root.unmount();
```

**A portal is not a new root.** `createPortal` preserves the parent tree's context even if the DOM node is elsewhere. Don't wrap it or other children of an existing Kibana provider. [Nested providers](/src/platform/packages/shared/react/kibana_context/README.md#nested-providers) warn and skip the extra `EuiProvider`.

## Entry points

- `@kbn/core-rendering-browser` exports the [RenderingService contract](src/rendering_contract.ts) and [fixed viewport helpers](index.ts).
- `@kbn/core-rendering-browser/internal` provides the implementation that renders Chrome. Only Core should import it.
- `@kbn/core-rendering-browser/mocks` provides [renderingServiceMock.create()](src/rendering_service.mock.tsx). For an independent Jest root, its `addContext` wrapper supplies i18n and EUI, not the full set of runtime services.
