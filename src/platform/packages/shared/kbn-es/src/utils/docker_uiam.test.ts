/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ToolingLog } from '@kbn/tooling-log';
import {
  getUiamContainers,
  initializeUiamContainers,
  runUiamContainer,
  UIAM_CONTAINERS,
} from './docker_uiam';

// Pin the published loopback addresses, which otherwise follow the host's IPv6 support.
jest.mock('./has_ipv6_loopback', () => ({ hasIpv6Loopback: () => true }));

jest.mock('timers/promises', () => ({
  setTimeout: jest.fn(() => Promise.resolve()),
}));

jest.mock('execa');
const execa = jest.requireMock('execa');

// Mock undici
jest.mock('undici', () => {
  const actualUndici = jest.requireActual('undici');
  return {
    ...actualUndici,
    fetch: jest.fn(),
    Agent: jest.fn(),
  };
});

jest.mock('@kbn/dev-utils', () => {
  return {
    CA_CERT_PATH: '/some/path/ca.crt',
    KBN_CERT_PATH: '/some/path/kibana.crt',
    KBN_KEY_PATH: '/some/path/kibana.key',
  };
});

// Import undici after mocking to get the mocked exports
import * as undici from 'undici';
const mockUndiciFetch = jest.mocked(undici.fetch);
const mockUndiciAgent = jest.mocked(undici.Agent);

jest.mock('../paths', () => ({
  SERVERLESS_UIAM_ENTRYPOINT_PATH: '/some_path/run_java_with_custom_ca.sh',
  SERVERLESS_UIAM_CERTIFICATE_BUNDLE_PATH: '/some_path/uiam_cosmosdb.pfx',
  SERVERLESS_IDP_METADATA_PATH: '/some_path/mock-idp-metadata.xml',
}));

// `tryExportLogs` archives the container logs on a startup failure; keep that off the real disk.
jest.mock('fs/promises', () => ({
  mkdir: jest.fn(),
  open: jest.fn(),
}));
const Fsp = jest.requireMock('fs/promises');

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date(Date.UTC(2000, 0, 1)));
  jest.resetAllMocks();

  Fsp.mkdir.mockResolvedValue(undefined);
  Fsp.open.mockResolvedValue({ fd: 1, close: jest.fn() });
});

