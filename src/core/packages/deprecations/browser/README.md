# @kbn/core-deprecations-browser

[Upgrade Assistant](/x-pack/platform/plugins/private/upgrade_assistant/public/application/components/kibana_deprecations/kibana_deprecations.tsx) uses `coreStart.deprecations` to show what needs attention before an upgrade. The [browser client](src/deprecations_client.ts) fetches `GET /api/deprecations/` even for `getDeprecations(domainId)`: it filters the [server's results](/src/core/packages/deprecations/server-internal/README.md) locally.

## Fixing an issue vs. acknowledging it

`isDeprecationResolvable` checks for an automatic fix (`correctiveActions.api`). `resolveDeprecation` calls that API, adding `deprecationDetails.domainId` to the body unless `omitContextFromBody` is set.

A deprecated API call can also be **marked as resolved** even when `isDeprecationResolvable` returns `false`. With `mark_as_resolved_api`, the client acknowledges the outstanding call count. It doesn't change the caller, so new calls can make the warning reappear. If neither action exists, show the manual steps.

## Entry points

- `@kbn/core-deprecations-browser`: public types for the browser service and resolution response.
- `@kbn/core-deprecations-browser/internal`: Core implementation.
- `@kbn/core-deprecations-browser/mocks`: [`deprecationsServiceMock`](mocks.ts).
