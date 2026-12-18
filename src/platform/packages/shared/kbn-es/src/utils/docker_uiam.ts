/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdir } from 'fs/promises';
import { fetch } from 'undici';
import { join } from 'path';
import {
  generateCosmosDBApiRequestHeaders,
  MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_AUTHORIZATION_CODES,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_CLIENTS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_ORGANIZATION_SERVICE_ACCOUNTS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_TOKEN_INVALIDATION,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS,
  MOCK_IDP_UIAM_COSMOS_DB_INTERNAL_URL,
  MOCK_IDP_UIAM_COSMOS_DB_NAME,
  MOCK_IDP_UIAM_COSMOS_DB_URL,
  MOCK_IDP_UIAM_SHARED_SECRET,
  MOCK_IDP_GATEWAY_SHARED_SECRET,
  MOCK_IDP_UIAM_OAUTH_SIGNING_SECRET,
  MOCK_IDP_UIAM_SIGNING_SECRET,
} from '@kbn/mock-idp-utils';
import type { ToolingLog } from '@kbn/tooling-log';
import chalk from 'chalk';
import execa from 'execa';
import { setTimeout as setTimeoutAsync } from 'timers/promises';
import { Agent } from 'undici';
import { REPO_ROOT } from '@kbn/repo-info';
import { CA_CERT_PATH, KBN_CERT_PATH, KBN_KEY_PATH } from '@kbn/dev-utils';
import {
  SERVERLESS_UIAM_ENTRYPOINT_PATH,
  SERVERLESS_UIAM_CERTIFICATE_BUNDLE_PATH,
  SERVERLESS_IDP_METADATA_PATH,
} from '../paths';
import { publishLoopbackPort } from './publish_loopback_port';
import { writeContainerLogsToFile } from './extract_and_archive_logs';

const COSMOS_DB_EMULATOR_DOCKER_REGISTRY = 'docker.elastic.co';
const COSMOS_DB_EMULATOR_DOCKER_REPO = `${COSMOS_DB_EMULATOR_DOCKER_REGISTRY}/kibana-ci/uiam-azure-cosmos-emulator`;

export const COSMOS_DB_EMULATOR_DEFAULT_IMAGE = `${COSMOS_DB_EMULATOR_DOCKER_REPO}:latest-verified`;

const UIAM_DOCKER_REGISTRY = 'docker.elastic.co';
const UIAM_DOCKER_PROMOTED_REPO = `${UIAM_DOCKER_REGISTRY}/kibana-ci/uiam`;

export const UIAM_DEFAULT_IMAGE = `${UIAM_DOCKER_PROMOTED_REPO}:latest-verified`;

const DOCKER_HEALTHCHECK_RETRIES = 30;
const CONTAINER_READY_CHECK_INTERVAL_MS = 2_000;
// Keep the outer waiter longer than Docker's health window (about 153s)
// so slow CI hosts don't fail while Docker still reports the container as starting.
const CONTAINER_STARTUP_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_CONTAINER_READY_CHECK_RETRIES = Math.ceil(
  CONTAINER_STARTUP_TIMEOUT_MS / CONTAINER_READY_CHECK_INTERVAL_MS
);

const ENV_DEFAULTS = {
  UIAM_COSMOS_DB_PORT: '8081',
  UIAM_COSMOS_DB_UI_PORT: '8082',
  UIAM_SERVICE_PORT: '8443',
  UIAM_OAUTH_SERVICE_PORT: '8444',
  UIAM_APP_LOGGING_LEVEL: 'INFO',
  UIAM_LOGGING_LEVEL: 'INFO',
};

const env = Object.fromEntries(
  Object.entries(ENV_DEFAULTS).map(([key, value]) => [key, String(process.env[key] || value)])
) as typeof ENV_DEFAULTS;

