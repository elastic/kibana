/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The shared sandbox account of local Kibanas, minted on the eval sandbox cluster. */
export const LOCAL_DEV_SANDBOX_USERNAME = 'kibana-local-dev';

/** The default superusers of a local stack, tried in turn when `--kibana-auth` is not passed. */
export const DEFAULT_KIBANA_AUTH = ['elastic:changeme', 'elastic_serverless:changeme'] as const;

/**
 * The organization of a local Serverless project with UIAM, which the admin session must name. Must
 * match `MOCK_IDP_UIAM_ORGANIZATION_ID` in `@kbn/mock-idp-utils`, which `kibana --dev --serverless`
 * configures; that package is private to the platform group.
 */
export const LOCAL_SERVERLESS_UIAM_ORGANIZATION_ID = 'org1234567890';

/** The eval sandbox-api, which local Kibanas share with the eval runs. */
export const EVAL_SANDBOX_HOST = 'eval-sandbox-api.elastic-observability-ocp.elastic.dev';
export const EVAL_SANDBOX_PORT = 9090;

/**
 * Dev Vault secret names, under `secret/kibana-issues/dev/kbn-evals/`. `nightshift-local-dev` holds
 * only the `sandbox` block; the ORCA key is read from `nightshift`, the suite's own secret, whose
 * `nightshiftOrcaEs` block the evals own and rotate.
 */
export const LOCAL_DEV_VAULT_SECRET = 'nightshift-local-dev';
export const ORCA_VAULT_SECRET = 'nightshift';

/** The same id and name as the eval's ORCA connector, since ORCA questions name the connector. */
export const ORCA_CONNECTOR_ID = 'orcabench-es';
export const ORCA_CONNECTOR_NAME = 'orcabench_es';
export const ORCA_INDEX_PATTERNS = [
  'logs-orcabench.otel-*',
  'traces-orcabench.otel-*',
  'metrics-orcabench.otel-*',
] as const;

/**
 * The custom context the ORCA evals give their space (`ORCA_CUSTOM_CONTEXT` in the
 * nightshift-investigations eval suite), so local runs see the same pointer to the demo's source.
 * Kept here because plugin code must not depend on the eval suite.
 */
const ORCA_DEMO_COMMIT = 'fc77a6cbc0bf36ff52f21e4d59fa7b8a0f5d6733';
export const ORCA_SOURCE_CODE_CONTEXT = `Source code: the system is the OpenTelemetry Astronomy Shop demo, and its source is public: github.com/open-telemetry/opentelemetry-demo at commit ${ORCA_DEMO_COMMIT} (blobless clone in the sandbox with \`git clone --filter=blob:none\`, then \`git checkout ${ORCA_DEMO_COMMIT}\`; find files with \`git ls-tree\`/\`git grep\`, don't guess paths).`;

/** Sandbox egress the source code context needs: cloning the demo from GitHub. */
export const ORCA_SANDBOX_ALLOWED_HOSTS: readonly string[] = ['github.com'];

/** The Relay dev image (elastic/relay-service): the API, the worker and a Slack stub in one container. */
export const RELAY_DEV_IMAGE = 'docker.elastic.co/cloud-ci/k8s-arch/relay-dev:latest';
export const RELAY_DEV_CONTAINER_NAME = 'nightshift-relay-dev';
export const RELAY_DEV_URL = 'http://localhost:3000';
/** The mock UIAM service of a local Serverless project, as the Relay container reaches it. */
export const RELAY_DEV_UIAM_URL = 'https://host.docker.internal:8443';
/** Nightshift is an observability app; the Relay's UIAM certificate must be that project type's. */
export const RELAY_UIAM_PROJECT_TYPE = 'observability';
/**
 * The project the Relay's stand-in for the ingress proxy names in UIAM mode. It must be the one in
 * the EIDENT SAN of Kibana's UIAM certificate: `MOCK_IDP_UIAM_PROJECT_ID` in `@kbn/mock-idp-utils`,
 * which is private to the platform group.
 */
export const RELAY_DEV_UIAM_PROJECT_ID = 'abcdef12345678901234567890123456';
/** How the Relay container reaches the Kibana on the host. */
export const RELAY_DEV_HOST_NAME = 'host.docker.internal';
export const RELAY_DEV_SLACK_STUB_URL = 'http://localhost:3100';
/** The workspace the Slack stub installs. */
export const SLACK_STUB_TENANT_KEY = 'T0STUB';
/** The channel the Slack stub ships with, which the setup binds. */
export const SLACK_STUB_CHANNEL_NAME = 'general';

export const MANAGED_BLOCK_START = '# >>> nightshift local-dev (managed by setup_local_dev.js) >>>';
export const MANAGED_BLOCK_END = '# <<< nightshift local-dev (managed by setup_local_dev.js) <<<';

/**
 * River sessions hold no real credential. Kibana calls sandbox-api at its real host through the River
 * daemon's HTTPS proxy (`grpc_proxy`), trusting the proxy's CA, and River's control plane attaches
 * the real sandbox-api key and substitutes the ORCA key for its placeholder on the way out. The
 * address must match what River's `RIVER_SANDBOX_API_ADDRESS` lists.
 */
/** Placeholders River replaces. Neither grants anything inside the session. */
export const RIVER_SANDBOX_API_KEY_PLACEHOLDER = 'river-relay';
export const RIVER_ORCA_KEY_PLACEHOLDER = 'river-secret:orca-es';
/** The ORCA cluster, for River mode, which cannot read the evals secret that names it. */
export const ORCA_URL = 'https://nightshift-orca.es.us-west2.gcp.elastic-cloud.com:443';
