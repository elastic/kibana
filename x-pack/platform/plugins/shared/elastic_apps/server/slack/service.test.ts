/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { RelayRequestError } from '@kbn/actions-plugin/server';
import { createAgentNotFoundError, createAgentUnavailableError } from '@kbn/agent-builder-common';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import {
  ELASTIC_APPS_SLACK_CONNECTOR_ID,
  RELAY_APP_CONNECTION_SO_TYPE,
  RELAY_APP_CONNECTION_STATUS,
} from '@kbn/elastic-apps-common';
import type { ElasticAppsProvider, ElasticAppsServer } from '../types';
import { SlackAppService } from './service';
import { AppUnavailableError } from '../lib/errors';
import { RELAY_APP_CONNECTION_SO_ID, type RelayAppConnectionAttributes } from './saved_object';

const request = {} as unknown as KibanaRequest;

// Shared across tests via `createHarness`'s injected `relayClient`, reset in `beforeEach`.
const startInstall = jest.fn();
const fetchClaim = jest.fn();
const cancelInstall = jest.fn();
const unbind = jest.fn();
const getAgent = jest.fn();
const getRegistry = jest.fn();

jest.mock('@kbn/core-http-server-utils', () => ({
  kibanaRequestFactory: jest.fn((rawRequest) => rawRequest),
}));

const providerApiKey: ElasticAppsProvider['apiKey'] = {
  name: 'nightshift-relay-agent-builder',
  metadata: { managed: true, managed_by: 'nightshift-relay', type: 'agent_builder_converse' },
  kibana_role_descriptors: { nightshift_relay_agent_builder: { elasticsearch: {}, kibana: [] } },
};

interface HarnessOptions {
  hasProvider?: boolean;
  providerEnabled?: boolean;
  providerGated?: boolean;
  /** Whether `server.relayClient` (provided by the Actions plugin) exists. */
  hasRelayClient?: boolean;
  /** `xpack.actions.relay.uiam.enabled`. Defaults to off, which keeps the API-key install. */
  uiamEnabled?: boolean;
  isServerless?: boolean;
  serviceAccountsEnabled?: boolean;
  /** Whether the provider lists the assistant ahead of the investigation agent. */
  assistantEnabled?: boolean;
  relayRoleExists?: boolean;
}

function createHarness({
  hasProvider = true,
  providerEnabled = true,
  providerGated = true,
  hasRelayClient = true,
  uiamEnabled = false,
  isServerless = false,
  serviceAccountsEnabled = false,
  assistantEnabled = false,
  relayRoleExists = true,
}: HarnessOptions = {}) {
  const soClient = {
    get: jest
      .fn()
      .mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(RELAY_APP_CONNECTION_SO_TYPE)
      ),
    create: jest.fn().mockImplementation(async (_type, attributes) => ({
      id: RELAY_APP_CONNECTION_SO_ID,
      attributes,
    })),
    delete: jest.fn().mockResolvedValue({}),
  };
  const grantAsInternalUser = jest.fn();
  const invalidateAsInternalUser = jest.fn().mockResolvedValue({});
  const isEnabled = jest.fn().mockResolvedValue(providerEnabled);
  const provider: ElasticAppsProvider = {
    solution: 'observability',
    privileges: { read: 'read', manage: 'manage', configure: 'configure' },
    ...(providerGated ? { isEnabled } : {}),
    getAgentIds: () =>
      assistantEnabled
        ? ['nightshift.assistant', 'nightshift.investigation']
        : ['nightshift.investigation'],
    serviceAccount: { namePrefix: 'nightshift-relay-agent-builder', roles: ['_nightshift_agent'] },
    apiKey: providerApiKey,
  };
  const logger = {
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    get: jest.fn(),
  } as unknown as Logger;
  (logger.get as jest.Mock).mockReturnValue(logger);

  const getLicense = jest.fn().mockResolvedValue({ type: 'platinum' });
  const createServiceAccount = jest.fn();
  const deleteServiceAccount = jest.fn().mockResolvedValue({ deleted: true, warnings: [] });
  const serviceAccountsIsEnabled = jest.fn().mockReturnValue(serviceAccountsEnabled);
  const queryRole = jest
    .fn()
    .mockResolvedValue({ roles: relayRoleExists ? [{ name: '_nightshift_agent' }] : [] });

  // Mutated in place like the actions plugin's own array, so `getRegisteredTenantKey` sees what the
  // service just did. The `isDynamic` handling mirrors the plugin: registration is refused for any
  // id already present, while unregistration only removes connectors this app registered.
  const inMemoryConnectors: Array<{
    id: string;
    secrets?: Record<string, string>;
    isDynamic?: boolean;
  }> = [];
  const registerDynamicConnector = jest.fn(
    (connector: { id: string; secrets?: Record<string, string> }) => {
      if (inMemoryConnectors.some(({ id }) => id === connector.id)) {
        return false;
      }
      inMemoryConnectors.push({ ...connector, isDynamic: true });
      return true;
    }
  );
  const unregisterDynamicConnector = jest.fn((connectorId: string) => {
    const index = inMemoryConnectors.findIndex(
      ({ id, isDynamic }) => id === connectorId && isDynamic === true
    );
    if (index === -1) {
      return false;
    }
    inMemoryConnectors.splice(index, 1);
    return true;
  });

  const server = {
    logger,
    config: {},
    agentBuilder: { agents: { getRegistry } },
    provider: hasProvider ? provider : undefined,
    kibanaVersion: '9.2.0',
    isServerless,
    actions: { registerDynamicConnector, unregisterDynamicConnector, inMemoryConnectors },
    relayClient: hasRelayClient
      ? { startInstall, fetchClaim, cancelInstall, unbind, uiamEnabled }
      : undefined,
    core: {
      savedObjects: { getScopedClient: jest.fn().mockReturnValue(soClient) },
      elasticsearch: {
        client: { asScoped: jest.fn(() => ({ asCurrentUser: { security: { queryRole } } })) },
      },
      http: { basePath: { publicBaseUrl: 'https://kibana.test' }, getServerInfo: jest.fn() },
      security: {
        serviceAccounts: {
          isEnabled: serviceAccountsIsEnabled,
          create: createServiceAccount,
          delete: deleteServiceAccount,
        },
      },
    },
    licensing: { getLicense },
    security: {
      authc: {
        apiKeys: { grantAsInternalUser, invalidateAsInternalUser },
        getCurrentUser: jest.fn().mockReturnValue({ username: 'admin' }),
      },
    },
  } as unknown as ElasticAppsServer;

  return {
    server,
    soClient,
    logger,
    grantAsInternalUser,
    invalidateAsInternalUser,
    createServiceAccount,
    deleteServiceAccount,
    queryRole,
    isEnabled,
    inMemoryConnectors,
    registerDynamicConnector,
    unregisterDynamicConnector,
  };
}