const SHARED_DOCKER_PARAMS = [
  'run',
  '--detach',
  '--interactive',
  '--tty',
  '--health-interval',
  '5s',
  '--health-timeout',
  '2s',
  '--health-retries',
  `${DOCKER_HEALTHCHECK_RETRIES}`,
  '--health-start-period',
  '3s',
];

/**
 * Quarkus logging shared by every UIAM service container, so the `uiam` and `uiam-oauth`
 * configurations cannot drift apart.
 *
 * `co.elastic.cloud.uiam` follows `UIAM_APP_LOGGING_LEVEL`, which defaults to INFO. The per-request
 * credential extractors are pinned back to `UIAM_LOGGING_LEVEL` so that raising the category to
 * DEBUG stays affordable: they log a stack trace on every inbound request, and on their own account
 * for more than 100MB of `docker logs` output on a heavy spec file. `ClientCertificateExtractor` was
 * replaced by `ClientSansExtractor` in elastic/uiam#2502; both are listed so a pinned older
 * `UIAM_DOCKER_IMAGE` stays quiet too.
 */
const UIAM_QUARKUS_LOGGING_PARAMS: readonly string[] = [
  '--env',
  `quarkus.log.category."co".level=${env.UIAM_LOGGING_LEVEL}`,
  '--env',
  `quarkus.log.category."io".level=${env.UIAM_LOGGING_LEVEL}`,
  '--env',
  `quarkus.log.category."org".level=${env.UIAM_LOGGING_LEVEL}`,
  '--env',
  `quarkus.log.category."co.elastic.cloud.uiam".level=${env.UIAM_APP_LOGGING_LEVEL}`,
  '--env',
  `quarkus.log.category."co.elastic.cloud.uiam.app.authentication.ClientCertificateExtractor".level=${env.UIAM_LOGGING_LEVEL}`,
  '--env',
  `quarkus.log.category."co.elastic.cloud.uiam.app.authentication.ClientSansExtractor".level=${env.UIAM_LOGGING_LEVEL}`,
  '--env',
  'quarkus.log.console.json.enabled=false',
  '--env',
  `quarkus.log.level=${env.UIAM_LOGGING_LEVEL}`,
];

export interface UiamContainer {
  name: string;
  image: string;
  params: string[];
  cmdParams: string[];
}

const UIAM_CONTAINER_NAME = 'uiam';

