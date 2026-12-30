# @kbn/core-user-activity-server

User Activity records who did what to which object in structured log events. It is separate from the [Kibana audit log](/docs/reference/kibana-audit-events.md).

User Activity is off by default. Set `user_activity.enabled: true` in `kibana.yml`. The `user_activity.event` logger uses `user_activity.appenders` (JSON on the console by default), not the appenders from `logging.root`. If an action is missing, check the [filters](/docs/reference/user-activity.md#filters).

The [service](src/user_activity_service.ts) adds request context from `AsyncLocalStorage` when available. In the [log schema](/docs/reference/user-activity.md#logs-schema), `object` becomes `kibana.object`, and each metadata bucket becomes `kibana.<bucket>`. Coordinate new buckets in [UserActivityKibanaMetadata](src/types.ts) with `@elastic/kibana-core`.

See the [instrumentation guide](/docs/extend/contributing/codebase/user-activity.md) for a `trackUserAction` example, what to record, and how to name actions and format messages. Update the guide when changing these conventions or the instrumentation contract.

## Changing the action registry

Both active and retired IDs live in the [action registry](src/user_activity_actions.ts).

- To add an action, include `description`, `ownerTeam`, `groupName` and `versionAddedAt` in its `userActivityActions` entry.
- To retire an action, move it to `removedUserActivityActions` and add `versionRemovedAt`.

After either change, update the expected counts in the [registry test](src/user_activity_actions.test.ts) and run `node scripts/generate user-activity-actions-docs` to refresh the published action list.
