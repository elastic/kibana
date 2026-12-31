# @kbn/core-di-browser

A plugin can register an app without constructing its mount handler at setup. Bind the `Application` token to the **class**, as in the [example module](/examples/dependency_injection/public/index.ts). The [application binding](src/modules/application.ts) registers the definition during setup and creates a fresh scope for each mount. `ApplicationParameters` belongs to that scope, not to a plugin singleton.

Return an unmount callback from `mount()`. Core runs it before disposing the scope, even if the callback throws. Don't reuse the previous mount's element when the user navigates back.

For React, provide the container with `Context.Provider` as in the [example mount](/examples/dependency_injection/public/main.tsx). [useService](src/react.ts) throws without a provider; pass `{ async: true }` for an asynchronous binding. The DI provider supplies services, not Kibana's theme or i18n. An independent React root also needs [rendering.addContext](/src/core/packages/rendering/browser/README.md). See the [shared DI guide](/src/core/packages/di/common/README.md) for testing and examples.

## Entry points

- `@kbn/core-di-browser`: public API.
- `@kbn/core-di-browser/internal`: Core implementation.
