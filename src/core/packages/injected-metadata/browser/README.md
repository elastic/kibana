# @kbn/core-injected-metadata-browser

Injected metadata is the snapshot of server state that browser Core needs to start. [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) builds it for each page request. The [HTML template](/src/core/packages/rendering/server-internal/src/views/template.tsx) embeds it as JSON in the `data` attribute of `kbn-injected-metadata`, so every field must be safe to send to the browser.

[Bootstrap](/src/core/packages/root/browser-internal/src/kbn_bootstrap.ts) reads the JSON before Core setup so it can load translations. [InjectedMetadataService](src/injected_metadata_service.ts) then deep-freezes the snapshot. Setup and start read the same values; changing the DOM won't update them.

When adding a field, update the [shared shape](../common-internal/src/types.ts) and populate the field during server rendering. Add the accessor to the [browser contract](src/types.ts), the service and the [service mock](src/injected_metadata_service.mock.ts).

This service has no public contract. Plugins should read from the service that owns the value, such as [Custom Branding](/src/core/packages/custom-branding/browser/README.md).

Core imports the service and its types from [`@kbn/core-injected-metadata-browser/internal`](internal.ts). Tests can import `injectedMetadataServiceMock` from [`@kbn/core-injected-metadata-browser/mocks`](mocks.ts).
