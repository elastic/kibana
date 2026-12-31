# @kbn/core-chrome-browser-mocks

If a component such as `AppHeader` throws `useChromeService must be used within a ChromeServiceProvider`, check how the test renders it.

With `<KibanaRenderContextProvider {...coreStart}>`, the [root provider](/src/platform/packages/shared/react/kibana_context/root/root_provider.tsx) calls `chrome.withProvider(children)`. The [mock start contract](src/chrome_service.mock.tsx) supplies both Chrome and Sidebar context, [just like production](/src/core/packages/chrome/browser-internal/src/chrome_api.tsx). No extra wrapper is needed.

For an isolated component that only needs Chrome, use [MockChromeContextProvider](src/mock_chrome_context_provider.tsx). It keeps one default mock per mount. Pass your own to set initial values or assert calls on the instance the component sees:

```tsx
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { MockChromeContextProvider } from '@kbn/core-chrome-browser-mocks/context';

const chrome = chromeServiceMock.createStartContract();
render(
  <MockChromeContextProvider chrome={chrome}>
    <MyComponentThatReadsChrome />
  </MockChromeContextProvider>
);
```

The start mock supplies initial observable values, but not every setter updates its stream. For example, `setIsVisible` records calls without changing `getIsVisible$()`. Stub the observable when testing how a component reacts to visibility changes.

For code that runs the service lifecycle, use `chromeServiceMock.create()` and await its `start()`. If you only need the setup contract, `chromeServiceMock.createSetupContract()` supplies the sidebar mock without starting Chrome.

## Why this package is separate

Chrome renders `browser-components`, whose tests use these mocks. Moving them into `browser-internal` would make the implementation and components depend on each other, even though the reverse dependency is only for tests.

Keep the mocks dependent on the internal contract types and context providers. Importing the Chrome implementation or shell components here would create a TypeScript project reference cycle.
