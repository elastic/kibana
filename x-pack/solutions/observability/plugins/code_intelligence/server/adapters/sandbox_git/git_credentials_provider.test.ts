/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';

import {
  buildConnectorGitCredentials,
  ConnectorGitCredentialsProvider,
  deriveAuthorizationSecretValues,
  EMPTY_SANDBOX_GIT_CREDENTIALS,
  GIT_CREDENTIAL_CONNECTOR_HELPER,
  GitCredentialsError,
  REDACTED_PLACEHOLDER,
  redactSecrets,
  type ResolvedSandboxCredentials,
  type SandboxCredentialsActionsStart,
} from './git_credentials_provider';

const TOKEN = 'ghp_test_secret_token_value_0123456789';
const REFRESHED_TOKEN = 'gho_refreshed_oauth_token_9876543210';

const createLogger = (): jest.Mocked<Logger> =>
  ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    get: jest.fn(),
  } as unknown as jest.Mocked<Logger>);

const githubResolved = (token = TOKEN): ResolvedSandboxCredentials => ({
  connectorId: 'gh-private',
  actionTypeId: '.github',
  config: {
    serverUrl: 'https://api.githubcopilot.com/mcp/',
    selectedActions: ['_test'],
  },
  headers: {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
  },
  hosts: ['api.github.com', 'api.githubcopilot.com', 'github.com'],
});

const fakeRequest = {} as KibanaRequest;

describe('buildConnectorGitCredentials', () => {
  it('builds connector env, git credential helper config, secret bindings, allowed hosts, and secret values', () => {
    const credentials = buildConnectorGitCredentials(githubResolved());

    expect(credentials.env).toEqual({
      CONNECTOR_ID: 'gh-private',
      CONNECTOR_TYPE: '.github',
      CONNECTOR_CONFIG_SERVERURL: 'https://api.githubcopilot.com/mcp/',
      CONNECTOR_HEADER_ACCEPT: 'application/vnd.github+json',
      CONNECTOR_HEADER_AUTHORIZATION: `Bearer ${TOKEN}`,
      CI_GIT_CREDENTIAL_HELPER: '1',
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'credential.helper',
      GIT_CONFIG_VALUE_0: '',
      GIT_CONFIG_KEY_1: 'credential.helper',
      GIT_CONFIG_VALUE_1: GIT_CREDENTIAL_CONNECTOR_HELPER,
    });
    expect(credentials.env).not.toHaveProperty('CONNECTOR_CONFIG_SELECTEDACTIONS');
    expect(credentials.secretEnvKeys).toEqual([
      {
        key: 'CONNECTOR_HEADER_ACCEPT',
        allowed_hosts: ['api.github.com', 'api.githubcopilot.com', 'github.com'],
      },
      {
        key: 'CONNECTOR_HEADER_AUTHORIZATION',
        allowed_hosts: ['api.github.com', 'api.githubcopilot.com', 'github.com'],
      },
    ]);
    expect(credentials.allowedHosts).toEqual([
      'api.github.com',
      'api.githubcopilot.com',
      'github.com',
    ]);
    expect(credentials.secretValues).toContain(`Bearer ${TOKEN}`);
    expect(credentials.secretValues).toContain(TOKEN);
    expect(credentials.secretValues).toContain('application/vnd.github+json');
  });

  it('derives decoded Basic authorization credentials for redaction', () => {
    const encoded = Buffer.from('octocat:super-secret-pass').toString('base64');
    const derived = deriveAuthorizationSecretValues(`Basic ${encoded}`);

    expect(derived).toEqual(
      expect.arrayContaining([encoded, 'octocat:super-secret-pass', 'octocat', 'super-secret-pass'])
    );
  });

  it('fails closed when the connector declares no sandbox hosts', () => {
    expect(() => buildConnectorGitCredentials({ ...githubResolved(), hosts: [] })).toThrow(
      GitCredentialsError
    );
  });
});