const UIAM_BASE_CONTAINERS: UiamContainer[] = [
  {
    name: 'uiam-cosmosdb',
    image: process.env.UIAM_COSMOSDB_DOCKER_IMAGE || COSMOS_DB_EMULATOR_DEFAULT_IMAGE,
    params: [
      '--net',
      'elastic',

      // Host-OOM guard. 1g OOMs startup: tdnf distro-sync overlaps the
      // pgcosmos/PostGIS install and the cgroup killer takes Postgres.
      '--memory',
      '1536m',
      '--memory-swap',
      '1536m',

      '--volume',
      `${SERVERLESS_UIAM_CERTIFICATE_BUNDLE_PATH}:/scripts/certs/uiam_cosmosdb.pfx:z`,

      ...publishLoopbackPort(env.UIAM_COSMOS_DB_PORT, 8081), // Cosmos DB gateway
      ...publishLoopbackPort(env.UIAM_COSMOS_DB_UI_PORT, 1234), // Cosmos DB emulator UI

      '--env',
      'AZURE_COSMOS_EMULATOR_PARTITION_COUNT=1',
      '--env',
      'AZURE_COSMOS_EMULATOR_ENABLE_DATA_PERSISTENCE=false',
      '--env',
      'GATEWAY_PUBLIC_ENDPOINT=uiam-cosmosdb',
      '--env',
      'CERT_PATH=/scripts/certs/uiam_cosmosdb.pfx',
      '--env',
      'LOG_LEVEL=error',

      '--health-cmd',
      `curl -sk http://127.0.0.1:8080/ready | grep -q '"overall": true' && [ "$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:8081/)" = "200" ]`,
    ],
    cmdParams: ['--protocol', 'https', '--port', '8081'],
  },
  {
    name: UIAM_CONTAINER_NAME,
    image: process.env.UIAM_DOCKER_IMAGE || UIAM_DEFAULT_IMAGE,
    params: [
      '--net',
      'elastic',

      // The Quarkus base image launches the JVM with `-XX:MaxRAMPercentage=80.0`
      // and no Xmx, so without an explicit cgroup limit the JVM reserves up to
      // 80% of the Docker VM's memory as heap (~6.4GB on the 8GB default).
      // Pair this with JAVA_OPTS_APPEND below to bound heap predictably.
      '--memory',
      '2g',
      '--memory-swap',
      '2g',

      '--volume',
      `${SERVERLESS_UIAM_ENTRYPOINT_PATH}:/opt/jboss/container/java/run/run-java-with-custom-ca.sh:z`,

      '--volume',
      `${SERVERLESS_UIAM_CERTIFICATE_BUNDLE_PATH}:/tmp/uiam_cosmosdb.pfx:z`,
      '--volume',
      `${CA_CERT_PATH}:/tmp/ca.crt:z`,
      '--volume',
      `${KBN_KEY_PATH}:/tmp/server.key:z`,
      '--volume',
      `${KBN_CERT_PATH}:/tmp/server.crt:z`,

      ...publishLoopbackPort(env.UIAM_SERVICE_PORT, 8443), // UIAM API port

      '--entrypoint',
      '/opt/jboss/container/java/run/run-java-with-custom-ca.sh',

      '--env',
      'JAVA_OPTS_APPEND=-Xms256m -Xmx1g',

      '--env',
      'uiam.apikey.convert.validation.endpoint.enabled=false',
      '--env',
      'quarkus.tls.https.key-store.pem.0.cert=/tmp/server.crt',
      '--env',
      'quarkus.tls.https.key-store.pem.0.key=/tmp/server.key',
      '--env',
      'quarkus.tls.https.trust-store.pem.certs=/tmp/ca.crt',

      '--env',
      'quarkus.tls.esclient.key-store.pem.0.cert=/tmp/server.crt',
      '--env',
      'quarkus.tls.esclient.key-store.pem.0.key=/tmp/server.key',

      '--env',
      'quarkus.http.ssl.certificate.key-store-provider=JKS',
      '--env',
      'quarkus.http.ssl.certificate.trust-store-provider=SUN',
      ...UIAM_QUARKUS_LOGGING_PARAMS,
      '--env',
      'quarkus.otel.sdk.disabled=true',
      '--env',
      'quarkus.profile=dev',
      '--env',
      'uiam.api_keys.decoder.prefixes=essu_dev',
      '--env',
      'uiam.api_keys.encoder.prefix=essu_dev',
      '--env',
      `uiam.cosmos.account.access_key=${MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY}`,
      '--env',
      `uiam.cosmos.account.endpoint=${MOCK_IDP_UIAM_COSMOS_DB_INTERNAL_URL}`,
      '--env',
      `uiam.cosmos.container.apikey=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}`,
      '--env',
      `uiam.cosmos.container.oauth_authorization_code=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_AUTHORIZATION_CODES}`,
      '--env',
      `uiam.cosmos.container.oauth_client=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_CLIENTS}`,
      '--env',
      `uiam.cosmos.container.oauth_app_connection=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}`,
      '--env',
      `uiam.cosmos.container.organization_service_account=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_ORGANIZATION_SERVICE_ACCOUNTS}`,
      '--env',
      'uiam.cosmos.organization_service_account.enabled=true',
      '--env',
      `uiam.cosmos.container.token_invalidation=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_TOKEN_INVALIDATION}`,
      '--env',
      `uiam.cosmos.container.users=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}`,
      '--env',
      `uiam.cosmos.database=${MOCK_IDP_UIAM_COSMOS_DB_NAME}`,
      '--env',
      'uiam.cosmos.gateway_connection_mode=true',
      '--env',
      `uiam.internal.shared.secrets=${MOCK_IDP_UIAM_SHARED_SECRET},${MOCK_IDP_GATEWAY_SHARED_SECRET}`,
      '--env',
      `uiam.tokens.jwt.signature.secrets=${MOCK_IDP_UIAM_SIGNING_SECRET}`,
      '--env',
      `uiam.tokens.jwt.signing.secret=${MOCK_IDP_UIAM_SIGNING_SECRET}`,
      '--env',
      `uiam.oauth.jwt.signature.secrets=${MOCK_IDP_UIAM_OAUTH_SIGNING_SECRET}`,
      '--env',
      `uiam.oauth.jwt.signing.secret=${MOCK_IDP_UIAM_OAUTH_SIGNING_SECRET}`,

      '--env',
      'uiam.tokens.jwt.verify.clock.skew=PT2S',

      '--env',
      'uiam.tokens.refresh.grace_period=PT3S',

      '--health-cmd',
      'timeout 1 bash -c "</dev/tcp/localhost/8080"',
    ],
    cmdParams: [],
  },
];

