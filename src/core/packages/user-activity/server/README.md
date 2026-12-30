# @kbn/core-user-activity-server

Server plugins can record deliberate user actions during setup and start. Use an ID from the [action registry](src/user_activity_actions.ts).

```ts
core.userActivity.trackUserAction({
  message: 'User refreshed dashboard "Web traffic" (id: dash-123).',
  event: { action: 'dashboard_refresh', type: ['access'], outcome: 'success' },
  object: { id: 'dash-123', name: 'Web traffic', type: 'dashboard', tags: ['production'] },
  kibana: {
    dashboard: {
      panel_count: 12,
      refresh_interval: 60000,
    },
  },
});
```

The [service](src/user_activity_service.ts) adds request context from `AsyncLocalStorage` when available. `object` becomes `kibana.object`, and each metadata bucket becomes `kibana.<bucket>`. Coordinate new buckets in [UserActivityKibanaMetadata](src/types.ts) with `@elastic/kibana-core`.

For failures, set `event.outcome` to `failure` and supply ECS `error` fields. Omitted outcomes default to `unknown`. See [configuration and filters](/docs/reference/user-activity.md#configuration) and the [log schema](/docs/reference/user-activity.md#logs-schema).

## Changing the action registry

See the [user activity instrumentation guidelines](/docs/extend/contributing/codebase/user-activity.md) for what to record, naming conventions, approved verbs and message formatting. Update the guide when changing these conventions or the instrumentation contract.

- To add an action, include `description`, `ownerTeam`, `groupName` and `versionAddedAt` in its `userActivityActions` entry.
- To retire an action, move it to `removedUserActivityActions` and add `versionRemovedAt`.

After either change, update the expected counts in the [registry test](src/user_activity_actions.test.ts) and run `node scripts/generate user-activity-actions-docs` to refresh the published action list.
