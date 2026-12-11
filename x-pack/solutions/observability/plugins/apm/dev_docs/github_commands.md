### Useful Github Pull Request commands

The following commands can be executed by writing them as comments on a pull request:

- `@elasticmachine merge upstream`: Will merge the upstream (eg. `main`) into the branch. This is useful if a bug has been fixed upstream and the fix is necessary to pass CI checks
- `buildkite test this`: Re-run the tests. This is useful if a flaky test caused the build to fail
- `/oblt-deploy`: Deploys a Kibana instance for the pull request using the Observability test environments (Elasticians only). Add the `ci:project-deploy-observability` label first: a bot then comments with the available commands, and the deployment is removed when the pull request is closed or merged. See the [`deploy-my-kibana` workflow](../../../../../../.github/workflows/deploy-my-kibana.yml)
- `/flaky scoutConfig:<Playwright config path>:<number of runs>`: Runs the flaky test runner against a Scout config, for example `/flaky scoutConfig:x-pack/solutions/observability/plugins/apm/test/scout/ui/parallel.playwright.config.ts:30`. Use it to check that a new or changed test is stable. See [Run the Flaky Test Runner](../../../../../../docs/extend/testing/debugging.md) for the other ways to trigger it (Elasticians only)
- `/ci`: Triggers the CI manually. Useful for draft pull requests, which are not built automatically, when you only want CI to run at specific points. Adding the `ci:build-draft` label also makes CI build a draft. The triggers are defined in [`.buildkite/pull_requests.json`](../../../../../../.buildkite/pull_requests.json)

More commands are listed in the [Kibana CI documentation](../../../../../../docs/extend/contributing/ci-and-build/ci.md), together with the labels that change what CI runs. The ones most useful for APM changes are:

- `ci:project-deploy-observability`: Create or update a serverless Observability project on Elastic Cloud QA
- `ci:cloud-deploy`: Create or update a deployment on Elastic Cloud production
- `scout:run-all-tests`: Turn off Scout selective testing and run every Scout test
- `ci:build-storybooks`: Build and upload storybooks