const UIAM_OAUTH_CONTAINER: UiamContainer = {
  name: 'uiam-oauth',
  image: process.env.UIAM_DOCKER_IMAGE || UIAM_DEFAULT_IMAGE,
  params: [
    '--net',
    'elastic',

    // See note on the `uiam` container memory limits above.
    '--memory',
    '2g',
    '--memory-swap',
    '2g',

    '--volume',
    `${SERVERLESS_UIAM_ENTRYPOINT_PATH}:/opt/jboss/container/java/run/run-java-with-custom-ca.sh:z`,

    '--volume',
    `${SERVERLESS_UIAM_CERTIFICATE_BUNDLE_PATH}:/tmp/uiam_cosmosdb.pfx:z`,
    '--volume',
    `${CA_CERT_PATH}:/tmp/ca.crt:z`,
    '--volume',
    `${KBN_KEY_PATH}:/tmp/server.key:z`,
    '--volume',
    `${KBN_CERT_PATH}:/tmp/server.crt:z`,

    ...publishLoopbackPort(env.UIAM_OAUTH_SERVICE_PORT, 8443), // UIAM OAuth HTTPS port

    '--entrypoint',
    '/opt/jboss/container/java/run/run-java-with-custom-ca.sh',

    '--env',
    'JAVA_OPTS_APPEND=-Xms256m -Xmx1g',

    '--env',
    'uiam.apikey.convert.validation.endpoint.enabled=false',
    '--env',
    'quarkus.tls.https.key-store.pem.0.cert=/tmp/server.crt',
    '--env',
    'quarkus.tls.https.key-store.pem.0.key=/tmp/server.key',
    '--env',
    'quarkus.tls.https.trust-store.pem.certs=/tmp/ca.crt',

    '--env',
    'quarkus.tls.esclient.key-store.pem.0.cert=/tmp/server.crt',
    '--env',
    'quarkus.tls.esclient.key-store.pem.0.key=/tmp/server.key',

    '--env',
    'quarkus.http.ssl.certificate.key-store-provider=JKS',
    '--env',
    'quarkus.http.ssl.certificate.trust-store-provider=SUN',
    ...UIAM_QUARKUS_LOGGING_PARAMS,
    '--env',
    'quarkus.otel.sdk.disabled=true',
    '--env',
    'quarkus.profile=dev',
    '--env',
    'uiam.api_keys.decoder.prefixes=essu_dev',
    '--env',
    'uiam.api_keys.encoder.prefix=essu_dev',
    '--env',
    `uiam.cosmos.account.access_key=${MOCK_IDP_UIAM_COSMOS_DB_ACCESS_KEY}`,
    '--env',
    `uiam.cosmos.account.endpoint=${MOCK_IDP_UIAM_COSMOS_DB_INTERNAL_URL}`,
    '--env',
    `uiam.cosmos.container.apikey=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}`,
    '--env',
    `uiam.cosmos.container.token_invalidation=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_TOKEN_INVALIDATION}`,
    '--env',
    `uiam.cosmos.container.users=${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}`,
    '--env',
    `uiam.cosmos.database=${MOCK_IDP_UIAM_COSMOS_DB_NAME}`,
    '--env',
    'uiam.cosmos.gateway_connection_mode=true',
    '--env',
    `uiam.internal.shared.secrets=${MOCK_IDP_UIAM_SHARED_SECRET},${MOCK_IDP_GATEWAY_SHARED_SECRET}`,
    '--env',
    `uiam.tokens.jwt.signature.secrets=${MOCK_IDP_UIAM_SIGNING_SECRET}`,
    '--env',
    `uiam.tokens.jwt.signing.secret=${MOCK_IDP_UIAM_SIGNING_SECRET}`,
    '--env',
    `uiam.oauth.jwt.signature.secrets=${MOCK_IDP_UIAM_OAUTH_SIGNING_SECRET}`,
    '--env',
    `uiam.oauth.jwt.signing.secret=${MOCK_IDP_UIAM_OAUTH_SIGNING_SECRET}`,

    '--env',
    'uiam.tokens.jwt.verify.clock.skew=PT2S',

    '--env',
    'UIAM_SERVICE_BOUNDARY=external',

    '--env',
    `uiam.oauth.base_url=https://localhost:${env.UIAM_OAUTH_SERVICE_PORT}`,
    '--env',
    `UIAM_OAUTH_BASE_URL=https://localhost:${env.UIAM_OAUTH_SERVICE_PORT}`,

    '--env',
    'uiam.tokens.refresh.grace_period=PT3S',

    '--volume',
    `${SERVERLESS_IDP_METADATA_PATH}:/tmp/mock-idp-metadata.xml:z`,
    '--env',
    'uiam.saml.idp.metadata=/tmp/mock-idp-metadata.xml',
    '--env',
    `uiam.saml.acs.url=https://localhost:${env.UIAM_OAUTH_SERVICE_PORT}/saml/consume`,

    '--health-cmd',
    'timeout 1 bash -c "</dev/tcp/localhost/8443"',
  ],
  cmdParams: [],
};