describe('#getUiamContainers()', () => {
  const ephemeralExpirationParam = (container: { params: string[] }) =>
    container.params.find((param) => param.startsWith('uiam.tokens.ephemeral.expiration='));

  test('leaves the ephemeral token lifetime to UIAM by default', () => {
    expect(getUiamContainers({ includeOAuth: true }).map(ephemeralExpirationParam)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test('treats empty token lifetimes as unset', () => {
    expect(
      getUiamContainers({
        includeOAuth: true,
        ephemeralTokenExpiration: '',
        accessTokenExpiration: '',
      })
    ).toEqual(getUiamContainers({ includeOAuth: true }));
    expect(
      getUiamContainers({ ephemeralTokenExpiration: '', accessTokenExpiration: 'PT1M' })[1].params
    ).toEqual(getUiamContainers({ accessTokenExpiration: 'PT1M' })[1].params);
  });

  test('sets the ephemeral token lifetime on the UIAM container only', () => {
    const containers = getUiamContainers({ includeOAuth: true, ephemeralTokenExpiration: 'PT1M' });

    expect(containers.map(({ name }) => name)).toEqual(['uiam-cosmosdb', 'uiam', 'uiam-oauth']);
    expect(containers.map(ephemeralExpirationParam)).toEqual([
      undefined,
      'uiam.tokens.ephemeral.expiration=PT1M',
      undefined,
    ]);
    expect(containers[1].params.slice(-2)).toEqual([
      '--env',
      'uiam.tokens.ephemeral.expiration=PT1M',
    ]);
  });

  test.each(['PT1M', 'PT90S', 'PT2M30S', 'PT5M', 'PT0H1M', 'PT10M', 'PT1H', 'PT72H'])(
    'accepts %s',
    (expiration) => {
      expect(() => getUiamContainers({ ephemeralTokenExpiration: expiration })).not.toThrow();
    }
  );

  test.each(['PT', 'PT0S', 'PT30S', 'PT72H0M1S', 'PT73H', 'P1D', '60'])(
    'rejects %s',
    (expiration) => {
      expect(() => getUiamContainers({ ephemeralTokenExpiration: expiration })).toThrow(
        `Invalid UIAM ephemeral token expiration [${expiration}]: expected an ISO-8601 duration from PT1M to PT72H, such as PT1M or PT90S.`
      );
    }
  );

  test('does not change the shared container definitions', () => {
    getUiamContainers({ ephemeralTokenExpiration: 'PT1M' });

    expect(UIAM_CONTAINERS.map(ephemeralExpirationParam)).toEqual([undefined, undefined]);
  });

  test('configures short session access tokens only on the main UIAM container', () => {
    const containers = getUiamContainers({ includeOAuth: true, accessTokenExpiration: 'PT1M' });
    expect(
      containers.map((container) =>
        container.params.find((param) => param.startsWith('uiam.tokens.access.expiration='))
      )
    ).toEqual([undefined, 'uiam.tokens.access.expiration=PT1M', undefined]);
    expect(getUiamContainers()[1].params).not.toContain('uiam.tokens.access.expiration=PT1M');
  });

  test.each(['PT1M', 'PT60S', 'PT90S', 'PT2M30S', 'PT5M', 'PT10M', 'PT1H', 'PT1H2M3S'])(
    'accepts session token lifetime %s',
    (accessTokenExpiration) => {
      expect(() => getUiamContainers({ accessTokenExpiration })).not.toThrow();
    }
  );

  test.each(['PT', 'PT10S', 'PT0M', 'PT0H0M59S', 'PT-1M', 'PT1.5M', 'P1D', 'bad', '1m'])(
    'rejects unsupported session token lifetime %s before starting containers',
    (accessTokenExpiration) => {
      expect(() => getUiamContainers({ accessTokenExpiration })).toThrow(
        'expected an ISO-8601 duration of at least PT1M'
      );
    }
  );

  test('validates both token lifetimes without sharing their upper bounds', () => {
    expect(() =>
      getUiamContainers({ ephemeralTokenExpiration: 'PT5M', accessTokenExpiration: 'PT1H' })
    ).not.toThrow();
    expect(() =>
      getUiamContainers({ ephemeralTokenExpiration: 'PT73H', accessTokenExpiration: 'PT1M' })
    ).toThrow('Invalid UIAM ephemeral token expiration');
    expect(() =>
      getUiamContainers({ ephemeralTokenExpiration: 'PT1M', accessTokenExpiration: 'PT59S' })
    ).toThrow('Invalid UIAM access token expiration');
  });
});

describe(`#runUiamContainer()`, () => {
  test('should be able to run UIAM containers', async () => {
    const [cosmosDbContainer, uiamContainer] = UIAM_CONTAINERS;

    // 1. Check Cosmos DB container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${cosmosDbContainer.name}` })
      .mockResolvedValueOnce({ stdout: ` healthy ` });

    await expect(runUiamContainer(new ToolingLog(), cosmosDbContainer)).resolves.toEqual(
      cosmosDbContainer.name
    );

    expect(execa.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "docker",
          Array [
            "run",
            "--detach",
            "--interactive",
            "--tty",
            "--health-interval",
            "5s",
            "--health-timeout",
            "2s",
            "--health-retries",
            "30",
            "--health-start-period",
            "3s",
            "--net",
            "elastic",
            "--memory",
            "1536m",
            "--memory-swap",
            "1536m",
            "--volume",
            "/some_path/uiam_cosmosdb.pfx:/scripts/certs/uiam_cosmosdb.pfx:z",
            "-p",
            "127.0.0.1:8081:8081",
            "-p",
            "[::1]:8081:8081",
            "-p",
            "127.0.0.1:8082:1234",
            "-p",
            "[::1]:8082:1234",
            "--env",
            "AZURE_COSMOS_EMULATOR_PARTITION_COUNT=1",
            "--env",
            "AZURE_COSMOS_EMULATOR_ENABLE_DATA_PERSISTENCE=false",
            "--env",
            "GATEWAY_PUBLIC_ENDPOINT=uiam-cosmosdb",
            "--env",
            "CERT_PATH=/scripts/certs/uiam_cosmosdb.pfx",
            "--env",
            "LOG_LEVEL=error",
            "--health-cmd",
            "curl -sk http://127.0.0.1:8080/ready | grep -q '\\"overall\\": true' && [ \\"$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:8081/)\\" = \\"200\\" ]",
            "--name",
            "uiam-cosmosdb",
            "docker.elastic.co/kibana-ci/uiam-azure-cosmos-emulator:latest-verified",
            "--protocol",
            "https",
            "--port",
            "8081",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam-cosmosdb",
          ],
        ],
      ]
    `);

    execa.mockClear();

    // 2. Check UIAM container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${uiamContainer.name}` })
      .mockResolvedValueOnce({ stdout: ` healthy ` });

    await expect(runUiamContainer(new ToolingLog(), uiamContainer)).resolves.toEqual(
      uiamContainer.name
    );

    expect(execa.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "docker",
          Array [
            "run",
            "--detach",
            "--interactive",
            "--tty",
            "--health-interval",
            "5s",
            "--health-timeout",
            "2s",
            "--health-retries",
            "30",
            "--health-start-period",
            "3s",
            "--net",
            "elastic",
            "--memory",
            "2g",
            "--memory-swap",
            "2g",
            "--volume",
            "/some_path/run_java_with_custom_ca.sh:/opt/jboss/container/java/run/run-java-with-custom-ca.sh:z",
            "--volume",
            "/some_path/uiam_cosmosdb.pfx:/tmp/uiam_cosmosdb.pfx:z",
            "--volume",
            "/some/path/ca.crt:/tmp/ca.crt:z",
            "--volume",
            "/some/path/kibana.key:/tmp/server.key:z",
            "--volume",
            "/some/path/kibana.crt:/tmp/server.crt:z",
            "-p",
            "127.0.0.1:8443:8443",
            "-p",
            "[::1]:8443:8443",
            "--entrypoint",
            "/opt/jboss/container/java/run/run-java-with-custom-ca.sh",
            "--env",
            "JAVA_OPTS_APPEND=-Xms256m -Xmx1g",
            "--env",
            "uiam.apikey.convert.validation.endpoint.enabled=false",
            "--env",
            "quarkus.tls.https.key-store.pem.0.cert=/tmp/server.crt",
            "--env",
            "quarkus.tls.https.key-store.pem.0.key=/tmp/server.key",
            "--env",
            "quarkus.tls.https.trust-store.pem.certs=/tmp/ca.crt",
            "--env",
            "quarkus.tls.esclient.key-store.pem.0.cert=/tmp/server.crt",
            "--env",
            "quarkus.tls.esclient.key-store.pem.0.key=/tmp/server.key",
            "--env",
            "quarkus.http.ssl.certificate.key-store-provider=JKS",
            "--env",
            "quarkus.http.ssl.certificate.trust-store-provider=SUN",
            "--env",
            "quarkus.log.category.\\"co\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"io\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"org\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam.app.authentication.ClientCertificateExtractor\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam.app.authentication.ClientSansExtractor\\".level=INFO",
            "--env",
            "quarkus.log.console.json.enabled=false",
            "--env",
            "quarkus.log.level=INFO",
            "--env",
            "quarkus.otel.sdk.disabled=true",
            "--env",
            "quarkus.profile=dev",
            "--env",
            "uiam.api_keys.decoder.prefixes=essu_dev",
            "--env",
            "uiam.api_keys.encoder.prefix=essu_dev",
            "--env",
            "uiam.cosmos.account.access_key=C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==",
            "--env",
            "uiam.cosmos.account.endpoint=https://uiam-cosmosdb:8081",
            "--env",
            "uiam.cosmos.container.apikey=api-keys",
            "--env",
            "uiam.cosmos.container.oauth_authorization_code=oauth-authorization-codes",
            "--env",
            "uiam.cosmos.container.oauth_client=oauth-clients",
            "--env",
            "uiam.cosmos.container.oauth_app_connection=oauth-app-connections",
            "--env",
            "uiam.cosmos.container.organization_service_account=organization-service-accounts",
            "--env",
            "uiam.cosmos.organization_service_account.enabled=true",
            "--env",
            "uiam.cosmos.container.token_invalidation=token-invalidation",
            "--env",
            "uiam.cosmos.container.users=users",
            "--env",
            "uiam.cosmos.database=uiam-db",
            "--env",
            "uiam.cosmos.gateway_connection_mode=true",
            "--env",
            "uiam.internal.shared.secrets=Dw7eRt5yU2iO9pL3aS4dF6gH8jK0lZ1xC2vB3nM4qW5=,3KyUueOHfXAbZbcxM/sL7nfyUFOgX7u8ONBKHbz2AqI=",
            "--env",
            "uiam.tokens.jwt.signature.secrets=MnpT2a582F/LiRbocLHLnSF2SYElqTUdmQvBpVn+51Q=",
            "--env",
            "uiam.tokens.jwt.signing.secret=MnpT2a582F/LiRbocLHLnSF2SYElqTUdmQvBpVn+51Q=",
            "--env",
            "uiam.oauth.jwt.signature.secrets=Rp4KzWmYvL8nXsT2cBqF6dUhJoE0gN5aI3HwPyCjOlZ=",
            "--env",
            "uiam.oauth.jwt.signing.secret=Rp4KzWmYvL8nXsT2cBqF6dUhJoE0gN5aI3HwPyCjOlZ=",
            "--env",
            "uiam.tokens.jwt.verify.clock.skew=PT2S",
            "--env",
            "uiam.tokens.refresh.grace_period=PT3S",
            "--health-cmd",
            "timeout 1 bash -c \\"</dev/tcp/localhost/8080\\"",
            "--name",
            "uiam",
            "docker.elastic.co/kibana-ci/uiam:latest-verified",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam",
          ],
        ],
      ]
    `);
  });

  test('should be able to run the UIAM OAuth container', async () => {
    const [, , oauthContainer] = getUiamContainers({ includeOAuth: true });

    execa
      .mockResolvedValueOnce({ stdout: `name-${oauthContainer.name}` })
      .mockResolvedValueOnce({ stdout: ` healthy ` });

    await expect(runUiamContainer(new ToolingLog(), oauthContainer)).resolves.toEqual(
      oauthContainer.name
    );

    expect(execa.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "docker",
          Array [
            "run",
            "--detach",
            "--interactive",
            "--tty",
            "--health-interval",
            "5s",
            "--health-timeout",
            "2s",
            "--health-retries",
            "30",
            "--health-start-period",
            "3s",
            "--net",
            "elastic",
            "--memory",
            "2g",
            "--memory-swap",
            "2g",
            "--volume",
            "/some_path/run_java_with_custom_ca.sh:/opt/jboss/container/java/run/run-java-with-custom-ca.sh:z",
            "--volume",
            "/some_path/uiam_cosmosdb.pfx:/tmp/uiam_cosmosdb.pfx:z",
            "--volume",
            "/some/path/ca.crt:/tmp/ca.crt:z",
            "--volume",
            "/some/path/kibana.key:/tmp/server.key:z",
            "--volume",
            "/some/path/kibana.crt:/tmp/server.crt:z",
            "-p",
            "127.0.0.1:8444:8443",
            "-p",
            "[::1]:8444:8443",
            "--entrypoint",
            "/opt/jboss/container/java/run/run-java-with-custom-ca.sh",
            "--env",
            "JAVA_OPTS_APPEND=-Xms256m -Xmx1g",
            "--env",
            "uiam.apikey.convert.validation.endpoint.enabled=false",
            "--env",
            "quarkus.tls.https.key-store.pem.0.cert=/tmp/server.crt",
            "--env",
            "quarkus.tls.https.key-store.pem.0.key=/tmp/server.key",
            "--env",
            "quarkus.tls.https.trust-store.pem.certs=/tmp/ca.crt",
            "--env",
            "quarkus.tls.esclient.key-store.pem.0.cert=/tmp/server.crt",
            "--env",
            "quarkus.tls.esclient.key-store.pem.0.key=/tmp/server.key",
            "--env",
            "quarkus.http.ssl.certificate.key-store-provider=JKS",
            "--env",
            "quarkus.http.ssl.certificate.trust-store-provider=SUN",
            "--env",
            "quarkus.log.category.\\"co\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"io\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"org\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam.app.authentication.ClientCertificateExtractor\\".level=INFO",
            "--env",
            "quarkus.log.category.\\"co.elastic.cloud.uiam.app.authentication.ClientSansExtractor\\".level=INFO",
            "--env",
            "quarkus.log.console.json.enabled=false",
            "--env",
            "quarkus.log.level=INFO",
            "--env",
            "quarkus.otel.sdk.disabled=true",
            "--env",
            "quarkus.profile=dev",
            "--env",
            "uiam.api_keys.decoder.prefixes=essu_dev",
            "--env",
            "uiam.api_keys.encoder.prefix=essu_dev",
            "--env",
            "uiam.cosmos.account.access_key=C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==",
            "--env",
            "uiam.cosmos.account.endpoint=https://uiam-cosmosdb:8081",
            "--env",
            "uiam.cosmos.container.apikey=api-keys",
            "--env",
            "uiam.cosmos.container.token_invalidation=token-invalidation",
            "--env",
            "uiam.cosmos.container.users=users",
            "--env",
            "uiam.cosmos.database=uiam-db",
            "--env",
            "uiam.cosmos.gateway_connection_mode=true",
            "--env",
            "uiam.internal.shared.secrets=Dw7eRt5yU2iO9pL3aS4dF6gH8jK0lZ1xC2vB3nM4qW5=,3KyUueOHfXAbZbcxM/sL7nfyUFOgX7u8ONBKHbz2AqI=",
            "--env",
            "uiam.tokens.jwt.signature.secrets=MnpT2a582F/LiRbocLHLnSF2SYElqTUdmQvBpVn+51Q=",
            "--env",
            "uiam.tokens.jwt.signing.secret=MnpT2a582F/LiRbocLHLnSF2SYElqTUdmQvBpVn+51Q=",
            "--env",
            "uiam.oauth.jwt.signature.secrets=Rp4KzWmYvL8nXsT2cBqF6dUhJoE0gN5aI3HwPyCjOlZ=",
            "--env",
            "uiam.oauth.jwt.signing.secret=Rp4KzWmYvL8nXsT2cBqF6dUhJoE0gN5aI3HwPyCjOlZ=",
            "--env",
            "uiam.tokens.jwt.verify.clock.skew=PT2S",
            "--env",
            "UIAM_SERVICE_BOUNDARY=external",
            "--env",
            "uiam.oauth.base_url=https://localhost:8444",
            "--env",
            "UIAM_OAUTH_BASE_URL=https://localhost:8444",
            "--env",
            "uiam.tokens.refresh.grace_period=PT3S",
            "--volume",
            "/some_path/mock-idp-metadata.xml:/tmp/mock-idp-metadata.xml:z",
            "--env",
            "uiam.saml.idp.metadata=/tmp/mock-idp-metadata.xml",
            "--env",
            "uiam.saml.acs.url=https://localhost:8444/saml/consume",
            "--health-cmd",
            "timeout 1 bash -c \\"</dev/tcp/localhost/8443\\"",
            "--name",
            "uiam-oauth",
            "docker.elastic.co/kibana-ci/uiam:latest-verified",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam-oauth",
          ],
        ],
      ]
    `);
  });

  test('wait for the container to become healthy', async () => {
    const [cosmosDbContainer, uiamContainer] = UIAM_CONTAINERS;

    // 1. Check Cosmos DB container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${cosmosDbContainer.name}` })
      .mockResolvedValueOnce({ stdout: ` running ` })
      .mockResolvedValueOnce({ stdout: ` running ` })
      .mockResolvedValueOnce({ stdout: ` healthy ` });

    await expect(runUiamContainer(new ToolingLog(), cosmosDbContainer)).resolves.toEqual(
      cosmosDbContainer.name
    );

    // Skip the first call to `docker run` as we checked it in the previous test.
    expect(execa.mock.calls.slice(1)).toMatchInlineSnapshot(`
      Array [
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam-cosmosdb",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam-cosmosdb",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam-cosmosdb",
          ],
        ],
      ]
    `);

    execa.mockClear();

    // 2. Check UIAM container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${uiamContainer.name}` })
      .mockResolvedValueOnce({ stdout: ` running ` })
      .mockResolvedValueOnce({ stdout: ` running ` })
      .mockResolvedValueOnce({ stdout: ` healthy ` });

    await expect(runUiamContainer(new ToolingLog(), uiamContainer)).resolves.toEqual(
      uiamContainer.name
    );

    // Skip the first call to `docker run` as we checked it in the previous test.
    expect(execa.mock.calls.slice(1)).toMatchInlineSnapshot(`
      Array [
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam",
          ],
        ],
        Array [
          "docker",
          Array [
            "inspect",
            "-f",
            "{{.State.Health.Status}}",
            "uiam",
          ],
        ],
      ]
    `);
  });

  test('fails if container never becomes healthy', async () => {
    const [cosmosDbContainer, uiamContainer] = UIAM_CONTAINERS;

    // 1. Check Cosmos DB container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${cosmosDbContainer.name}` })
      .mockResolvedValue({ stdout: ` running ` });

    await expect(
      runUiamContainer(new ToolingLog(), cosmosDbContainer)
    ).rejects.toMatchInlineSnapshot(
      `[Error: The "uiam-cosmosdb" container failed to start within 180 seconds. Last known status: running. Check the logs with [1mdocker logs -f uiam-cosmosdb[22m]`
    );

    // Skip the first call to `docker run` as we checked it in the previous test.
    expect(execa.mock.calls.slice(1)).toHaveLength(91);

    execa.mockClear();

    // 2. Check UIAM container.
    execa
      .mockResolvedValueOnce({ stdout: `name-${uiamContainer.name}` })
      .mockResolvedValue({ stdout: ` running ` });

    await expect(runUiamContainer(new ToolingLog(), uiamContainer)).rejects.toMatchInlineSnapshot(
      `[Error: The "uiam" container failed to start within 180 seconds. Last known status: running. Check the logs with [1mdocker logs -f uiam[22m]`
    );

    // Skip the first call to `docker run` as we checked it in the previous test.
    expect(execa.mock.calls.slice(1)).toHaveLength(91);
  });
});

