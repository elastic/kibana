# Session credential recovery tests

This suite tests session renewal through scoped Elasticsearch clients and API-key grants.
It covers concurrent calls, late failures from cached clients, repeated expiry, and external credentials
with a session cookie. Serverless tests cover native Elasticsearch grants and direct UIAM grants.

The `session_credentials` server configuration uses a 15-second Elasticsearch token lifetime on stateful
deployments. On serverless, the tests create short initial UIAM sessions and set
`esServerlessOptions.uiamAccessTokenExpiration` to `PT1M` for renewed access tokens. The configuration
loads the general Security `test_endpoints` plugin. Its authentication routes exercise credential
recovery and Task Manager grants within the same incoming request.

The suite also tests the profile IDs that Kibana caches for Basic credentials and Stack API keys
(`es_profile_ids.spec.ts`, stateful only). `getCurrentProfileId` uses a cached ID again without a
new activation, and `getCurrent` always activates the profile. Resolving a profile ID is not
authentication: a cached ID still names its user after the password changes or the key is
invalidated, while Kibana rejects that credential over HTTP. The `test_endpoints` route
`/test_endpoints/user_profile/fake_request_profile_id` resolves the ID on a fake request, the way a
background task does.

These tests require local control of token lifetimes and do not run against Cloud deployments.

```bash
node scripts/scout run-tests --arch stateful --domain classic --config x-pack/platform/plugins/shared/security/test/scout_session_credentials/api/playwright.config.ts
node scripts/scout run-tests --arch serverless --domain search --config x-pack/platform/plugins/shared/security/test/scout_session_credentials/api/playwright.config.ts
```