const TOKEN_EXPIRATION_PATTERN = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/;
const TOKEN_EXPIRATION_MIN_SECONDS = 60;

// UIAM exits on startup when the lifetime is out of range, which kbn-es would otherwise only
// report as a container that never became healthy, minutes later.
const assertTokenExpiration = (
  expiration: string,
  tokenType: 'ephemeral' | 'access',
  maxSeconds = Infinity
) => {
  const match = TOKEN_EXPIRATION_PATTERN.exec(expiration);
  const seconds = match
    ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)
    : 0;
  if (!Number.isFinite(seconds) || seconds < TOKEN_EXPIRATION_MIN_SECONDS || seconds > maxSeconds) {
    const expected =
      tokenType === 'ephemeral' ? 'from PT1M to PT72H, such as PT1M or PT90S' : 'of at least PT1M';
    throw new Error(
      `Invalid UIAM ${tokenType} token expiration [${expiration}]: expected an ISO-8601 duration ${expected}.`
    );
  }
};

// UIAM caps ephemeral token lifetimes at three days.
const assertEphemeralTokenExpiration = (expiration: string) =>
  assertTokenExpiration(expiration, 'ephemeral', 3 * 24 * 3600);

const assertAccessTokenExpiration = (expiration: string) =>
  assertTokenExpiration(expiration, 'access');

export interface GetUiamContainersOptions {
  /** Include the UIAM OAuth container. */
  includeOAuth?: boolean;
  /**
   * ISO-8601 lifetime of the ephemeral tokens UIAM issues, such as service account exchange
   * tokens. UIAM accepts PT1M to three days (PT72H) and defaults to three days, but rejects a token
   * that local Elasticsearch presents with its shared secret 5 minutes after issue
   * (`0xBF708D`). Lifetimes under PT5M make the token expire first (`0x7E0116`).
   */
  ephemeralTokenExpiration?: string;
  /** ISO-8601 session access-token lifetime, at least PT1M. UIAM defaults to PT1H. */
  accessTokenExpiration?: string;
}

