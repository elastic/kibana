/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { Logger } from '@kbn/core/server';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';

import { createSavedObjectClientMock } from '../mocks';
import {
  GLOBAL_SETTINGS_SAVED_OBJECT_TYPE,
  FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
  DEFAULT_FLEET_SERVER_HOST_ID,
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
} from '../constants';

import { appContextService } from './app_context';
import {
  fleetServerHostService,
  getFleetServerHostsForAgentPolicy,
  migrateSettingsToFleetServerHost,
} from './fleet_server_host';
import { agentPolicyService } from './agent_policy';
import { getAgentsByKuery } from './agents';
import {
  deleteSecrets,
  extractAndUpdateFleetServerHostsSecrets,
  isSecretStorageEnabled,
} from './secrets';
import { getAllSpaceIds, isSpaceAwarenessEnabled } from './spaces/helpers';
import { FleetUnauthorizedError } from '../errors';

jest.mock('./app_context');
jest.mock('./agent_policy');
jest.mock('./spaces/helpers', () => ({
  ...jest.requireActual('./spaces/helpers'),
  isSpaceAwarenessEnabled: jest.fn(),
  getAllSpaceIds: jest.fn(),
}));
jest.mock('./agents');
jest.mock('./secrets');

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

mockedAppContextService.getExperimentalFeatures.mockReturnValue({} as any);
let mockedLogger: jest.Mocked<Logger>;
const mockedGetAgentsByKuery = getAgentsByKuery as jest.MockedFunction<typeof getAgentsByKuery>;

function getMockedSoClient(options?: { id?: string; findHosts?: boolean; findSettings?: boolean }) {
  const soClientMock = createSavedObjectClientMock();
  mockedAppContextService.getInternalUserSOClient.mockReturnValue(soClientMock);

  soClientMock.create.mockImplementation(async (type, data, createOptions) => {
    return {
      id: createOptions?.id || 'generated-id',
      type,
      attributes: {},
      references: [],
    };
  });

  soClientMock.find.mockImplementation(async ({ type }) => {
    if (type === FLEET_SERVER_HOST_SAVED_OBJECT_TYPE) {
      if (options?.findHosts) {
        return {
          saved_objects: [
            {
              id: 'test123',
              attributes: { name: 'fleetServerHost', host_urls: [], is_default: true },
            },
          ],
        } as any;
      }
      return { saved_objects: [] } as any;
    }

    if (type === GLOBAL_SETTINGS_SAVED_OBJECT_TYPE) {
      if (options?.findSettings) {
        return {
          saved_objects: [
            {
              attributes: {
                fleet_server_hosts: ['https://fleetserver:8220'],
              },
            },
          ],
        } as any;
      }

      return {
        saved_objects: [],
      } as any;
    }

    if (
      type === LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE ||
      type === PACKAGE_POLICY_SAVED_OBJECT_TYPE
    ) {
      return {
        saved_objects: [
          {
            id: 'existing-package-policy',
            type: 'ingest-package-policies',
            score: 1,
            references: [],
            version: '1.0.0',
            attributes: {
              name: 'fleet-server',
              description: '',
              namespace: 'default',
              enabled: true,
              policy_id: 'fleet-server-id-1',
              policy_ids: ['fleet-server-id-1'],
              package: {
                name: 'fleet-server',
                title: 'Fleet Server',
                version: '0.9.0',
              },
              inputs: [],
            },
          },
        ],
      } as any;
    }
    throw new Error('Not mocked');
  });

  return soClientMock;
}

function getMockedEncryptedSoClient() {
  const esoClientMock: jest.Mocked<EncryptedSavedObjectsClient> = {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn(),
  };

  esoClientMock.getDecryptedAsInternalUser.mockImplementation(async (type: string, id: string) => {
    return {
      id: 'test1',
      attributes: {},
    } as any;
  });

  mockedAppContextService.getEncryptedSavedObjects.mockReturnValue(esoClientMock);

  return esoClientMock;
}

