# Ingest Hub

Cross-solution onboarding page for adding data sources and integrations. Gated behind the `ingestHub.enabled` feature flag.

Ingest Hub is part of the Fleet plugin. Its code lives in `public/ingest_hub`, `common/ingest_hub` and `server/ingest_hub`, and its Scout suites in `test/scout/ui/tests/ingest_hub` (helpers in `test/scout/ui/fixtures/ingest_hub`). Fleet registers the `ingestHub` (`/app/ingest-hub`) and `onboarding` (`/app/onboarding`) apps during `setup`.

Other plugins register ingest flows during `start` via `fleet.ingestHub.registerIngestFlow`, which renders onboarding tiles grouped by category. `fleet.ingestHub.navigationAvailable$` reports whether the Ingest Hub navigation entry should be shown.

## Feature flags

| Flag | Default | Effect |
| --- | --- | --- |
| `ingestHub.enabled` | `false` | Shows the Ingest Hub app. |
| `ingestHub.onboardingEnabled` | `false` | Enables the onboarding app and routes under `/app/onboarding`. |
| `fleet.awsIdentityFederationEnabled` | `true` | Fleet kill switch. When off, the AWS onboarding flow offers only access keys for managed integrations. |
