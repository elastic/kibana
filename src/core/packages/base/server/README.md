# @kbn/core-base-server

Core uses this private package to initialize server services. It has no public root exports.

## Entry points

- `@kbn/core-base-server/internal`: Service and context types, configuration helpers, `CriticalError`, the state-action machine driver and the virtual clock.
- `@kbn/core-base-server/mocks`: `mockCoreContext` for tests.

See [State-action machines in Kibana Core](./src/state_action_machine.md) for how to write a machine using `run`.