/**
 * Returns the list of UIAM containers to run.
 */
export function getUiamContainers({
  includeOAuth = false,
  ephemeralTokenExpiration,
  accessTokenExpiration,
}: GetUiamContainersOptions = {}): UiamContainer[] {
  const containers = includeOAuth
    ? [...UIAM_BASE_CONTAINERS, UIAM_OAUTH_CONTAINER]
    : [...UIAM_BASE_CONTAINERS];
  // An empty lifetime is never valid, so treat it as unset. CLI parsers, such as `getopts`, use `''` for
  // string flags that aren't passed.
  if (!ephemeralTokenExpiration && !accessTokenExpiration) {
    return containers;
  }

  if (ephemeralTokenExpiration) {
    assertEphemeralTokenExpiration(ephemeralTokenExpiration);
  }

  if (accessTokenExpiration) {
    assertAccessTokenExpiration(accessTokenExpiration);
  }

  return containers.map((container) =>
    container.name === UIAM_CONTAINER_NAME
      ? {
          ...container,
          params: [
            ...container.params,
            ...(ephemeralTokenExpiration
              ? ['--env', `uiam.tokens.ephemeral.expiration=${ephemeralTokenExpiration}`]
              : []),
            ...(accessTokenExpiration
              ? ['--env', `uiam.tokens.access.expiration=${accessTokenExpiration}`]
              : []),
          ],
        }
      : container
  );
}

/** @deprecated Use {@link getUiamContainers} instead */
export const UIAM_CONTAINERS = UIAM_BASE_CONTAINERS;

/**
 * Run a single UIAM-related container.
 */
export async function runUiamContainer(log: ToolingLog, container: UiamContainer) {
  const dockerCommand = SHARED_DOCKER_PARAMS.concat(
    container.params,
    ['--name', container.name],
    container.image,
    container.cmdParams
  );
  log.info(chalk.bold(`Running "${container.name}" container…`));
  log.indent(4, () => log.info(chalk.dim(`docker ${dockerCommand.join(' ')}`)));

  const { stdout: containerId } = await execa('docker', dockerCommand);

  await waitForHealthy(log, container.name);

  log.indent(4, () =>
    log.info(`The "${container.name}" container is up and ready.
  Container Name: ${container.name}
  Container Id:   ${containerId}

  View logs:            ${chalk.bold(`docker logs -f ${container.name}`)}
  Shell access:         ${chalk.bold(`docker exec -it ${container.name} /bin/bash`)}
`)
  );

  return container.name;
}

export async function waitForHealthy(log: ToolingLog, name: string) {
  let isHealthy = false;
  let readyCheckRetries = 0;
  while (!isHealthy) {
    let currentStatus;
    try {
      const { stdout: statusRaw } = await execa('docker', [
        'inspect',
        '-f',
        '{{.State.Health.Status}}',
        name,
      ]);

      currentStatus = statusRaw.trim();
      if (currentStatus === 'healthy') {
        isHealthy = true;
        break;
      }
    } catch (err) {
      currentStatus = `error: ${err}`;
    }

    log.info(chalk.bold(`Waiting for "${name}" container (${currentStatus})…`));
    await setTimeoutAsync(CONTAINER_READY_CHECK_INTERVAL_MS);

    readyCheckRetries++;
    if (readyCheckRetries >= MAX_CONTAINER_READY_CHECK_RETRIES) {
      await tryExportLogs(name, log);
      throw new Error(
        `The "${name}" container failed to start within ${
          CONTAINER_STARTUP_TIMEOUT_MS / 1000
        } seconds. Last known status: ${currentStatus}. Check the logs with ${chalk.bold(
          `docker logs -f ${name}`
        )}`
      );
    }
  }
}