describe('SlackAppService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cancelInstall.mockReset().mockResolvedValue(undefined);
    getAgent.mockRejectedValue(createAgentNotFoundError({ agentId: 'nightshift.investigation' }));
    getRegistry.mockResolvedValue({ get: getAgent });
  });

  describe('connect', () => {
    it.each([
      ['the provider is disabled', { providerEnabled: false }],
      ['no provider is registered', { hasProvider: false }],
    ])('throws when %s', async (_, options) => {
      const { server } = createHarness(options);
      await expect(new SlackAppService(server).connect(request)).rejects.toBeInstanceOf(
        AppUnavailableError
      );
    });

    it('throws when the relay client is not configured', async () => {
      const { server } = createHarness({ hasRelayClient: false });
      await expect(new SlackAppService(server).connect(request)).rejects.toBeInstanceOf(
        AppUnavailableError
      );
    });

    it('mints a scoped API key, supplies it as the deployment token, and writes the in-progress binding with the fixed SO id', async () => {
      const { server, soClient, grantAsInternalUser } = createHarness();
      grantAsInternalUser.mockResolvedValue({ id: 'key-1', name: 'k', api_key: 'secret' });
      startInstall.mockResolvedValue({
        authorize_url: 'https://slack/oauth',
        claim_id: 'claim-1',
      });

      const result = await new SlackAppService(server).connect(request);

      expect(grantAsInternalUser).toHaveBeenCalledWith(request, providerApiKey);
      // The minted key is the caller-supplied credential; no relay-minted
      // secret exists anywhere in the exchange.
      expect(startInstall).toHaveBeenCalledWith({
        kibana_api_key: Buffer.from('key-1:secret').toString('base64'),
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
        created_by_user_key: 'admin',
      });
      // Written to the fixed SO id with overwrite.
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
          tenantKey: null,
          surface: 'slack',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toEqual({ authorizeUrl: 'https://slack/oauth' });
    });

    describe('agent_id', () => {
      const connectWithKey = async ({ assistantEnabled = true } = {}) => {
        const harness = createHarness({ assistantEnabled });
        harness.grantAsInternalUser.mockResolvedValue({
          id: 'key-1',
          name: 'k',
          api_key: 'secret',
        });
        startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'c' });
        await new SlackAppService(harness.server).connect(request);
        return harness;
      };

      it('declares nightshift.assistant when the minted key sees it available in the default space', async () => {
        getAgent.mockResolvedValue({ id: 'nightshift.assistant' });

        await connectWithKey();

        // Relay turns hit `kibana_url` without a space prefix, so the lookup is pinned to the
        // default space and authenticated as the key Relay will present.
        expect(getRegistry).toHaveBeenCalledWith({
          request: {
            headers: {
              authorization: `ApiKey ${Buffer.from('key-1:secret').toString('base64')}`,
            },
            path: '/',
            spaceId: 'default',
          },
        });
        expect(getAgent).toHaveBeenCalledTimes(1);
        expect(getAgent).toHaveBeenCalledWith('nightshift.assistant');
        expect(startInstall).toHaveBeenCalledWith(
          expect.objectContaining({ agent_id: 'nightshift.assistant' })
        );
      });

      it.each([
        ['not installed', createAgentNotFoundError({ agentId: 'nightshift.assistant' })],
        ['unavailable', createAgentUnavailableError({ agentId: 'nightshift.assistant' })],
      ])(
        'falls back to nightshift.investigation when the assistant is %s',
        async (_reason, assistantError) => {
          getAgent.mockImplementation(async (agentId: string) => {
            if (agentId === 'nightshift.assistant') {
              throw assistantError;
            }
            return { id: agentId };
          });

          const { logger } = await connectWithKey();

          expect(getAgent.mock.calls).toEqual([
            ['nightshift.assistant'],
            ['nightshift.investigation'],
          ]);
          expect(startInstall).toHaveBeenCalledWith(
            expect.objectContaining({ agent_id: 'nightshift.investigation' })
          );
          expect(logger.warn).not.toHaveBeenCalled();
        }
      );

      // A persisted assistant has no availability gate once the sandbox is disabled.
      it('skips nightshift.assistant when it is disabled, even if a persisted copy exists', async () => {
        getAgent.mockImplementation(async (agentId: string) => ({ id: agentId }));

        await connectWithKey({ assistantEnabled: false });

        expect(getAgent.mock.calls).toEqual([['nightshift.investigation']]);
        expect(startInstall).toHaveBeenCalledWith(
          expect.objectContaining({ agent_id: 'nightshift.investigation' })
        );
      });

      it('omits agent_id when no Nightshift agent is installed in the default space', async () => {
        const { logger } = await connectWithKey();

        expect(startInstall.mock.calls[0][0]).not.toHaveProperty('agent_id');
        expect(logger.warn).not.toHaveBeenCalled();
      });

      // Runs through `get` would be rejected by the agent's availability gate (e.g. Nightshift
      // disabled or its inference endpoint missing), so Relay turns would fail the same way.
      it('omits agent_id when the agents exist but are unavailable', async () => {
        getAgent.mockRejectedValue(
          createAgentUnavailableError({ agentId: 'nightshift.investigation' })
        );

        const { logger } = await connectWithKey();

        expect(startInstall.mock.calls[0][0]).not.toHaveProperty('agent_id');
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it('omits agent_id and still installs when the agent lookup fails', async () => {
        getRegistry.mockRejectedValue(new Error('registry unavailable'));

        const { logger } = await connectWithKey();

        expect(startInstall).toHaveBeenCalledTimes(1);
        expect(startInstall.mock.calls[0][0]).not.toHaveProperty('agent_id');
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('registry unavailable'));
      });
    });

    it('invalidates the minted key if the Relay install fails', async () => {
      const { server, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
      grantAsInternalUser.mockResolvedValue({ id: 'key-1', name: 'k', api_key: 'secret' });
      startInstall.mockRejectedValue(new Error('relay down'));

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow('relay down');
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
    });

    it('invalidates the previous key after a successful reconnect', async () => {
      const { server, soClient, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
      // An existing connection is found via readConnection.
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'old-key',
          tenantKey: 'tenant-A',
          surface: 'slack',
        },
      });
      grantAsInternalUser.mockResolvedValue({ id: 'new-key', name: 'k', api_key: 'secret' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'claim-2' });

      await new SlackAppService(server).connect(request);

      // The old key is invalidated after the new install succeeds.
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['old-key'] });
      // The new in-progress state is written to the same fixed SO id.
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({ apiKeyId: 'new-key', claimId: 'claim-2' }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    it('records the full name of the connecting user instead of an opaque username', async () => {
      const { server, soClient, grantAsInternalUser } = createHarness();
      jest.mocked(server.security.authc.getCurrentUser).mockReturnValue(
        mockAuthenticatedUser({
          username: '12345',
          full_name: 'Test User',
          email: 't@example.com',
        })
      );
      grantAsInternalUser.mockResolvedValue({ id: 'new-key', name: 'k', api_key: 'secret' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'claim-2' });

      await new SlackAppService(server).connect(request);

      expect(startInstall).toHaveBeenCalledWith(
        expect.objectContaining({ created_by_user_key: '12345' })
      );
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({ createdBy: 'Test User' }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    // Regression: invalidating the old key up front (before startInstall) would
    // brick an already-working connection if the reconnect failed, since the SO is
    // never rewritten on failure. The old key must only be invalidated after the
    // new install succeeds.
    it('leaves an existing connection untouched when a reconnect attempt fails', async () => {
      const { server, soClient, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'old-key',
          surface: 'slack',
        },
      });
      grantAsInternalUser.mockResolvedValue({ id: 'new-key', name: 'k', api_key: 'secret' });
      startInstall.mockRejectedValue(new Error('relay down'));

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow('relay down');

      // Only the newly-minted (unused) key is invalidated; the existing
      // connection's key and record are left alone.
      expect(invalidateAsInternalUser).toHaveBeenCalledTimes(1);
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['new-key'] });
      expect(invalidateAsInternalUser).not.toHaveBeenCalledWith({ ids: ['old-key'] });
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('revokes a leftover service account after a successful API-key reconnect', async () => {
      const {
        server,
        soClient,
        invalidateAsInternalUser,
        deleteServiceAccount,
        grantAsInternalUser,
      } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'old-key',
          serviceAccountId: 'sa-leftover',
          tenantKey: 'tenant-A',
          surface: 'slack',
        },
      });
      grantAsInternalUser.mockResolvedValue({ id: 'new-key', name: 'k', api_key: 'secret' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'claim-2' });

      await new SlackAppService(server).connect(request);

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['old-key'] });
      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-leftover', { force: true });
      expect(deleteServiceAccount.mock.invocationCallOrder[0]).toBeGreaterThan(
        startInstall.mock.invocationCallOrder[0]
      );
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          apiKeyId: 'new-key',
          serviceAccountId: null,
          claimId: 'claim-2',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    it('sends only the service-account id when Relay UIAM is enabled', async () => {
      const { server, soClient, grantAsInternalUser, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      createServiceAccount.mockResolvedValue({
        id: 'sa-1',
        token: 'essu_raw-token-must-not-leak',
      });
      startInstall.mockResolvedValue({
        authorize_url: 'https://slack/oauth',
        claim_id: 'claim-1',
      });

      const result = await new SlackAppService(server).connect(request);

      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(createServiceAccount).toHaveBeenCalledWith(request, {
        name: expect.stringMatching(
          /^nightshift-relay-agent-builder-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        ),
        roles: ['_nightshift_agent'],
        platformAssumers: ['relay'],
      });
      expect(startInstall).toHaveBeenCalledWith({
        uiam_service_account_id: 'sa-1',
        kibana_url: 'https://kibana.test',
        kibana_version: '9.2.0',
        license_info: 'platinum',
        created_by_user_key: 'admin',
        agent_id: 'nightshift.investigation',
      });
      expect(getRegistry).not.toHaveBeenCalled();
      expect(JSON.stringify(startInstall.mock.calls)).not.toContain('essu_raw-token-must-not-leak');
      expect(JSON.stringify(startInstall.mock.calls)).not.toContain('kibana_api_key');
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: null,
          serviceAccountId: 'sa-1',
          claimId: 'claim-1',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toEqual({ authorizeUrl: 'https://slack/oauth' });
    });

    it('declares nightshift.assistant with Relay UIAM when the assistant is enabled', async () => {
      const { server, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
        assistantEnabled: true,
      });
      createServiceAccount.mockResolvedValue({ id: 'sa-1', token: 'essu_token' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'c' });

      await new SlackAppService(server).connect(request);

      expect(startInstall).toHaveBeenCalledWith(
        expect.objectContaining({ agent_id: 'nightshift.assistant' })
      );
      expect(getRegistry).not.toHaveBeenCalled();
    });

    it('creates a new service account and revokes the previous one after install succeeds', async () => {
      const { server, soClient, createServiceAccount, deleteServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          serviceAccountId: 'sa-existing',
          apiKeyId: null,
          surface: 'slack',
        },
      });
      createServiceAccount.mockResolvedValue({ id: 'sa-new' });
      startInstall.mockResolvedValue({
        authorize_url: 'https://slack/oauth',
        claim_id: 'claim-2',
      });

      await new SlackAppService(server).connect(request);

      expect(createServiceAccount).toHaveBeenCalledTimes(1);
      expect(startInstall).toHaveBeenCalledWith(
        expect.objectContaining({ uiam_service_account_id: 'sa-new' })
      );
      expect(deleteServiceAccount).toHaveBeenCalledTimes(1);
      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-existing', { force: true });
      expect(deleteServiceAccount.mock.invocationCallOrder[0]).toBeGreaterThan(
        startInstall.mock.invocationCallOrder[0]
      );
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({ serviceAccountId: 'sa-new' }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    it('fails closed on a non-serverless distribution when Relay UIAM is enabled', async () => {
      const { server, grantAsInternalUser, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: false,
        serviceAccountsEnabled: true,
      });

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow(
        /not supported on this distribution/
      );
      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(createServiceAccount).not.toHaveBeenCalled();
      expect(startInstall).not.toHaveBeenCalled();
    });

    it('fails closed when Relay UIAM is enabled but service accounts are unavailable', async () => {
      const { server, grantAsInternalUser, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: false,
      });

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow(
        /requires UIAM service accounts/
      );
      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(createServiceAccount).not.toHaveBeenCalled();
      expect(startInstall).not.toHaveBeenCalled();
    });

    it('fails closed without creating anything when the _nightshift_agent role is missing', async () => {
      const { server, soClient, createServiceAccount, queryRole } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
        relayRoleExists: false,
      });

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow(
        new AppUnavailableError(
          'The role [_nightshift_agent] required by the Elastic Slack app does not exist on this deployment.'
        )
      );
      expect(queryRole).toHaveBeenCalledWith({
        query: { term: { name: '_nightshift_agent' } },
        size: 1,
      });
      expect(createServiceAccount).not.toHaveBeenCalled();
      expect(startInstall).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('fails closed when UIAM service-account creation is unavailable', async () => {
      const { server, grantAsInternalUser, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      createServiceAccount.mockRejectedValue(
        new Error('Creating Elasticsearch service accounts is not yet implemented')
      );

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow(
        /not yet implemented/
      );
      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(startInstall).not.toHaveBeenCalled();
    });

    it('revokes a new service account when Relay install fails and does not store it', async () => {
      const {
        server,
        soClient,
        logger,
        grantAsInternalUser,
        createServiceAccount,
        deleteServiceAccount,
        invalidateAsInternalUser,
      } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      createServiceAccount.mockResolvedValue({
        id: 'sa-1',
        token: 'essu_raw-token-must-not-leak',
      });
      startInstall.mockRejectedValue(new Error('relay down'));

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow('relay down');

      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-1', { force: true });
      expect(soClient.create).not.toHaveBeenCalled();
      expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toContain(
        'essu_raw-token-must-not-leak'
      );
    });

    it('does not register an account creation that was refused', async () => {
      const { server, soClient, grantAsInternalUser, createServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'old-key',
          surface: 'slack',
        },
      });
      createServiceAccount.mockRejectedValue(
        new Error(
          'The service account was created without the required platform assumer, so it was not registered.'
        )
      );

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow(/not registered/);
      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(startInstall).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('leaves an existing connection untouched when creating the replacement account fails to install', async () => {
      const {
        server,
        soClient,
        grantAsInternalUser,
        invalidateAsInternalUser,
        createServiceAccount,
        deleteServiceAccount,
      } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'old-key',
          serviceAccountId: 'sa-existing',
          surface: 'slack',
        },
      });
      createServiceAccount.mockResolvedValue({ id: 'sa-new' });
      startInstall.mockRejectedValue(new Error('relay down'));

      await expect(new SlackAppService(server).connect(request)).rejects.toThrow('relay down');

      expect(createServiceAccount).toHaveBeenCalledTimes(1);
      expect(grantAsInternalUser).not.toHaveBeenCalled();
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(deleteServiceAccount).toHaveBeenCalledTimes(1);
      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-new', { force: true });
      expect(soClient.create).not.toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('reports unavailable when the relay client is not configured', async () => {
      const { server } = createHarness({ hasRelayClient: false });
      await expect(
        new SlackAppService(server).getStatus(request, { canAdvanceInstall: true })
      ).resolves.toEqual({
        available: false,
        status: RELAY_APP_CONNECTION_STATUS.notConnected,
      });
    });

    it('reports unavailable when the provider is disabled', async () => {
      const { server, isEnabled } = createHarness({ providerEnabled: false });
      await expect(
        new SlackAppService(server).getStatus(request, { canAdvanceInstall: true })
      ).resolves.toEqual({
        available: false,
        status: RELAY_APP_CONNECTION_STATUS.notConnected,
      });
      expect(isEnabled).toHaveBeenCalled();
    });

    it.each([
      ['no connection exists', {}],
      ['the provider adds no gate', { providerGated: false }],
    ])('reports available and not_connected when %s', async (_, options) => {
      const { server } = createHarness(options);
      await expect(
        new SlackAppService(server).getStatus(request, { canAdvanceInstall: true })
      ).resolves.toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.notConnected,
      });
    });

    it('returns existing status as-is when not in progress', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
          apiKeyId: 'key-1',
        },
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(fetchClaim).not.toHaveBeenCalled();
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.connected,
        workspace: { tenantKey: 'tenant-A' },
      });
    });

    it('returns who connected the workspace and when', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
          apiKeyId: 'key-1',
          createdBy: 'alice',
          createdAt: '2026-10-19T12:00:00.000Z',
        },
      });

      await expect(
        new SlackAppService(server).getStatus(request, { canAdvanceInstall: true })
      ).resolves.toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.connected,
        workspace: { tenantKey: 'tenant-A' },
        createdBy: 'alice',
        createdAt: '2026-10-19T12:00:00.000Z',
      });
    });

    it('reports an in-progress install that has a tenant key as awaiting confirmation, without polling the Relay', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          tenantKey: 'T0123ABC',
          tenantName: 'Acme',
          tenantUrl: 'https://acme.slack.com/',
          apiKeyId: 'key-1',
        },
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(fetchClaim).not.toHaveBeenCalled();
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
        workspace: { tenantKey: 'T0123ABC', name: 'Acme', url: 'https://acme.slack.com/' },
      });
    });

    it('returns error status with error field', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.error,
          error: 'something went wrong',
        },
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'something went wrong',
      });
    });

    it('stays in progress while the Relay claim is pending', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockResolvedValue({ status: 'pending' });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(fetchClaim).toHaveBeenCalledWith('claim-1');
      expect(soClient.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      });
    });

    it('does not advance an in-progress install for callers who cannot manage the connection', async () => {
      const { server, soClient, deleteServiceAccount, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          serviceAccountId: 'sa-1',
          claimId: 'claim-1',
        },
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: false,
      });

      expect(fetchClaim).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(deleteServiceAccount).not.toHaveBeenCalled();
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      });
    });

    it('fails terminally when an in-progress install has no claim id', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
        },
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(fetchClaim).not.toHaveBeenCalled();
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          error: 'missing claim id',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toMatchObject({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'missing claim id',
      });
    });

    it('revokes the service account when an in-progress UIAM install fails terminally', async () => {
      const { server, soClient, deleteServiceAccount, invalidateAsInternalUser } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: null,
          serviceAccountId: 'sa-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockRejectedValue(
        new RelayRequestError('/v1/slack/install/claim', 400, 'claim expired')
      );

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-1', { force: true });
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          serviceAccountId: null,
          error: 'claim expired',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toMatchObject({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'claim expired',
      });
    });

    it('fails the install terminally on a 4xx claim response, invalidating the orphaned key', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockRejectedValue(
        new RelayRequestError('/v1/slack/install/claim', 400, 'claim expired')
      );

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          error: 'claim expired',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toMatchObject({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'claim expired',
      });
    });

    it('reports an expired install link when the relay no longer knows the claim', async () => {
      const { server, soClient } = createHarness();
      cancelInstall.mockRejectedValue(new RelayRequestError('/v1/slack/install/cancel', 409));
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockRejectedValue(
        new RelayRequestError('/v1/slack/install/claim', 404, 'install token claim not found')
      );

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(result).toMatchObject({
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'The Slack install link expired. Connect Slack to try again.',
      });
    });

    it.each([429, 502])('keeps polling on transient claim failures (%s)', async (statusCode) => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockRejectedValue(new RelayRequestError('/v1/slack/install/claim', statusCode));

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(result.status).toBe(RELAY_APP_CONNECTION_STATUS.oauthInProgress);
    });

    it('holds a completed install for the admin to confirm the workspace instead of connecting it', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
          createdBy: 'alice',
          createdAt: '2026-10-19T12:00:00.000Z',
        },
      });
      fetchClaim.mockResolvedValue({
        status: 'complete',
        tenant_key: 'T0123ABC',
        tenant_name: 'Acme',
        tenant_url: 'https://acme.slack.com/',
      });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          tenantKey: 'T0123ABC',
          tenantName: 'Acme',
          tenantUrl: 'https://acme.slack.com/',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      // Older Kibana versions fail an in-progress install that has no claim id rather than connect it.
      expect(soClient.create.mock.calls[0][1].claimId).toBeUndefined();
      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
        workspace: { tenantKey: 'T0123ABC', name: 'Acme', url: 'https://acme.slack.com/' },
        createdBy: 'alice',
        createdAt: '2026-10-19T12:00:00.000Z',
      });
    });

    it('still asks for confirmation when the Relay omits the workspace name and URL', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockResolvedValue({ status: 'complete', tenant_key: 'T0123ABC' });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(result).toEqual({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
        workspace: { tenantKey: 'T0123ABC' },
      });
    });

    it('fails the install terminally when a completed claim carries no tenant key', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockResolvedValue({ status: 'complete', tenant_key: undefined });

      const result = await new SlackAppService(server).getStatus(request, {
        canAdvanceInstall: true,
      });

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          error: 'completed claim has no tenant key',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toMatchObject({
        available: true,
        status: RELAY_APP_CONNECTION_STATUS.error,
        error: 'completed claim has no tenant key',
      });
    });
  });

  describe('confirm', () => {
    const pendingConnection = {
      status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      apiKeyId: 'key-1',
      tenantKey: 'T0123ABC',
      tenantName: 'Acme',
      tenantUrl: 'https://acme.slack.com/',
    };

    it('marks the workspace connected, only if the connection is unchanged since it was read', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({ attributes: pendingConnection, version: 'v1' });

      const result = await new SlackAppService(server).confirm(request, 'T0123ABC');

      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          ...pendingConnection,
          status: RELAY_APP_CONNECTION_STATUS.connected,
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true, version: 'v1' }
      );
      expect(result).toEqual({ status: RELAY_APP_CONNECTION_STATUS.connected });
    });

    it('returns 409 without publishing the connector when the connection changed concurrently', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({ attributes: pendingConnection, version: 'v1' });
      soClient.create.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(
          RELAY_APP_CONNECTION_SO_TYPE,
          RELAY_APP_CONNECTION_SO_ID
        )
      );

      await expect(new SlackAppService(server).confirm(request, 'T0123ABC')).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it('refuses a workspace other than the one awaiting confirmation', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({ attributes: pendingConnection });

      await expect(new SlackAppService(server).confirm(request, 'T999OTHER')).rejects.toMatchObject(
        { statusCode: 409 }
      );
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it.each([
      ['no connection', undefined],
      ['an in-progress install', { status: RELAY_APP_CONNECTION_STATUS.oauthInProgress }],
      [
        'an already connected workspace',
        { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'T0123ABC' },
      ],
    ])('refuses when there is %s', async (_, attributes) => {
      const { server, soClient } = createHarness();
      if (attributes) {
        soClient.get.mockResolvedValue({ attributes });
      }

      await expect(new SlackAppService(server).confirm(request, 'T0123ABC')).rejects.toBeInstanceOf(
        AppUnavailableError
      );
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('throws when the relay client is not available', async () => {
      const { server } = createHarness({ hasRelayClient: false });
      await expect(new SlackAppService(server).confirm(request, 'T0123ABC')).rejects.toBeInstanceOf(
        AppUnavailableError
      );
    });
  });

  describe('cancelling a pending install', () => {
    const pending = {
      status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      claimId: 'claim-1',
      apiKeyId: 'key-1',
      tenantKey: null,
    };
    const cancel = { cancelPendingInstall: true };
    const notCancellable = new RelayRequestError('/v1/slack/install/cancel', 409);
    const missing = new RelayRequestError('/v1/slack/install/claim', 404);
    const conflict = () =>
      SavedObjectsErrorHelpers.createConflictError(
        RELAY_APP_CONNECTION_SO_TYPE,
        RELAY_APP_CONNECTION_SO_ID
      );

    it.each([undefined, 'T1'])(
      'does not disconnect a workspace already confirmed by another admin (tenantKey: %s)',
      async (tenantKey) => {
        const { server, soClient, invalidateAsInternalUser, unregisterDynamicConnector } =
          createHarness();
        soClient.get.mockResolvedValue({
          attributes: {
            status: RELAY_APP_CONNECTION_STATUS.connected,
            tenantKey: 'T1',
            apiKeyId: 'key-1',
          },
        });
        await expect(
          new SlackAppService(server).disconnect(request, { ...cancel, tenantKey })
        ).rejects.toMatchObject({ statusCode: 409 });
        expect(cancelInstall).not.toHaveBeenCalled();
        expect(unbind).not.toHaveBeenCalled();
        expect(invalidateAsInternalUser).not.toHaveBeenCalled();
        expect(unregisterDynamicConnector).not.toHaveBeenCalled();
        expect(soClient.create).not.toHaveBeenCalled();
      }
    );

    it('does not unbind or revoke when confirm wins the race with reject', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      const attributes = { ...pending, claimId: undefined, tenantKey: 'T1' };
      soClient.get.mockResolvedValueOnce({ attributes, version: 'v1' }).mockResolvedValue({
        attributes: { ...attributes, status: RELAY_APP_CONNECTION_STATUS.connected },
        version: 'v2',
      });
      soClient.create.mockRejectedValueOnce(conflict());
      await expect(
        new SlackAppService(server).disconnect(request, { ...cancel, tenantKey: 'T1' })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(soClient.create.mock.calls[0][2].version).toBe('v1');
      expect(unbind).not.toHaveBeenCalled();
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
    });

    it('uninstalls only the workspace that completed before cancellation and retains it on failure', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({ attributes: pending, version: 'v1' });
      cancelInstall.mockRejectedValue(notCancellable);
      fetchClaim.mockResolvedValue({ status: 'complete', tenant_key: 'T1' });
      unbind.mockRejectedValueOnce(new RelayRequestError('/v1/slack/uninstall', 502));
      await expect(new SlackAppService(server).disconnect(request, cancel)).rejects.toMatchObject({
        statusCode: 502,
      });
      expect(unbind).toHaveBeenCalledWith('T1');
      expect(registerDynamicConnector).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenLastCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({ status: 'error', tenantKey: 'T1', apiKeyId: null }),
        expect.anything()
      );
      const [, failed] = soClient.create.mock.lastCall;
      soClient.get.mockResolvedValue({ attributes: failed, version: 'v3' });
      unbind.mockResolvedValueOnce(undefined);
      await expect(new SlackAppService(server).disconnect(request)).resolves.toEqual({
        status: 'disconnected',
      });
      expect(unbind).toHaveBeenNthCalledWith(2, 'T1');
      expect(cancelInstall).toHaveBeenCalledTimes(1);
    });

    it('replaces an unfinished install using the version returned by cancellation', async () => {
      const { server, soClient, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({ attributes: pending, version: 'v1' });
      soClient.create.mockImplementationOnce(async (_type, attributes) => ({
        attributes,
        version: 'v2',
      }));
      grantAsInternalUser.mockResolvedValue({ id: 'new', api_key: 'secret' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'claim-2' });

      await new SlackAppService(server).connect(request);

      expect(cancelInstall).toHaveBeenCalledWith('claim-1');
      expect(invalidateAsInternalUser).toHaveBeenCalledTimes(1);
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(soClient.create).toHaveBeenLastCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({ claimId: 'claim-2', apiKeyId: 'new' }),
        expect.objectContaining({ version: 'v2' })
      );
    });

    it('clears an expired claim and allows a fresh install without an unscoped uninstall', async () => {
      const { server, soClient, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
      const service = new SlackAppService(server);
      soClient.get.mockResolvedValueOnce({ attributes: pending, version: 'v1' });
      cancelInstall.mockRejectedValue(notCancellable);
      fetchClaim.mockRejectedValue(missing);
      await expect(service.disconnect(request, cancel)).rejects.toThrow('install link expired');
      const [, expired] = soClient.create.mock.calls[0];
      expect(expired.status).toBe('error');
      expect(expired.claimId).toBeUndefined();
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(unbind).not.toHaveBeenCalled();

      soClient.get.mockResolvedValue({ attributes: expired, version: 'v2' });
      grantAsInternalUser.mockResolvedValue({ id: 'new', api_key: 'secret' });
      startInstall.mockResolvedValue({ authorize_url: 'https://slack/oauth', claim_id: 'claim-2' });
      await expect(service.connect(request)).resolves.toEqual({
        authorizeUrl: 'https://slack/oauth',
      });
      expect(cancelInstall).toHaveBeenCalledTimes(1);
    });

    it.each(['cancel', 'replace'])(
      'preserves the attempt when the claim cannot be resolved during %s',
      async (action) => {
        const { server, soClient, invalidateAsInternalUser, grantAsInternalUser } = createHarness();
        const service = new SlackAppService(server);
        soClient.get.mockResolvedValue({ attributes: pending, version: 'v1' });
        cancelInstall.mockRejectedValue(notCancellable);
        fetchClaim.mockRejectedValue(new RelayRequestError('/v1/slack/install/claim', 502));
        await expect(
          action === 'cancel' ? service.disconnect(request, cancel) : service.connect(request)
        ).rejects.toMatchObject({ statusCode: 502 });
        expect(invalidateAsInternalUser).not.toHaveBeenCalled();
        expect(grantAsInternalUser).not.toHaveBeenCalled();
        expect(soClient.create).not.toHaveBeenCalled();
      }
    );

    it.each(['poll', 'cancel'])(
      'ends disconnected when %s persists cancellation first',
      async (winner) => {
        const { server, soClient, deleteServiceAccount } = createHarness({
          uiamEnabled: true,
          isServerless: true,
          serviceAccountsEnabled: true,
        });
        const service = new SlackAppService(server);
        let attributes: RelayAppConnectionAttributes = {
          ...pending,
          apiKeyId: null,
          serviceAccountId: 'sa-1',
        };
        let version = 'v1';
        soClient.get.mockImplementation(async () => ({ attributes, version }));
        soClient.create.mockImplementation(async (_type, next, options) => {
          if (options.version !== version) throw conflict();
          attributes = next;
          version = 'v2';
          return { attributes, version };
        });
        const delayed = Promise.withResolvers<void>();
        const started = Promise.withResolvers<void>();
        const waitForWinner = async () => {
          started.resolve();
          await delayed.promise;
        };
        fetchClaim.mockRejectedValue(missing);
        cancelInstall.mockImplementationOnce(waitForWinner);
        const poll = () => service.getStatus(request, { canAdvanceInstall: true });
        const disconnect = () => service.disconnect(request, cancel);
        const loser = winner === 'poll' ? disconnect() : poll();
        await started.promise;
        const first = await (winner === 'poll' ? poll() : disconnect());
        delayed.resolve();
        const second = await loser;
        expect([first.status, second.status].sort()).toEqual(['disconnected', 'not_connected']);
        expect(attributes.status).toBe('not_connected');
        expect(attributes.claimId).toBeUndefined();
        expect(deleteServiceAccount).toHaveBeenCalledTimes(1);
        expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-1', { force: true });
        expect(unbind).not.toHaveBeenCalled();
      }
    );
  });

  describe('disconnect', () => {
    it('rejects a workspace awaiting confirmation with a scoped Relay uninstall', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          tenantKey: 'T0123ABC',
          tenantName: 'Acme',
          tenantUrl: 'https://acme.slack.com/',
        },
      });
      unbind.mockResolvedValue(undefined);

      const result = await new SlackAppService(server).disconnect(request);

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(unbind).toHaveBeenCalledWith('T0123ABC');
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.notConnected,
          apiKeyId: null,
          tenantKey: null,
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toEqual({ status: 'disconnected' });
    });

    it('returns 409 and tears nothing down when a different workspace is stored than the one rejected', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'key-2',
          tenantKey: 'T999OTHER',
        },
      });

      await expect(
        new SlackAppService(server).disconnect(request, { tenantKey: 'T0123ABC' })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(unbind).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
    });

    it('invalidates the key, unbinds from the Relay by tenantKey, and writes a not-connected document', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-A',
          surface: 'slack',
        },
      });
      unbind.mockResolvedValue(undefined);

      const result = await new SlackAppService(server).disconnect(request);

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(unbind).toHaveBeenCalledWith('tenant-A');
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.notConnected,
          apiKeyId: null,
          tenantKey: null,
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toEqual({ status: 'disconnected' });
    });

    it('cancels an in-progress claim without uninstalling a workspace', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
          tenantKey: null,
          surface: 'slack',
        },
      });

      const result = await new SlackAppService(server).disconnect(request, {
        cancelPendingInstall: true,
      });

      expect(cancelInstall).toHaveBeenCalledWith('claim-1');
      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(unbind).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.notConnected,
          apiKeyId: null,
          tenantKey: null,
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
      expect(result).toEqual({ status: 'disconnected' });
    });

    it('keeps the binding in an error state and throws when the Relay unbind fails', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-A',
        },
      });
      unbind.mockRejectedValue(
        new RelayRequestError(
          '/v1/slack/uninstall',
          502,
          'teardown incomplete: 1 workspace(s) failed and remain bound; retry to finish'
        )
      );

      await expect(new SlackAppService(server).disconnect(request)).rejects.toThrow(
        'teardown incomplete: 1 workspace(s) failed and remain bound; retry to finish'
      );

      expect(invalidateAsInternalUser).toHaveBeenCalledWith({ ids: ['key-1'] });
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          error: 'teardown incomplete: 1 workspace(s) failed and remain bound; retry to finish',
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    it('revokes the service account and clears its id', async () => {
      const { server, soClient, invalidateAsInternalUser, deleteServiceAccount } = createHarness({
        uiamEnabled: true,
        isServerless: true,
        serviceAccountsEnabled: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: null,
          serviceAccountId: 'sa-kept',
          tenantKey: 'tenant-A',
          surface: 'slack',
        },
      });
      unbind.mockResolvedValue(undefined);

      await expect(new SlackAppService(server).disconnect(request)).resolves.toEqual({
        status: 'disconnected',
      });

      expect(unbind).toHaveBeenCalledWith('tenant-A');
      expect(deleteServiceAccount).toHaveBeenCalledWith(request, 'sa-kept', { force: true });
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledWith(
        RELAY_APP_CONNECTION_SO_TYPE,
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.notConnected,
          serviceAccountId: null,
          apiKeyId: null,
          tenantKey: null,
        }),
        { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true }
      );
    });

    it('clears a stale error when a failed unbind is retried successfully', async () => {
      const { server, soClient } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          serviceAccountId: null,
          tenantKey: 'tenant-A',
          surface: 'slack',
          error: 'teardown incomplete: 1 workspace(s) failed and remain bound; retry to finish',
        },
      });
      unbind.mockResolvedValue(undefined);

      await expect(new SlackAppService(server).disconnect(request)).resolves.toEqual({
        status: 'disconnected',
      });

      expect(unbind).toHaveBeenCalledWith('tenant-A');
      const [, attributes] = soClient.create.mock.calls[0];
      expect(attributes).toEqual(
        expect.objectContaining({
          status: RELAY_APP_CONNECTION_STATUS.notConnected,
          apiKeyId: null,
          serviceAccountId: null,
          tenantKey: null,
        })
      );
      expect(attributes).not.toHaveProperty('error');
    });

    it('is a no-op when the connection does not exist', async () => {
      const { server, soClient, invalidateAsInternalUser } = createHarness();
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(RELAY_APP_CONNECTION_SO_TYPE)
      );

      await expect(new SlackAppService(server).disconnect(request)).resolves.toEqual({
        status: 'disconnected',
      });
      expect(invalidateAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
    });
  });

  describe('listBindings', () => {
    const listBindings = jest.fn();

    function createHarnessWithListBindings(opts?: HarnessOptions) {
      const harness = createHarness(opts);
      // Re-inject relayClient with listBindings alongside the other mocks.
      (harness.server as unknown as { relayClient: unknown }).relayClient = {
        startInstall,
        fetchClaim,
        unbind,
        listBindings,
      };
      return harness;
    }

    beforeEach(() => {
      listBindings.mockReset();
    });

    it('returns empty bindings when the relay client is not available', async () => {
      const { server } = createHarness({ hasRelayClient: false });
      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [],
      });
    });

    it('returns empty bindings when the connection does not exist', async () => {
      const { server } = createHarnessWithListBindings();
      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [],
      });
    });

    it('returns empty bindings when the connection is not yet connected', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          tenantKey: null,
        },
      });
      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [],
      });
    });

    it('returns empty bindings when the connection is connected but has no tenantKey', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: null,
        },
      });
      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [],
      });
    });

    it('maps a page of connected SUB bindings from the relay, using the persisted display name', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      listBindings.mockResolvedValue({
        bindings: [
          { scope_type: 'SUB', scope_id: 'C123', display_name: 'general', visibility: 'public' },
          { scope_type: 'SUB', scope_id: 'C456' }, // no persisted display snapshot
          { scope_type: 'SUB', scope_id: 'G789', visibility: 'private' },
        ],
        nextCursor: 'cursor-2',
      });

      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [
          {
            channel: 'C123',
            displayName: 'general',
            visibility: 'public',
            status: 'bound_to_self',
          },
          { channel: 'C456', status: 'bound_to_self' },
          { channel: 'G789', visibility: 'private', status: 'bound_to_self' },
        ],
        nextCursor: 'cursor-2',
      });
    });

    it('forwards the cursor and perPage to the relay client', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      listBindings.mockResolvedValue({ bindings: [], nextCursor: undefined });

      await new SlackAppService(server).listBindings(request, { cursor: 'cursor-1', perPage: 10 });

      expect(listBindings).toHaveBeenCalledWith('tenant-A', { cursor: 'cursor-1', limit: 10 });
    });

    it('ignores entries without a scope_id', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      listBindings.mockResolvedValue({
        bindings: [
          { scope_type: 'TENANT' },
          { scope_type: 'SUB', scope_id: 'C123', display_name: 'general' },
        ],
        nextCursor: undefined,
      });

      await expect(new SlackAppService(server).listBindings(request)).resolves.toEqual({
        bindings: [{ channel: 'C123', displayName: 'general', status: 'bound_to_self' }],
        nextCursor: undefined,
      });
    });

    it('rethrows and logs a warning when the bindings API call fails', async () => {
      const { server, soClient } = createHarnessWithListBindings();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      const relayError = new RelayRequestError(
        '/v1/slack/tenants/tenant-A/bindings',
        403,
        'not installed'
      );
      listBindings.mockRejectedValue(relayError);

      await expect(new SlackAppService(server).listBindings(request)).rejects.toBe(relayError);
      expect(server.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to list bindings from Relay')
      );
    });
  });

  describe('isChannelBound', () => {
    const isChannelBound = jest.fn();

    const createConnectedHarness = () => {
      const harness = createHarness();
      (harness.server as unknown as { relayClient: unknown }).relayClient = {
        startInstall,
        fetchClaim,
        unbind,
        isChannelBound,
      };
      harness.soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
      });
      return harness;
    };

    beforeEach(() => {
      isChannelBound.mockReset();
    });

    it('returns true when the Relay says the channel is bound', async () => {
      const { server } = createConnectedHarness();
      isChannelBound.mockResolvedValue(true);

      await expect(new SlackAppService(server).isChannelBound(request, 'C1')).resolves.toBe(true);
      expect(isChannelBound).toHaveBeenCalledWith('tenant-A', 'C1');
    });

    it('returns false when the Relay says the channel is not bound', async () => {
      const { server } = createConnectedHarness();
      isChannelBound.mockResolvedValue(false);

      await expect(new SlackAppService(server).isChannelBound(request, 'C1')).resolves.toBe(false);
    });

    it('returns false when the Slack App is not connected', async () => {
      const { server } = createHarness();

      await expect(new SlackAppService(server).isChannelBound(request, 'C1')).resolves.toBe(false);
      expect(isChannelBound).not.toHaveBeenCalled();
    });

    it('logs the status, reason and error message of a Relay failure before rethrowing', async () => {
      const { server, logger } = createConnectedHarness();
      isChannelBound.mockRejectedValue(
        new RelayRequestError('/bindings', 503, 'down', 'relay_busy')
      );

      await expect(
        new SlackAppService(server).isChannelBound(request, 'C1')
      ).rejects.toBeInstanceOf(RelayRequestError);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('status 503, reason relay_busy, down')
      );
    });

    it('logs the status and error message when the failure has no reason', async () => {
      const { server, logger } = createConnectedHarness();
      isChannelBound.mockRejectedValue(new RelayRequestError('/bindings', 502, 'upstream down'));

      await expect(
        new SlackAppService(server).isChannelBound(request, 'C1')
      ).rejects.toBeInstanceOf(RelayRequestError);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('status 502, upstream down')
      );
    });

    it('rethrows a Relay failure and logs it once', async () => {
      const { server, logger } = createConnectedHarness();
      const relayError = new Error('relay down');
      isChannelBound.mockRejectedValue(relayError);

      await expect(new SlackAppService(server).isChannelBound(request, 'C1')).rejects.toBe(
        relayError
      );
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('relay down'));
    });
  });

  describe('bindChannel / unbindChannel', () => {
    const bind = jest.fn();
    const unbindChannel = jest.fn();
    const listAvailableChannels = jest.fn();

    function createHarnessWithChannelOps(opts?: HarnessOptions) {
      const harness = createHarness(opts);
      (harness.server as unknown as { relayClient: unknown }).relayClient = {
        startInstall,
        fetchClaim,
        unbind,
        listBindings: jest.fn(),
        bind,
        unbindChannel,
        listAvailableChannels,
      };
      return harness;
    }

    beforeEach(() => {
      bind.mockReset();
      unbindChannel.mockReset();
      listAvailableChannels.mockReset();
    });

    it('bindChannel calls relay bind with tenantKey and channelId', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      bind.mockResolvedValue(undefined);

      await new SlackAppService(server).bindChannel(request, 'C123');

      expect(bind).toHaveBeenCalledWith('tenant-A', 'C123', { autojoin: undefined });

      await new SlackAppService(server).bindChannel(request, 'C123', { autojoin: true });
      expect(bind).toHaveBeenLastCalledWith('tenant-A', 'C123', { autojoin: true });
    });

    it('bindChannel throws when the relay client is not available', async () => {
      const { server } = createHarness({ hasRelayClient: false });
      await expect(new SlackAppService(server).bindChannel(request, 'C123')).rejects.toBeInstanceOf(
        AppUnavailableError
      );
    });

    it('bindChannel throws when the connection is not connected', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.oauthInProgress, tenantKey: null },
      });

      await expect(new SlackAppService(server).bindChannel(request, 'C123')).rejects.toThrow(
        'not in a connected state'
      );
    });

    it('unbindChannel calls relay unbindChannel with tenantKey and channelId', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      unbindChannel.mockResolvedValue(undefined);

      await new SlackAppService(server).unbindChannel(request, 'C123');

      expect(unbindChannel).toHaveBeenCalledWith('tenant-A', 'C123');
    });

    it('listAvailableChannels maps the relay channels and keeps truncated', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          tenantKey: 'tenant-A',
        },
      });
      listAvailableChannels.mockResolvedValue({
        channels: [{ scope_id: 'C1', display_name: 'alerts' }],
        truncated: true,
      });

      await expect(new SlackAppService(server).listAvailableChannels(request)).resolves.toEqual({
        channels: [{ channel: 'C1', displayName: 'alerts' }],
        truncated: true,
      });
      expect(listAvailableChannels).toHaveBeenCalledWith('tenant-A', { autojoin: undefined });
    });

    it('listAvailableChannels forwards autojoin and maps requiresJoin and canAutojoin', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
      });
      listAvailableChannels.mockResolvedValue({
        channels: [
          { scope_id: 'C1', display_name: 'alerts', requires_join: true },
          { scope_id: 'C2', display_name: 'ops' },
        ],
        truncated: false,
        can_autojoin: true,
      });

      await expect(
        new SlackAppService(server).listAvailableChannels(request, { autojoin: true })
      ).resolves.toEqual({
        channels: [
          { channel: 'C1', displayName: 'alerts', requiresJoin: true },
          { channel: 'C2', displayName: 'ops' },
        ],
        truncated: false,
        canAutojoin: true,
      });
      expect(listAvailableChannels).toHaveBeenCalledWith('tenant-A', { autojoin: true });
    });

    it('listAvailableChannels throws when the connection is not connected', async () => {
      const { server, soClient } = createHarnessWithChannelOps();
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.notConnected },
      });

      await expect(new SlackAppService(server).listAvailableChannels(request)).rejects.toThrow(
        'Connection is not in a connected state'
      );
      expect(listAvailableChannels).not.toHaveBeenCalled();
    });
  });

  describe('elastic slack connector registration', () => {
    const connectorFor = (tenantKey: string) =>
      expect.objectContaining({
        id: 'elastic-apps-slack',
        actionTypeId: '.slack2',
        config: { authType: 'relay' },
        secrets: { authType: 'relay', tenantKey },
        isPreconfigured: true,
        isInboundEventsEnabled: true,
      });

    it('does not register when the Relay claim completes, before the admin confirms', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockResolvedValue({ status: 'complete', tenant_key: 'tenant-A' });

      await new SlackAppService(server).getStatus(request, { canAdvanceInstall: true });

      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it('registers the connector once the admin confirms the workspace', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-A',
        },
      });

      await new SlackAppService(server).confirm(request, 'tenant-A');

      expect(registerDynamicConnector).toHaveBeenCalledWith(connectorFor('tenant-A'));
    });

    it('does not register while the claim is still pending', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          claimId: 'claim-1',
        },
      });
      fetchClaim.mockResolvedValue({ status: 'pending' });

      await new SlackAppService(server).getStatus(request, { canAdvanceInstall: true });

      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it('unregisters when an in-progress install fails terminally', async () => {
      const { server, soClient, unregisterDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.oauthInProgress, apiKeyId: 'key-1' },
      });

      await new SlackAppService(server).getStatus(request, { canAdvanceInstall: true });

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
    });

    it('withdraws the stale connector when a reconnect starts', async () => {
      const { server, grantAsInternalUser, unregisterDynamicConnector } = createHarness();
      grantAsInternalUser.mockResolvedValue({ id: 'key-2', name: 'k', api_key: 'secret' });
      startInstall.mockResolvedValue({
        authorize_url: 'https://slack/oauth',
        claim_id: 'claim-2',
      });

      await new SlackAppService(server).connect(request);

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
    });

    it('replaces the connector on reconnect so a new tenant key takes effect', async () => {
      const { server, soClient, inMemoryConnectors, registerDynamicConnector } = createHarness();
      inMemoryConnectors.push({
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
        isDynamic: true,
      });
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-B',
        },
      });

      await new SlackAppService(server).confirm(request, 'tenant-B');

      expect(registerDynamicConnector).toHaveBeenCalledWith(connectorFor('tenant-B'));
      expect(inMemoryConnectors).toEqual([connectorFor('tenant-B')]);
    });

    it('unregisters on disconnect', async () => {
      const { server, soClient, unregisterDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-A',
        },
      });
      unbind.mockResolvedValue(undefined);

      await new SlackAppService(server).disconnect(request);

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
    });

    it('still unregisters when the Relay unbind fails and the connection is left in error', async () => {
      const { server, soClient, unregisterDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.connected,
          apiKeyId: 'key-1',
          tenantKey: 'tenant-A',
        },
      });
      unbind.mockRejectedValue(new RelayRequestError('/v1/slack/uninstall', 502));

      await expect(new SlackAppService(server).disconnect(request)).rejects.toThrow();

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
    });
  });

  describe('reconcileConnector', () => {
    it('restores the connector for a deployment that is already connected', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(registerDynamicConnector).toHaveBeenCalledWith(
        expect.objectContaining({ secrets: { authType: 'relay', tenantKey: 'tenant-A' } })
      );
    });

    it('registers nothing when there is no connection document', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it.each([
      [RELAY_APP_CONNECTION_STATUS.oauthInProgress, null],
      [RELAY_APP_CONNECTION_STATUS.error, null],
      [RELAY_APP_CONNECTION_STATUS.connected, null],
    ])('registers nothing for a %s connection without a tenant key', async (status, tenantKey) => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({ attributes: { status, tenantKey } });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it('registers nothing for a workspace awaiting confirmation', async () => {
      const { server, soClient, registerDynamicConnector } = createHarness();
      soClient.get.mockResolvedValue({
        attributes: {
          status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
          tenantKey: 'tenant-A',
        },
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(registerDynamicConnector).not.toHaveBeenCalled();
    });

    it('leaves an already correct registration untouched', async () => {
      const {
        server,
        soClient,
        inMemoryConnectors,
        registerDynamicConnector,
        unregisterDynamicConnector,
      } = createHarness();
      inMemoryConnectors.push({
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
        isDynamic: true,
      });
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(registerDynamicConnector).not.toHaveBeenCalled();
      expect(unregisterDynamicConnector).not.toHaveBeenCalled();
    });

    it('replaces a registration made for another workspace', async () => {
      const { server, soClient, inMemoryConnectors } = createHarness();
      inMemoryConnectors.push({
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
        isDynamic: true,
      });
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-B' },
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(inMemoryConnectors).toEqual([
        expect.objectContaining({ secrets: { authType: 'relay', tenantKey: 'tenant-B' } }),
      ]);
    });

    it('withdraws a connector left behind by a disconnect on another node', async () => {
      const { server, soClient, inMemoryConnectors, unregisterDynamicConnector } = createHarness();
      inMemoryConnectors.push({
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
        isDynamic: true,
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
      expect(inMemoryConnectors).toEqual([]);
    });

    it('withdraws the connector when the app is no longer available', async () => {
      const { server, soClient, inMemoryConnectors, unregisterDynamicConnector, isEnabled } =
        createHarness({
          providerEnabled: false,
        });
      inMemoryConnectors.push({
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
        isDynamic: true,
      });
      soClient.get.mockResolvedValue({
        attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
      });

      await new SlackAppService(server).reconcileConnector(soClient as never);

      expect(unregisterDynamicConnector).toHaveBeenCalledWith(ELASTIC_APPS_SLACK_CONNECTOR_ID);
      expect(soClient.get).not.toHaveBeenCalled();
      expect(isEnabled).toHaveBeenCalled();
    });

    describe('when the connector id is taken by a connector this app does not own', () => {
      // A preconfigured `elastic-apps-slack` in kibana.yml. It carries the tenant key the reconcile
      // wants, so matching on the id alone would read as "already correct" even though this app can
      // neither vouch for its auth nor unregister it.
      const foreignConnector = {
        id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        secrets: { tenantKey: 'tenant-A' },
      };

      const createCollidingHarness = () => {
        const harness = createHarness();
        harness.inMemoryConnectors.push({ ...foreignConnector });
        harness.soClient.get.mockResolvedValue({
          attributes: { status: RELAY_APP_CONNECTION_STATUS.connected, tenantKey: 'tenant-A' },
        });
        return harness;
      };

      it('does not read a matching tenant key as an already correct registration', async () => {
        const { server, soClient, registerDynamicConnector } = createCollidingHarness();

        await new SlackAppService(server).reconcileConnector(soClient as never);

        expect(registerDynamicConnector).toHaveBeenCalled();
      });

      it('leaves the foreign connector in place', async () => {
        const { server, soClient, inMemoryConnectors } = createCollidingHarness();

        await new SlackAppService(server).reconcileConnector(soClient as never);

        expect(inMemoryConnectors).toEqual([foreignConnector]);
      });

      it('warns once instead of on every reconcile pass', async () => {
        const { server, soClient, logger } = createCollidingHarness();
        const service = new SlackAppService(server);

        await service.reconcileConnector(soClient as never);
        await service.reconcileConnector(soClient as never);
        await service.reconcileConnector(soClient as never);

        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(`Could not register the "${ELASTIC_APPS_SLACK_CONNECTOR_ID}"`)
        );
      });

      it('warns again when the id is taken a second time', async () => {
        const { server, soClient, inMemoryConnectors, logger } = createCollidingHarness();
        const service = new SlackAppService(server);

        await service.reconcileConnector(soClient as never);
        expect(logger.warn).toHaveBeenCalledTimes(1);

        // The operator drops it from kibana.yml and restarts, so the app takes over the id.
        inMemoryConnectors.length = 0;
        await service.reconcileConnector(soClient as never);
        expect(logger.warn).toHaveBeenCalledTimes(1);

        inMemoryConnectors.splice(0, inMemoryConnectors.length, { ...foreignConnector });
        await service.reconcileConnector(soClient as never);

        expect(logger.warn).toHaveBeenCalledTimes(2);
      });
    });
  });
});