describe('migrateSettingsToFleetServerHost', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: true,
    } as any);
  });

  const esMock = elasticsearchServiceMock.createInternalClient();

  it('should not migrate settings if a default fleet server policy config exists', async () => {
    const soClientMock = getMockedSoClient({ id: DEFAULT_FLEET_SERVER_HOST_ID, findHosts: true });
    await migrateSettingsToFleetServerHost(soClientMock, esMock);

    expect(soClientMock.create).not.toHaveBeenCalled();
  });

  it('should not migrate settings if there is no old settings', async () => {
    const soClientMock = getMockedSoClient({ id: DEFAULT_FLEET_SERVER_HOST_ID });
    mockedGetAgentsByKuery.mockResolvedValueOnce({ agents: [] } as any);

    await migrateSettingsToFleetServerHost(soClientMock, esMock);
    expect(soClientMock.create).not.toHaveBeenCalled();
  });

  it('should migrate settings to new saved object', async () => {
    const soClientMock = getMockedSoClient({ findSettings: true });
    getMockedEncryptedSoClient();

    mockedGetAgentsByKuery.mockResolvedValueOnce({
      agents: [
        {
          id: '1',
          local_metadata: {
            elastic: {
              agent: {
                version: '10.0.0',
              },
            },
          },
        },
        {
          id: '2',
          local_metadata: {
            elastic: {
              agent: {
                version: '10.0.0',
              },
            },
          },
        },
      ],
    } as any);

    await migrateSettingsToFleetServerHost(soClientMock, esMock);

    expect(soClientMock.create).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      expect.objectContaining({
        is_default: true,
        host_urls: ['https://fleetserver:8220'],
      }),
      expect.objectContaining({
        id: DEFAULT_FLEET_SERVER_HOST_ID,
      })
    );
  });

  it('should not work if getEncryptedSavedObjectsSetup is not set', async () => {
    const soClientMock = getMockedSoClient({ findSettings: true });

    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: false,
    } as any);
    await expect(() => migrateSettingsToFleetServerHost(soClientMock, esMock)).rejects.toThrow(
      'Fleet server host needs encrypted saved object api key to be set'
    );
  });
});

