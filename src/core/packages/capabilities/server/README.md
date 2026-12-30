# @kbn/core-capabilities-server

Server plugins register capability providers and switchers during setup. See the [service contracts](src/contracts.ts) for how to resolve capabilities at start.

## Entry points

- `@kbn/core-capabilities-server`: Setup, start, provider, switcher and options types.
- `@kbn/core-capabilities-server/internal`: The [CapabilitiesService](src/capabilities_service.ts) implementation.
- `@kbn/core-capabilities-server/mocks`: `capabilitiesServiceMock` for tests.