export async function initializeUiamContainers(log: ToolingLog) {
  const fetchDispatcher = new Agent({ connect: { rejectUnauthorized: false } });

  log.info(
    chalk.bold(
      `Initializing Cosmos DB (${MOCK_IDP_UIAM_COSMOS_DB_URL}/${MOCK_IDP_UIAM_COSMOS_DB_NAME})…`
    )
  );

  // 1. Create database.
  const dbRes = await fetch(`${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs`, {
    method: 'POST',
    headers: generateCosmosDBApiRequestHeaders('POST', 'dbs', ''),
    body: JSON.stringify({ id: MOCK_IDP_UIAM_COSMOS_DB_NAME }),
    dispatcher: fetchDispatcher,
  });

  if (dbRes.status === 201) {
    log.info(chalk.green(`✓ Database (${MOCK_IDP_UIAM_COSMOS_DB_NAME}) created successfully`));
  } else if (dbRes.status === 409) {
    log.info(chalk.yellow(`✓ Database (${MOCK_IDP_UIAM_COSMOS_DB_NAME}) already exists`));
  } else {
    throw new Error(
      `Failed to create database (${MOCK_IDP_UIAM_COSMOS_DB_NAME}): ${
        dbRes.status
      } ${await dbRes.text()}`
    );
  }

  // 2. Create collections.
  // Partition key paths must match the UIAM service's CosmosDB repository expectations.
  const collections: Array<{ id: string; partitionKeyPath: string }> = [
    { id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS, partitionKeyPath: '/id' },
    { id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS, partitionKeyPath: '/id' },
    { id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_TOKEN_INVALIDATION, partitionKeyPath: '/id' },
    {
      id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_CLIENTS,
      partitionKeyPath: '/creator_id',
    },
    {
      id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_AUTHORIZATION_CODES,
      partitionKeyPath: '/id',
    },
    {
      id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS,
      partitionKeyPath: '/client_id',
    },
    {
      id: MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_ORGANIZATION_SERVICE_ACCOUNTS,
      partitionKeyPath: '/id',
    },
  ];

  for (const collection of collections) {
    log.info(chalk.bold(`Creating a Cosmos DB collection (${collection.id})…`));

    const collectionRes = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls`,
      {
        method: 'POST',
        headers: generateCosmosDBApiRequestHeaders(
          'POST',
          'colls',
          `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}`
        ),
        body: JSON.stringify({
          id: collection.id,
          partitionKey: { paths: [collection.partitionKeyPath], kind: 'Hash' },
        }),
        dispatcher: fetchDispatcher,
      }
    );

    if (collectionRes.status === 201) {
      log.info(chalk.green(`✓ Collection (${collection.id}) created successfully`));
    } else if (collectionRes.status === 409) {
      log.info(chalk.yellow(`✓ Collection (${collection.id}) already exists`));
    } else {
      throw new Error(
        `Failed to create collection (${collection.id}): ${
          collectionRes.status
        } ${await collectionRes.text()}`
      );
    }
  }

  log.info(
    chalk.bold(
      `Cosmos DB (${MOCK_IDP_UIAM_COSMOS_DB_URL}/${MOCK_IDP_UIAM_COSMOS_DB_NAME}) has been successfully initialized.`
    )
  );
}

async function tryExportLogs(containerName: string, log: ToolingLog): Promise<void> {
  const targetPath = join(REPO_ROOT, '.es', 'uiam_docker_error.log');
  try {
    await mkdir(join(REPO_ROOT, '.es'), {
      recursive: true,
    });
    await writeContainerLogsToFile(containerName, targetPath);
    log.info(`Exported logs for container ${containerName} to ${targetPath}`);
  } catch (err) {
    log.error(`Failed to export logs for container ${containerName}: ${err.shortMessage ?? err}`);
  }
}