describe('create', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: true,
    } as any);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should throw if encryptedSavedObject is not configured', async () => {
    const soClientMock = getMockedSoClient();
    const esClientMock = elasticsearchServiceMock.createInternalClient();
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: false,
    } as any);

    await expect(
      fleetServerHostService.create(
        soClientMock,
        esClientMock,
        {
          name: 'Test',
          host_urls: [],
          is_default: false,
          is_preconfigured: false,
        },
        { id: 'output-test' }
      )
    ).rejects.toThrow(`Fleet server host needs encrypted saved object api key to be set`);
  });

  it('should throw FleetError when given an invalid id', async () => {
    const soClientMock = getMockedSoClient();
    const esClientMock = elasticsearchServiceMock.createInternalClient();

    await expect(
      fleetServerHostService.create(
        soClientMock,
        esClientMock,
        { name: 'Test', host_urls: [], is_default: false, is_preconfigured: false },
        { id: '../bad-id' }
      )
    ).rejects.toThrow('id is not valid');
  });

  it('should undefault an existing preconfigured default host when creating a new default via API', async () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();
    const soClientMock = getMockedSoClient();
    const esoClientMock = getMockedEncryptedSoClient();

    (isSecretStorageEnabled as jest.Mock).mockResolvedValue(false);

    // getDefaultFleetServerHost() uses soClient.find — return a preconfigured default.
    soClientMock.find.mockImplementation(async ({ type }: any) => {
      if (type === FLEET_SERVER_HOST_SAVED_OBJECT_TYPE) {
        return {
          saved_objects: [
            {
              id: 'preconfigured-default',
              attributes: {
                name: 'Preconfigured Default',
                host_urls: [],
                is_default: true,
                is_preconfigured: true,
              },
            },
          ],
        } as any;
      }
      return { saved_objects: [] } as any;
    });

    // First call: this.get('preconfigured-default') inside the internal update().
    // Second call: post-create re-fetch of the newly created host.
    esoClientMock.getDecryptedAsInternalUser
      .mockResolvedValueOnce({
        id: 'preconfigured-default',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {
          name: 'Preconfigured Default',
          host_urls: [],
          is_default: true,
          is_preconfigured: true,
          allow_edit: [],
        },
      } as any)
      .mockResolvedValueOnce({
        id: 'new-host',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {
          name: 'New Default',
          host_urls: ['https://fleet.example.com:8220'],
          is_default: true,
          is_preconfigured: false,
        },
      } as any);

    soClientMock.update.mockResolvedValue({ id: 'preconfigured-default', attributes: {} } as any);

    // Creating a host via the API (fromPreconfiguration is undefined) must not be rejected
    // by the preconfiguration guard when unsetting is_default on the preconfigured host.
    await expect(
      fleetServerHostService.create(
        soClientMock,
        esClientMock,
        {
          name: 'New Default',
          host_urls: ['https://fleet.example.com:8220'],
          is_default: true,
          is_preconfigured: false,
        },
        { id: 'new-host' }
      )
    ).resolves.toBeDefined();

    // The preconfigured host was undefaulted even though it was not edited from preconfiguration.
    expect(soClientMock.update).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'preconfigured-default',
      expect.objectContaining({ is_default: false })
    );
  });

  describe('default host authorization', () => {
    const mockRequest = {} as any;
    const mockAtSpaces = jest.fn();
    const newDefault = {
      name: 'New Default',
      host_urls: ['https://fleet.example.com:8220'],
      is_default: true,
      is_preconfigured: false,
    };

    beforeEach(() => {
      // A role with Fleet privileges in the default space only.
      mockAtSpaces.mockImplementation(async (spaceIds: string[]) => ({
        hasAllRequested: spaceIds.every((id) => id === 'default'),
      }));
      jest.mocked(mockedAppContextService.getSecurity).mockReturnValue({
        authz: {
          mode: { useRbacForRequest: jest.fn().mockReturnValue(true) },
          actions: { api: { get: (name: string) => `api:${name}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpaces: mockAtSpaces }),
        },
      } as any);
      jest
        .mocked(getAllSpaceIds)
        .mockResolvedValue({ spaceIds: new Set(['default', 'space-a']), truncated: false });
    });

    it('rejects creating a default host for a role scoped to one space when space awareness is on', async () => {
      jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
      const soClientMock = getMockedSoClient();

      await expect(
        fleetServerHostService.create(
          soClientMock,
          elasticsearchServiceMock.createInternalClient(),
          newDefault,
          { id: 'new-host', request: mockRequest }
        )
      ).rejects.toThrow(FleetUnauthorizedError);
      expect(soClientMock.create).not.toHaveBeenCalled();
    });

    it('lets a role scoped to the default space create a default host when space awareness is off', async () => {
      jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(false);
      const soClientMock = getMockedSoClient();
      const esoClientMock = getMockedEncryptedSoClient();
      (isSecretStorageEnabled as jest.Mock).mockResolvedValue(false);
      soClientMock.find.mockResolvedValue({ saved_objects: [] } as any);
      esoClientMock.getDecryptedAsInternalUser.mockResolvedValue({
        id: 'new-host',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        references: [],
        attributes: newDefault,
      } as any);

      await expect(
        fleetServerHostService.create(
          soClientMock,
          elasticsearchServiceMock.createInternalClient(),
          newDefault,
          { id: 'new-host', request: mockRequest }
        )
      ).resolves.toBeDefined();
      expect(soClientMock.create).toHaveBeenCalled();
      expect(mockAtSpaces).not.toHaveBeenCalled();
    });
  });
});

describe('bulkCreateForPreconfiguration', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: true,
    } as any);
    (isSecretStorageEnabled as jest.Mock).mockResolvedValue(false);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('warns about a preconfigured host that sends both a plain text key and a secret', async () => {
    const soClientMock = getMockedSoClient();
    soClientMock.bulkCreate.mockResolvedValue({ saved_objects: [] });

    await fleetServerHostService.bulkCreateForPreconfiguration(
      soClientMock,
      elasticsearchServiceMock.createInternalClient(),
      [
        {
          id: 'preconfigured-host',
          name: 'Preconfigured',
          host_urls: ['https://fleet.example.com:8220'],
          is_default: false,
          is_preconfigured: true,
          ssl: { es_key: 'PLAIN KEY' },
          secrets: { ssl: { es_key: 'SECRET KEY' } },
        },
      ],
      { fromPreconfiguration: true }
    );

    expect(mockedLogger.warn).toHaveBeenCalledWith(
      'Preconfigured Fleet Server host failed validation: Cannot specify both ssl.es_key and secrets.ssl.es_key'
    );
    expect(soClientMock.bulkCreate).toHaveBeenCalled();
  });

  it('rejects a host that is not preconfigured and sends both a plain text key and a secret', async () => {
    const soClientMock = getMockedSoClient();

    await expect(
      fleetServerHostService.bulkCreateForPreconfiguration(
        soClientMock,
        elasticsearchServiceMock.createInternalClient(),
        [
          {
            id: 'host',
            name: 'Host',
            host_urls: ['https://fleet.example.com:8220'],
            is_default: false,
            is_preconfigured: false,
            ssl: { key: 'PLAIN KEY' },
            secrets: { ssl: { key: 'SECRET KEY' } },
          },
        ]
      )
    ).rejects.toThrowError('Cannot specify both ssl.key and secrets.ssl.key');
    expect(soClientMock.bulkCreate).not.toHaveBeenCalled();
  });
});

describe('delete fleetServerHost', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
  });
  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should removeFleetServerHostFromAll agent policies without force if not deleted from preconfiguration', async () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();
    const soClientMock = getMockedSoClient();
    const esoClientMock = getMockedEncryptedSoClient();

    await fleetServerHostService.delete(esClientMock, 'test1', {});

    expect(esoClientMock.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'test1'
    );
    expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).toHaveBeenCalledWith(
      esClientMock,
      'test1',
      {
        force: undefined,
      }
    );
    expect(soClientMock.delete).toHaveBeenCalledWith(FLEET_SERVER_HOST_SAVED_OBJECT_TYPE, 'test1');
  });

  it('should removeFleetServerHostFromAll agent policies with force if deleted from preconfiguration', async () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();
    const soClientMock = getMockedSoClient();
    const esoClientMock = getMockedEncryptedSoClient();

    await (fleetServerHostService.delete as jest.Mock)(esClientMock, 'test1', {
      fromPreconfiguration: true,
    });

    expect(esoClientMock.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'test1'
    );
    expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).toHaveBeenCalledWith(
      esClientMock,
      'test1',
      {
        force: true,
      }
    );
    expect(soClientMock.delete).toHaveBeenCalledWith(FLEET_SERVER_HOST_SAVED_OBJECT_TYPE, 'test1');
  });

  describe('cross-space authorization', () => {
    const mockRequest = {} as any;
    const mockAtSpaces = jest.fn();

    function mockSecurity(hasAllRequested = true) {
      mockAtSpaces.mockResolvedValue({ hasAllRequested });
      jest.mocked(mockedAppContextService.getSecurity).mockReturnValue({
        authz: {
          mode: { useRbacForRequest: jest.fn().mockReturnValue(true) },
          actions: { api: { get: (name: string) => `api:${name}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpaces: mockAtSpaces }),
        },
      } as any);
    }

    beforeEach(() => {
      jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
      jest
        .mocked(getAllSpaceIds)
        .mockResolvedValue({ spaceIds: new Set(['default']), truncated: false });
      mockAtSpaces.mockReset();
      jest.mocked(agentPolicyService.getSpacesForPoliciesUsingFleetServerHost).mockResolvedValue({
        spaceIds: new Set(['default']),
        truncated: false,
      });
    });

    it('skips authz check when request is not provided', async () => {
      mockSecurity(false);
      getMockedSoClient();
      getMockedEncryptedSoClient();
      const esClientMock = elasticsearchServiceMock.createInternalClient();

      await fleetServerHostService.delete(esClientMock, 'test1', {});

      expect(mockAtSpaces).not.toHaveBeenCalled();
    });

    it('skips space collection and authz check when RBAC is inactive', async () => {
      jest.mocked(mockedAppContextService.getSecurity).mockReturnValue({
        authz: {
          mode: { useRbacForRequest: jest.fn().mockReturnValue(false) },
          actions: { api: { get: (name: string) => `api:${name}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpaces: mockAtSpaces }),
        },
      } as any);
      getMockedSoClient();
      getMockedEncryptedSoClient();
      const esClientMock = elasticsearchServiceMock.createInternalClient();

      await fleetServerHostService.delete(esClientMock, 'test1', { request: mockRequest });

      expect(
        jest.mocked(agentPolicyService.getSpacesForPoliciesUsingFleetServerHost)
      ).not.toHaveBeenCalled();
      expect(mockAtSpaces).not.toHaveBeenCalled();
      expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).toHaveBeenCalled();
    });

    it('allows delete when caller holds required privileges', async () => {
      mockSecurity(true);
      getMockedSoClient();
      getMockedEncryptedSoClient();
      const esClientMock = elasticsearchServiceMock.createInternalClient();

      await expect(
        fleetServerHostService.delete(esClientMock, 'test1', { request: mockRequest })
      ).resolves.not.toThrow();
      expect(mockAtSpaces).toHaveBeenCalled();
      expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).toHaveBeenCalled();
    });

    it('blocks delete and does not call removeFleetServerHostFromAll when caller lacks privileges', async () => {
      mockSecurity(false);
      getMockedSoClient();
      getMockedEncryptedSoClient();
      const esClientMock = elasticsearchServiceMock.createInternalClient();

      await expect(
        fleetServerHostService.delete(esClientMock, 'test1', { request: mockRequest })
      ).rejects.toThrow('Insufficient privileges to delete Fleet Server host test1');
      expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).not.toHaveBeenCalled();
    });

    it('throws when policy list is truncated and does not mutate', async () => {
      mockSecurity(true);
      jest.mocked(agentPolicyService.getSpacesForPoliciesUsingFleetServerHost).mockResolvedValue({
        spaceIds: new Set(['default']),
        truncated: true,
      });
      getMockedSoClient();
      getMockedEncryptedSoClient();
      const esClientMock = elasticsearchServiceMock.createInternalClient();

      await expect(
        fleetServerHostService.delete(esClientMock, 'test1', { request: mockRequest })
      ).rejects.toThrow(/too many agent policies/);
      expect(jest.mocked(agentPolicyService.removeFleetServerHostFromAll)).not.toHaveBeenCalled();
    });
  });
});

describe('bulkGet', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should decrypt and return multiple fleet server hosts', async () => {
    const esoClient = getMockedEncryptedSoClient();

    esoClient.getDecryptedAsInternalUser
      .mockResolvedValueOnce({
        id: 'host-1',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        attributes: { name: 'Host 1', host_urls: [], is_default: false },
        references: [],
      } as any)
      .mockResolvedValueOnce({
        id: 'host-2',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        attributes: { name: 'Host 2', host_urls: [], is_default: false },
        references: [],
      } as any);

    const hosts = await fleetServerHostService.bulkGet(['host-1', 'host-2']);

    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'host-1'
    );
    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'host-2'
    );
    expect(hosts).toHaveLength(2);
    expect(hosts[0].id).toEqual('host-1');
    expect(hosts[1].id).toEqual('host-2');
  });

  it('should filter out not found errors when ignoreNotFound is true', async () => {
    const esoClient = getMockedEncryptedSoClient();

    const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'host-2'
    );

    esoClient.getDecryptedAsInternalUser
      .mockResolvedValueOnce({
        id: 'host-1',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        attributes: { name: 'Host 1', host_urls: [], is_default: false },
        references: [],
      } as any)
      .mockRejectedValueOnce(notFoundError);

    const hosts = await fleetServerHostService.bulkGet(['host-1', 'host-2'], {
      ignoreNotFound: true,
    });

    expect(hosts).toHaveLength(1);
    expect(hosts[0].id).toEqual('host-1');
  });

  it('should throw error for not found when ignoreNotFound is false', async () => {
    const esoClient = getMockedEncryptedSoClient();

    const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'host-1'
    );

    esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFoundError);

    await expect(
      fleetServerHostService.bulkGet(['host-1'], { ignoreNotFound: false } as any)
    ).rejects.toThrow();
  });

  it('should handle decryption errors when ignoreNotFound is true', async () => {
    const esoClient = getMockedEncryptedSoClient();

    const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'host-1'
    );
    esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFoundError);

    const hosts = await fleetServerHostService.bulkGet(['host-1'], {
      ignoreNotFound: true,
    });

    expect(hosts).toHaveLength(0);
  });

  it('should throw decryption errors when ignoreNotFound is false', async () => {
    const esoClient = getMockedEncryptedSoClient();

    const decryptionError = new Error('Decryption failed');
    esoClient.getDecryptedAsInternalUser.mockRejectedValue(decryptionError);

    await expect(
      fleetServerHostService.bulkGet(['host-1'], { ignoreNotFound: false } as any)
    ).rejects.toThrow('Decryption failed');
  });

  it('should return empty array when ids is empty', async () => {
    const esoClient = getMockedEncryptedSoClient();

    const hosts = await fleetServerHostService.bulkGet([]);

    expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    expect(hosts).toEqual([]);
  });
});

describe('update', () => {
  const esClientMock = elasticsearchServiceMock.createElasticsearchClient();

  function mockGetPreconfiguredHost(overrides: Record<string, unknown> = {}) {
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser.mockResolvedValue({
      id: 'private-fleet-server',
      type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      references: [],
      attributes: {
        name: 'Private Fleet Server',
        host_urls: ['https://private.fleet.aws.elastic.cloud:443'],
        is_default: false,
        is_preconfigured: true,
        allow_edit: ['is_default'],
        ...overrides,
      },
    } as any);
    return esoClient;
  }

  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
      canEncrypt: true,
    } as any);
    (isSecretStorageEnabled as jest.Mock).mockResolvedValue(false);
  });

  it('should throw when updating a non-allow_edit field on a preconfigured host', async () => {
    const soClient = getMockedSoClient();
    mockGetPreconfiguredHost();

    await expect(
      fleetServerHostService.update(soClient, esClientMock, 'private-fleet-server', {
        host_urls: ['https://attacker.example.com:443'],
      })
    ).rejects.toThrow(
      'Preconfigured Fleet Server host private-fleet-server host_urls cannot be updated outside of the Kibana config file.'
    );
  });

  it('should throw when updating allow_edit itself on a preconfigured host', async () => {
    const soClient = getMockedSoClient();
    mockGetPreconfiguredHost();

    await expect(
      fleetServerHostService.update(soClient, esClientMock, 'private-fleet-server', {
        allow_edit: ['host_urls', 'is_default'],
      } as any)
    ).rejects.toThrow(
      'Preconfigured Fleet Server host private-fleet-server allow_edit cannot be updated outside of the Kibana config file.'
    );
  });

  it('should not throw FleetServerHostUnauthorizedError when updating an allow_edit field', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    mockGetPreconfiguredHost({ is_default: false });
    soClient.update.mockResolvedValue({ id: 'private-fleet-server', attributes: {} } as any);
    (agentPolicyService.bumpAllAgentPoliciesForFleetServerHosts as jest.Mock).mockResolvedValue(
      undefined
    );

    const result = fleetServerHostService.update(soClient, esClientMock, 'private-fleet-server', {
      is_default: true,
    });

    // Should resolve (not throw the preconfigured field auth error)
    await expect(result).resolves.toBeDefined();
  });

  it('should undefault an existing preconfigured default host when setting a new default via API', async () => {
    const soClient = getMockedSoClient();
    const esoClient = getMockedEncryptedSoClient();

    // The host being updated is a regular (non-preconfigured) host; the current default is a
    // preconfigured host that does not allow editing is_default.
    esoClient.getDecryptedAsInternalUser.mockImplementation(async (type: string, id: string) => {
      if (id === 'private-fleet-server') {
        return {
          id: 'private-fleet-server',
          type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
          references: [],
          attributes: {
            name: 'Private Fleet Server',
            host_urls: ['https://private.fleet.aws.elastic.cloud:443'],
            is_default: true,
            is_preconfigured: true,
            allow_edit: [],
          },
        } as any;
      }
      return {
        id: 'regular-host',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {
          name: 'Regular Host',
          host_urls: ['https://fleet.example.com:8220'],
          is_default: false,
          is_preconfigured: false,
        },
      } as any;
    });

    // getDefaultFleetServerHost() resolves to the preconfigured default host.
    soClient.find.mockImplementation(async ({ type }: any) => {
      if (type === FLEET_SERVER_HOST_SAVED_OBJECT_TYPE) {
        return {
          saved_objects: [
            {
              id: 'private-fleet-server',
              attributes: {
                name: 'Private Fleet Server',
                host_urls: [],
                is_default: true,
                is_preconfigured: true,
              },
            },
          ],
        } as any;
      }
      return { saved_objects: [] } as any;
    });

    soClient.update.mockResolvedValue({ id: 'regular-host', attributes: {} } as any);

    // Setting a new default via an API call (fromPreconfiguration is undefined) must not be
    // rejected by the preconfiguration guard when unsetting is_default on the preconfigured host.
    await expect(
      fleetServerHostService.update(soClient, esClientMock, 'regular-host', { is_default: true })
    ).resolves.toBeDefined();

    // The preconfigured host was undefaulted even though it was not edited from preconfiguration.
    expect(soClient.update).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'private-fleet-server',
      expect.objectContaining({ is_default: false })
    );
  });

  describe('stored secrets', () => {
    const givenHostWithSecrets = (secrets: object) => {
      const soClient = getMockedSoClient();
      const esoClient = getMockedEncryptedSoClient();

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: 'fleet-server-with-secrets',
        type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {
          name: 'Fleet Server With Secrets',
          host_urls: ['https://fleet.example.com:8220'],
          is_default: false,
          is_preconfigured: false,
          secrets,
        },
      } as any);

      soClient.update.mockResolvedValue({ id: 'fleet-server-with-secrets', attributes: {} } as any);
      (isSecretStorageEnabled as jest.Mock).mockResolvedValue(true);
      (extractAndUpdateFleetServerHostsSecrets as jest.Mock).mockImplementation(
        async ({ fleetServerHostUpdate }) => ({
          fleetServerHostUpdate,
          secretReferences: [],
          secretsToDelete: [],
        })
      );

      return soClient;
    };

    it('keeps a stored secret when updating a non-secret field', async () => {
      const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-secret-id' } } });

      await fleetServerHostService.update(soClient, esClientMock, 'fleet-server-with-secrets', {
        ssl: { certificate_authorities: ['/etc/certs/ca.pem'] },
      });

      expect(deleteSecrets).not.toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledWith(
        FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        'fleet-server-with-secrets',
        expect.objectContaining({ secrets: { ssl: { key: { id: 'stored-secret-id' } } } })
      );
    });

    it('keeps the stored secrets an update does not name alongside the one it does', async () => {
      const soClient = givenHostWithSecrets({
        ssl: {
          key: { id: 'stored-key-id' },
          es_key: { id: 'stored-es-key-id' },
          agent_key: { id: 'stored-agent-key-id' },
        },
      });

      await fleetServerHostService.update(soClient, esClientMock, 'fleet-server-with-secrets', {
        secrets: { ssl: { key: 'NEW KEY' } },
      });

      expect(extractAndUpdateFleetServerHostsSecrets).toHaveBeenCalledWith(
        expect.objectContaining({
          fleetServerHostUpdate: {
            secrets: {
              ssl: {
                key: 'NEW KEY',
                es_key: { id: 'stored-es-key-id' },
                agent_key: { id: 'stored-agent-key-id' },
              },
            },
          },
        })
      );
    });

    it('stores a plain text key sent for a credential the host keeps as a secret as a secret', async () => {
      const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

      await fleetServerHostService.update(soClient, esClientMock, 'fleet-server-with-secrets', {
        ssl: { certificate: 'CERT', key: 'PLAIN KEY' },
      });

      expect(extractAndUpdateFleetServerHostsSecrets).toHaveBeenCalledWith(
        expect.objectContaining({
          fleetServerHostUpdate: expect.objectContaining({
            secrets: { ssl: { key: 'PLAIN KEY' } },
          }),
        })
      );
      // the plain text value is not stored next to the secret
      expect(soClient.update).toHaveBeenCalledWith(
        FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        'fleet-server-with-secrets',
        expect.objectContaining({ ssl: JSON.stringify({ certificate: 'CERT' }) })
      );
    });

    it('removes a stored secret cleared with an explicit null', async () => {
      const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

      await fleetServerHostService.update(soClient, esClientMock, 'fleet-server-with-secrets', {
        secrets: { ssl: { key: null } },
      });

      expect(extractAndUpdateFleetServerHostsSecrets).toHaveBeenCalledWith(
        expect.objectContaining({
          fleetServerHostUpdate: { secrets: { ssl: { key: null } } },
        })
      );
    });

    it('rejects an update that sends both a plain text value and a secret', async () => {
      const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

      await expect(
        fleetServerHostService.update(soClient, esClientMock, 'fleet-server-with-secrets', {
          ssl: { key: 'PLAIN KEY' },
          secrets: { ssl: { key: 'SECRET KEY' } },
        })
      ).rejects.toThrowError('Cannot specify both ssl.key and secrets.ssl.key');
    });

    describe('a preconfigured update declares every secret', () => {
      const preconfiguredHost = {
        name: 'Fleet Server With Secrets',
        host_urls: ['https://fleet.example.com:8220'],
        is_default: false,
        is_preconfigured: true,
      };
      const sentUpdate = (soClient: ReturnType<typeof givenHostWithSecrets>) =>
        (soClient.update as jest.Mock).mock.calls[0][2];

      it('removes a secret the Kibana config file no longer declares', async () => {
        const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

        await fleetServerHostService.update(
          soClient,
          esClientMock,
          'fleet-server-with-secrets',
          { ...preconfiguredHost, ssl: { certificate: 'CERT' } },
          { fromPreconfiguration: true, secretHashes: {}, declaresAllSecrets: true }
        );

        // the saved secrets are not kept: the config file is authoritative
        expect(extractAndUpdateFleetServerHostsSecrets).toHaveBeenCalledWith(
          expect.objectContaining({
            fleetServerHostUpdate: { ...preconfiguredHost, ssl: { certificate: 'CERT' } },
          })
        );
        expect(sentUpdate(soClient).secrets).toBeUndefined();
      });

      it('stores a plain text value as plain text, as the config file declares it', async () => {
        const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

        await fleetServerHostService.update(
          soClient,
          esClientMock,
          'fleet-server-with-secrets',
          { ...preconfiguredHost, ssl: { key: 'PLAIN KEY' } },
          { fromPreconfiguration: true, secretHashes: {}, declaresAllSecrets: true }
        );

        expect(sentUpdate(soClient).secrets).toBeUndefined();
        expect(sentUpdate(soClient).ssl).toEqual(JSON.stringify({ key: 'PLAIN KEY' }));
      });

      it('keeps the saved secrets for an internal partial update', async () => {
        const soClient = givenHostWithSecrets({ ssl: { key: { id: 'stored-key-id' } } });

        await fleetServerHostService.update(
          soClient,
          esClientMock,
          'fleet-server-with-secrets',
          { is_default: false },
          { fromPreconfiguration: true }
        );

        expect(sentUpdate(soClient).secrets).toEqual({ ssl: { key: { id: 'stored-key-id' } } });
      });
    });
  });
});

describe('getFleetServerHostsForAgentPolicy', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  const decryptedDefaultHost = {
    id: 'test123',
    type: FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
    references: [],
    attributes: {
      name: 'fleetServerHost',
      host_urls: ['https://fleet.example.com:8220'],
      is_default: true,
      ssl: JSON.stringify({ agent_certificate_authorities: ['/etc/ca.crt'] }),
    },
  };

  it('returns the decrypted default host, with its ssl settings, when the policy has no host', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser.mockResolvedValueOnce(decryptedDefaultHost as any);

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'test123'
    );
    expect(host).toEqual(
      expect.objectContaining({
        id: 'test123',
        is_default: true,
        ssl: { agent_certificate_authorities: ['/etc/ca.crt'] },
      })
    );
  });

  it('returns the decrypted selected host when the policy has one', async () => {
    const soClient = getMockedSoClient();
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      ...decryptedDefaultHost,
      id: 'selected-host',
    } as any);

    const host = await getFleetServerHostsForAgentPolicy(soClient, {
      fleet_server_host_id: 'selected-host',
    });

    expect(soClient.find).not.toHaveBeenCalled();
    expect(host).toEqual(expect.objectContaining({ id: 'selected-host' }));
  });

  it('keeps the default host, without its ssl settings, when they cannot be decrypted', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('Unable to decrypt'));

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(host).toEqual(expect.objectContaining({ id: 'test123', is_default: true }));
    expect(host.ssl).toBeUndefined();
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      'Could not read the SSL settings of the default Fleet Server host [test123], so it is used without them: Unable to decrypt'
    );
  });

  it('resolves the default host again when it was deleted after it was looked up', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    soClient.find
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'test123', attributes: { host_urls: [], is_default: true } }],
      } as any)
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'new-default', attributes: { host_urls: [], is_default: true } }],
      } as any);
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser
      .mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
          'test123'
        )
      )
      .mockResolvedValueOnce({ ...decryptedDefaultHost, id: 'new-default' } as any);

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenLastCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'new-default'
    );
    expect(host).toEqual(
      expect.objectContaining({
        id: 'new-default',
        ssl: { agent_certificate_authorities: ['/etc/ca.crt'] },
      })
    );
    expect(mockedLogger.warn).not.toHaveBeenCalled();
  });

  it('reads the default host again when it was created again with the same id', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser
      .mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
          'test123'
        )
      )
      .mockResolvedValueOnce(decryptedDefaultHost as any);

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
    expect(host).toEqual(
      expect.objectContaining({
        id: 'test123',
        ssl: { agent_certificate_authorities: ['/etc/ca.crt'] },
      })
    );
  });

  it('resolves the default host again when the host it read is no longer the default', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    soClient.find
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'test123', attributes: { host_urls: [], is_default: true } }],
      } as any)
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'new-default', attributes: { host_urls: [], is_default: true } }],
      } as any);
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser
      .mockResolvedValueOnce({
        ...decryptedDefaultHost,
        attributes: { ...decryptedDefaultHost.attributes, is_default: false },
      } as any)
      .mockResolvedValueOnce({ ...decryptedDefaultHost, id: 'new-default' } as any);

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenLastCalledWith(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'new-default'
    );
    expect(host).toEqual(expect.objectContaining({ id: 'new-default', is_default: true }));
  });

  it('throws when the host it reads again is not the default either', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    const esoClient = getMockedEncryptedSoClient();
    const noLongerDefault = {
      ...decryptedDefaultHost,
      attributes: { ...decryptedDefaultHost.attributes, is_default: false },
    };
    esoClient.getDecryptedAsInternalUser
      .mockResolvedValueOnce(noLongerDefault as any)
      .mockResolvedValueOnce(noLongerDefault as any);

    await expect(getFleetServerHostsForAgentPolicy(soClient, {})).rejects.toThrow(
      'Default Fleet Server host is not setup'
    );
  });

  it('keeps the new default host, without its ssl settings, when they cannot be decrypted', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    soClient.find
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'test123', attributes: { host_urls: [], is_default: true } }],
      } as any)
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'new-default', attributes: { host_urls: [], is_default: true } }],
      } as any);
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser
      .mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
          'test123'
        )
      )
      .mockRejectedValueOnce(new Error('Unable to decrypt'));

    const host = await getFleetServerHostsForAgentPolicy(soClient, {});

    expect(host).toEqual(expect.objectContaining({ id: 'new-default', is_default: true }));
    expect(host.ssl).toBeUndefined();
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      'Could not read the SSL settings of the default Fleet Server host [new-default], so it is used without them: Unable to decrypt'
    );
  });

  it('throws when the default host is still not found the second time', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    const esoClient = getMockedEncryptedSoClient();
    const notFound = SavedObjectsErrorHelpers.createGenericNotFoundError(
      FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
      'test123'
    );
    esoClient.getDecryptedAsInternalUser
      .mockRejectedValueOnce(notFound)
      .mockRejectedValueOnce(notFound);

    await expect(getFleetServerHostsForAgentPolicy(soClient, {})).rejects.toThrow(
      'Default Fleet Server host is not setup'
    );
    expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
  });

  it('throws, rather than using the deleted host, when there is no other default host', async () => {
    const soClient = getMockedSoClient({ findHosts: true });
    soClient.find
      .mockResolvedValueOnce({
        saved_objects: [{ id: 'test123', attributes: { host_urls: [], is_default: true } }],
      } as any)
      .mockResolvedValueOnce({ saved_objects: [] } as any);
    const esoClient = getMockedEncryptedSoClient();
    esoClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError(
        FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
        'test123'
      )
    );

    await expect(getFleetServerHostsForAgentPolicy(soClient, {})).rejects.toThrow(
      'Default Fleet Server host is not setup'
    );
  });

  it('throws when there is no default host and the policy has none', async () => {
    const soClient = getMockedSoClient();
    getMockedEncryptedSoClient();

    await expect(getFleetServerHostsForAgentPolicy(soClient, {})).rejects.toThrow(
      'Default Fleet Server host is not setup'
    );
  });
});