describe('ConnectorGitCredentialsProvider', () => {
  it('allows public HTTPS remotes without calling Actions or enabling the credential helper', async () => {
    const getActionsClientWithRequest = jest.fn();
    const provider = new ConnectorGitCredentialsProvider({
      actions: { getActionsClientWithRequest },
      request: fakeRequest,
    });

    const credentials = await provider.credentialsFor({
      repository: 'elastic/public',
      remoteUrl: 'https://github.com/elastic/public.git',
    });

    expect(getActionsClientWithRequest).not.toHaveBeenCalled();
    expect(credentials).toEqual({
      env: {},
      secretEnvKeys: [],
      allowedHosts: ['github.com'],
      secretValues: [],
    });
    expect(credentials.env).not.toHaveProperty('CI_GIT_CREDENTIAL_HELPER');
    expect(credentials.env).not.toHaveProperty('GIT_CONFIG_COUNT');
  });

  it('returns empty credentials for non-HTTPS remotes without a connector', async () => {
    const provider = new ConnectorGitCredentialsProvider({
      request: fakeRequest,
    });

    await expect(
      provider.credentialsFor({
        repository: 'elastic/local',
        remoteUrl: 'file:///tmp/repo',
      })
    ).resolves.toEqual(EMPTY_SANDBOX_GIT_CREDENTIALS);
  });

  it('reuses one request-scoped Actions client and resolves fresh credentials per command', async () => {
    const getSandboxCredentials = jest
      .fn()
      .mockResolvedValueOnce(githubResolved(TOKEN))
      .mockResolvedValueOnce(githubResolved(REFRESHED_TOKEN));
    const getActionsClientWithRequest = jest.fn().mockResolvedValue({ getSandboxCredentials });
    const actions: SandboxCredentialsActionsStart = { getActionsClientWithRequest };
    const provider = new ConnectorGitCredentialsProvider({ actions, request: fakeRequest });
    const remote = {
      repository: 'elastic/eis-gateway',
      remoteUrl: 'https://github.com/elastic/eis-gateway.git',
      githubConnectorId: 'gh-private',
    };

    const first = await provider.credentialsFor(remote);
    const second = await provider.credentialsFor(remote);

    expect(getActionsClientWithRequest).toHaveBeenCalledTimes(1);
    expect(getActionsClientWithRequest).toHaveBeenCalledWith(fakeRequest);
    expect(getSandboxCredentials).toHaveBeenCalledTimes(2);
    expect(getSandboxCredentials).toHaveBeenNthCalledWith(1, { id: 'gh-private' });
    expect(getSandboxCredentials).toHaveBeenNthCalledWith(2, { id: 'gh-private' });
    expect(first.env.CONNECTOR_HEADER_AUTHORIZATION).toBe(`Bearer ${TOKEN}`);
    expect(second.env.CONNECTOR_HEADER_AUTHORIZATION).toBe(`Bearer ${REFRESHED_TOKEN}`);
  });

  it('retries client creation if an earlier getActionsClientWithRequest call failed', async () => {
    const getSandboxCredentials = jest.fn().mockResolvedValue(githubResolved());
    const getActionsClientWithRequest = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient error'))
      .mockResolvedValueOnce({ getSandboxCredentials });
    const provider = new ConnectorGitCredentialsProvider({
      actions: { getActionsClientWithRequest },
      request: fakeRequest,
    });
    const remote = {
      repository: 'elastic/eis-gateway',
      remoteUrl: 'https://github.com/elastic/eis-gateway.git',
      githubConnectorId: 'gh-private',
    };

    await expect(provider.credentialsFor(remote)).rejects.toThrow(GitCredentialsError);
    const recovered = await provider.credentialsFor(remote);
    expect(recovered.env.CONNECTOR_HEADER_AUTHORIZATION).toBe(`Bearer ${TOKEN}`);
    expect(getActionsClientWithRequest).toHaveBeenCalledTimes(2);
  });

  it('throws GitCredentialsError when Actions is unavailable', async () => {
    const provider = new ConnectorGitCredentialsProvider({ request: fakeRequest });

    await expect(
      provider.credentialsFor({
        repository: 'elastic/eis-gateway',
        remoteUrl: 'https://github.com/elastic/eis-gateway.git',
        githubConnectorId: 'gh-private',
      })
    ).rejects.toThrow(GitCredentialsError);
  });

  it('sanitizes connector resolution failures and never logs raw error messages', async () => {
    const log = createLogger();
    const getSandboxCredentials = jest
      .fn()
      .mockRejectedValue(new Error(`upstream rejected ${TOKEN}`));
    const provider = new ConnectorGitCredentialsProvider({
      actions: {
        getActionsClientWithRequest: jest.fn().mockResolvedValue({ getSandboxCredentials }),
      },
      request: fakeRequest,
      logger: log,
    });

    await expect(
      provider.credentialsFor({
        repository: 'elastic/eis-gateway',
        remoteUrl: 'https://github.com/elastic/eis-gateway.git',
        githubConnectorId: 'gh-private',
      })
    ).rejects.toThrow(GitCredentialsError);

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(TOKEN);
  });
});

describe('redactSecrets', () => {
  it('replaces plain, repeated, and overlapping secret occurrences while ignoring short values', () => {
    expect(redactSecrets(`fatal: auth failed for ${TOKEN} (${TOKEN})`, [TOKEN])).toBe(
      `fatal: auth failed for ${REDACTED_PLACEHOLDER} (${REDACTED_PLACEHOLDER})`
    );
    expect(redactSecrets('abcdefghijkl', ['abcdefgh', 'efghijkl'])).toBe(REDACTED_PLACEHOLDER);
    expect(redactSecrets('aaaaaaaaaaaaaaa', ['aaaaaaaa'])).toBe(REDACTED_PLACEHOLDER);
    expect(redactSecrets('short abc value', ['abc'])).toBe('short abc value');
  });
});
