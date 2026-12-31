# API stability: experimental to stable

The Fleet API is generally available since 8.8, but new public endpoints are added as `experimental` first. Without a process, experimental routes linger for many minors (see [elastic/ingest-dev#9850](https://github.com/elastic/ingest-dev/issues/9850)). This guide defines how a new API moves from experimental to stable.

## Summary

1. Add new public routes as `experimental`, with `since` set to the version they ship in.
2. In the same PR, create an issue to promote the route to stable, scheduled for the next minor.
3. Before promoting, get product approval that the feature is ready for GA.
4. Keep the feature's user-facing docs in sync with the API state, in both directions.

## 1. Add the route as experimental

Set `availability` in the route options passed to `.post()` (or `.get()`, `.put()`, `.delete()`), not in the options of `.addVersion()`:

```ts
router.versioned
  .post({
    path: AGENT_API_ROUTES.RESTART_PATTERN,
    // ...
    options: {
      tags: ['oas-tag:Elastic Agent actions'],
      availability: {
        since: '9.6.0',
        stability: 'experimental',
      },
    },
  })
  .addVersion(
    {
      version: API_VERSIONS.public.v1,
      // ...
    },
    handler
  );
```

The OAS generator turns this into `x-state: Experimental; added in 9.6.0` in [`oas_docs/output/kibana.yaml`](../../../../../../oas_docs/output/kibana.yaml) and `kibana.serverless.yaml`, so the API reference shows the route as experimental.

Notes:

- `since` is the first stack version that ships the route, not the version the PR was opened in. Update it if the PR slips to a later minor.
- New fields added to an existing stable route follow the same process: mark them as experimental in the schema description and track them in the promotion issue.
- Internal routes (`/internal/fleet/...`) are not part of the public API and do not need an `availability` block.

## 2. Create a promotion issue

When the PR adding the experimental route is opened, create a follow-up issue in [elastic/kibana](https://github.com/elastic/kibana/issues) to promote it to stable, and link it from the PR description. Schedule it for the next minor:

- Add the `Team:streams-ui` label and the version label of the next minor (for example `v9.7.0` if the route ships in 9.6.0).
- Add it to the team's planning board for that minor.

Suggested issue body:

```md
Promote the following Fleet routes from experimental to stable:

| Method | Path | Since |
|---|---|---|
| POST | `/api/fleet/agents/{agentId}/restart` | 9.6.0 |

Added in: <PR link>
Feature docs: <docs-content link>
Feature flag (if any): <flag name and cleanup issue>

- [ ] Product approval that the feature is ready for GA (link to comment)
- [ ] Request and response schemas are final, no breaking changes planned
- [ ] API integration tests cover the route
- [ ] OAS descriptions and examples are complete
- [ ] Feature flag removed or enabled by default everywhere (on-prem fallback `true`)
- [ ] Route switched to `stability: 'stable'` and OAS regenerated
- [ ] Feature docs updated to GA in the same release
```

If the feature is not ready by the scheduled minor, do not leave the issue open without a plan: move the version label to the next minor and comment why. If the API will not be promoted (for example it will be replaced or removed), close the issue with a link to the deprecation issue.

## 3. Get product approval

Do not promote an API to stable until the feature's Product Manager confirms that the feature is ready for GA. Promotion is a commitment: once stable, the API can only change in backward compatible ways, and breaking changes need a new API version and a deprecation period.

- Ask the PM on the promotion issue, and record their approval there (a comment is enough).
- Link the approval comment in the promotion PR description.
- If the PM wants to keep the feature in technical preview, move the issue to the next minor as described above.

Engineering readiness (stable schema, test coverage, complete OAS docs, flag cleanup) is still required, but is not enough on its own.

## 4. Promote the route

The promotion PR:

1. Changes `stability: 'experimental'` to `stability: 'stable'`. Keep `since` unchanged: it records when the route was added, not when it became stable.
2. Updates all aliases of the route together (for example deprecated path aliases registered for the same handler).
3. Regenerates the OAS bundles with `node scripts/capture_oas_snapshot` (see [`oas_docs/README.md`](../../../../../../oas_docs/README.md)), or lets CI commit the updated `oas_docs/bundle.json` and `bundle.serverless.json`.
4. Adds a `release_note:enhancement` label and a release note stating that the API is now generally available.
5. Is backported only if the target minor is still open. Do not promote in a patch release.

Promotion is independent of [feature flag](./feature_flags.md) cleanup, but a route gated by a flag that is off by default on-prem should not be stable: enable the flag fallback first, or in the same release.

## 5. Keep the feature docs in sync

The API state and the feature's user-facing docs (in [elastic/docs-content](https://github.com/elastic/docs-content), for example under `reference/fleet/`) must say the same thing:

- **Experimental API**: the feature docs mark the feature as technical preview, for example with `applies_to` set to `stack: preview 9.6` and `serverless: preview`. Docs that describe the API workflow link to the API reference, which shows the experimental state.
- **Stable API**: in the same release as the promotion, update `applies_to` to GA (for example `stack: preview 9.6, ga 9.7` and `serverless: ga`) and remove any technical preview notes.
- **UI and API ship together**: if the feature has a UI, the UI and the API move to GA in the same release. A GA feature must not rely on an experimental API, and an experimental feature must not be documented as GA.

Open the docs PR together with the promotion PR, link them to each other and to the promotion issue, and merge both for the same release.

## Periodic review

At the start of each minor, list the experimental public Fleet routes and check that each one has an open promotion issue scheduled for that minor or a later one:

```sh
grep -rn "stability: 'experimental'" x-pack/platform/plugins/shared/fleet/server/routes
```

Routes without an issue, or experimental for more than two minors, are raised in the team planning meeting.