describe('#initializeUiamContainers', () => {
  const AGENT_MOCK = {
    name: "I'm the danger. I'm the one who knocks.",
    dispatch: jest.fn(),
  };

  beforeEach(() => {
    mockUndiciAgent.mockImplementation(() => AGENT_MOCK as any);
  });

  test('should be able to initialize UIAM containers if Cosmos DB database does not exist', async () => {
    mockUndiciFetch.mockResolvedValue({ ok: true, status: 201 } as any);

    const promise = initializeUiamContainers(new ToolingLog());
    await jest.runAllTimersAsync();
    await promise;

    expect(mockUndiciAgent).toHaveBeenCalledTimes(1);
    expect(mockUndiciAgent).toHaveBeenCalledWith({ connect: { rejectUnauthorized: false } });

    expect(mockUndiciFetch).toHaveBeenCalledTimes(8);
    expect(mockUndiciFetch.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "https://localhost:8081/dbs",
          Object {
            "body": "{\\"id\\":\\"uiam-db\\"}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3DbM52wXmcRTqB2rJbuj54HlpDmbiqQInCcPcBfryJHd0%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"users\\",\\"partitionKey\\":{\\"paths\\":[\\"/id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"api-keys\\",\\"partitionKey\\":{\\"paths\\":[\\"/id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"token-invalidation\\",\\"partitionKey\\":{\\"paths\\":[\\"/id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"oauth-clients\\",\\"partitionKey\\":{\\"paths\\":[\\"/creator_id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"oauth-authorization-codes\\",\\"partitionKey\\":{\\"paths\\":[\\"/id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"oauth-app-connections\\",\\"partitionKey\\":{\\"paths\\":[\\"/client_id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
        Array [
          "https://localhost:8081/dbs/uiam-db/colls",
          Object {
            "body": "{\\"id\\":\\"organization-service-accounts\\",\\"partitionKey\\":{\\"paths\\":[\\"/id\\"],\\"kind\\":\\"Hash\\"}}",
            "dispatcher": Object {
              "dispatch": [MockFunction],
              "name": "I'm the danger. I'm the one who knocks.",
            },
            "headers": Object {
              "Authorization": "type%3Dmaster%26ver%3D1.0%26sig%3Djxrkp7JRqa5BKBelNeJSwradPgHYz2aTrP8%2Bce0zMQY%3D",
              "Content-Type": "application/json",
              "x-ms-date": "Sat, 01 Jan 2000 00:00:00 GMT",
              "x-ms-version": "2018-12-31",
            },
            "method": "POST",
          },
        ],
      ]
    `);
  });

  test('should be able to initialize UIAM containers if Cosmos DB database and collections exist', async () => {
    mockUndiciFetch.mockResolvedValue({ ok: false, status: 409 } as any);

    await initializeUiamContainers(new ToolingLog());

    expect(mockUndiciAgent).toHaveBeenCalledTimes(1);
    expect(mockUndiciAgent).toHaveBeenCalledWith({ connect: { rejectUnauthorized: false } });

    expect(mockUndiciFetch).toHaveBeenCalledTimes(8);
  });

  test('fails if cannot create database', async () => {
    mockUndiciFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.resolve('Some server error'),
    } as any);

    await expect(initializeUiamContainers(new ToolingLog())).rejects.toMatchInlineSnapshot(
      `[Error: Failed to create database (uiam-db): 500 Some server error]`
    );

    expect(mockUndiciAgent).toHaveBeenCalledTimes(1);
    expect(mockUndiciAgent).toHaveBeenCalledWith({ connect: { rejectUnauthorized: false } });

    expect(mockUndiciFetch).toHaveBeenCalledTimes(1);
  });

  test('fails if cannot create collection', async () => {
    mockUndiciFetch.mockResolvedValueOnce({ ok: true, status: 201 } as any).mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: () => Promise.resolve('Some server error'),
    } as any);

    await expect(initializeUiamContainers(new ToolingLog())).rejects.toMatchInlineSnapshot(
      `[Error: Failed to create collection (users): 500 Some server error]`
    );

    expect(mockUndiciAgent).toHaveBeenCalledTimes(1);
    expect(mockUndiciAgent).toHaveBeenCalledWith({ connect: { rejectUnauthorized: false } });

    expect(mockUndiciFetch).toHaveBeenCalledTimes(2);
  });
});
