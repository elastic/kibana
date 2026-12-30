# @kbn/core-capabilities-browser

The browser [CapabilitiesService](src/capabilities_service.tsx) is private to Core. The package root has no public exports. The shared `Capabilities` type lives in `@kbn/core-capabilities-common`.

## Entry points

- `@kbn/core-capabilities-browser/internal`: `CapabilitiesService` and its `CapabilitiesStart` type.
- `@kbn/core-capabilities-browser/mocks`: `capabilitiesServiceMock` for tests.
