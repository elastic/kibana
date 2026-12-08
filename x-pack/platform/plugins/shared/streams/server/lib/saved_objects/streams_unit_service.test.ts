/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomBytes } from 'crypto';
import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import {
  EncryptionError,
  EncryptionErrorOperation,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { Logger } from '@kbn/logging';
import { loggerMock } from '@kbn/logging-mocks';
import type { StreamsUnit } from '@kbn/streams-schema';
import { StatusError } from '../streams/errors/status_error';
import { StreamsUnitService } from './streams_unit_service';
import { createConfigDistributorClient } from '../unit_config/config_distributor_client';
import { createEncryptionKeyStore } from '../unit_config/encryption_key_store';
import { createCredentialPreparer } from '../unit_config/seal_credentials';
import { createRemoteDestinationProbe } from '../unit_config/remote_destination_probe';
import { unitValidationError } from '../unit_config/validation_verdict';
import type {
  MintDestinationApiKey,
  PrepareUnitCredentials,
  ProbeRemoteDestination,
  PublishUnitConfig,
  RemoteProbeResult,
  StoredUnitCredential,
  UnitCredential,
  ValidateUnitConfig,
} from '../unit_config/types';
import type {
  StreamsConfigurationSavedObjectAttributes,
  StreamsUiMetadataSavedObjectAttributes,
} from './streams_configuration';
import type { InvalidateApiKeysAsInternalUser, UnitApiKey } from '../unit_config/unit_api_keys';
import {
  PENDING_API_KEY_GRACE_PERIOD_MS,
  REPLACED_API_KEY_RETIREMENT_PERIOD_MS,
} from '../unit_config/unit_api_keys';

const unit: StreamsUnit.Configuration = {
  sources: [
    {
      id: 'otlp-input',
      type: 'nop',
      supported_telemetry: ['logs'],
    },
  ],
  destinations: [
    {
      id: 'es-prod',
      type: 'debug',
      supported_telemetry: ['logs'],
      config: [{ name: 'api_key', value: { credential: 'es-prod' } }],
    },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-input'] },
        { name: 'destinations', value: ['es-prod'] },
      ],
    },
  ],
};

const secrets: StreamsUnit.Secrets = { 'es-prod': 's3cret' };

const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
  'streams-configuration',
  'default'
);

const asSavedObject = <T>(
  type: string,
  attributes: T,
  { id = 'default', references = [] }: { id?: string; references?: SavedObject['references'] } = {}
): SavedObject<T> => ({
  id,
  type,
  attributes,
  references,
});

const storedConfiguration = asSavedObject<StreamsConfigurationSavedObjectAttributes>(
  'streams-configuration',
  { unit_id: 'default', unit, secrets },
  {
    references: [
      {
        name: 'streamsMetadata',
        type: 'streams-ui-metadata',
        id: 'default-streams-ui-metadata',
      },
    ],
  }
);

// Stand-in sealer: one `sealed:<name>` credential per secret, sorted by name.
const storedFor = (names: string[]): StoredUnitCredential[] =>
  [...names].sort().map((name) => ({ name, target: 'dev', ciphertext: `sealed:${name}` }));

const sealedFor = (names: string[]): UnitCredential[] =>
  storedFor(names).map(({ name, ciphertext }) => ({ name, ciphertext }));

const fakePrepareCredentials = (): jest.MockedFunction<PrepareUnitCredentials> =>
  jest.fn(async ({ secrets: toSeal }) => ({
    credentials: sealedFor(Object.keys(toSeal)),
    sealed: storedFor(Object.keys(toSeal)),
  }));

const createService = ({
  soClient,
  publishUnit,
  validateUnit,
  prepareCredentials = fakePrepareCredentials(),
  encryptedSavedObjectsClient,
  canEncrypt = true,
  logger = loggerMock.create(),
  probeRemoteDestination,
}: {
  soClient: ReturnType<typeof savedObjectsClientMock.create>;
  publishUnit?: PublishUnitConfig;
  validateUnit?: ValidateUnitConfig;
  prepareCredentials?: PrepareUnitCredentials | null;
  encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
  canEncrypt?: boolean;
  logger?: Logger;
  probeRemoteDestination?: ProbeRemoteDestination;
}) => {
  return new StreamsUnitService({
    soClient,
    logger,
    publishUnit,
    validateUnit,
    prepareCredentials: prepareCredentials ?? undefined,
    encryptedSavedObjectsClient,
    canEncrypt,
    probeRemoteDestination,
  });
};

const createSoClient = () => {
  const soClient = savedObjectsClientMock.create();
  soClient.getCurrentNamespace.mockReturnValue('default');
  return soClient;
};

describe('StreamsUnitService', () => {
  it('returns stored unit configuration and UI metadata without secrets', async () => {
    const soClient = createSoClient();
    soClient.get.mockImplementation(async (type: string) => {
      if (type === 'streams-configuration') {
        return {
          ...storedConfiguration,
          attributes: {
            ...storedConfiguration.attributes,
            first_published_at: '2026-12-01T10:00:00.000Z',
          },
        };
      }
      return asSavedObject<StreamsUiMetadataSavedObjectAttributes>(
        'streams-ui-metadata',
        { metadata: { nodes: { 'otlp-input': { x: 1, y: 2 } } } },
        { id: 'default-streams-ui-metadata' }
      );
    });
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn(),
    } as unknown as EncryptedSavedObjectsClient;

    const service = createService({ soClient, encryptedSavedObjectsClient });
    const response = await service.getUnit('default');

    expect(response).toEqual({
      unit,
      ui_metadata: { nodes: { 'otlp-input': { x: 1, y: 2 } } },
      metadata: { first_published_at: '2026-12-01T10:00:00.000Z' },
    });
    expect(response).not.toHaveProperty('secrets');
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    expect(soClient.get).toHaveBeenCalledWith('streams-configuration', 'default');
    expect(soClient.get).toHaveBeenCalledWith('streams-ui-metadata', 'default-streams-ui-metadata');
  });

  it('throws when the unit does not exist', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);

    const service = createService({ soClient });

    await expect(service.getUnit('default')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Streams unit [default] not found.',
    });
  });

  it('returns an empty unit from getUnitOrEmpty when the unit does not exist', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);

    const service = createService({ soClient });

    await expect(service.getUnitOrEmpty('default')).resolves.toEqual({
      unit: { sources: [], destinations: [], pipelines: [] },
      ui_metadata: {},
    });
  });

  it('has no first publish time for a unit stored before the attribute existed', async () => {
    const soClient = createSoClient();
    soClient.get.mockImplementation(async (type: string) => {
      if (type === 'streams-configuration') {
        return storedConfiguration;
      }
      throw notFoundError;
    });

    const response = await createService({ soClient }).getUnit('default');

    expect(response.metadata.first_published_at).toBeUndefined();
  });

  describe('first publish time', () => {
    const firstPublishedAt = '2026-12-02T09:00:00.000Z';
    const earlierPublishedAt = '2026-11-20T08:00:00.000Z';

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(firstPublishedAt) });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    /** A client where the unit is stored once it has been written, as `existing` before. */
    const createSoClientForSave = (
      existing: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined,
      order: string[] = []
    ) => {
      let written: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined;
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        const stored = written ?? existing;
        if (type === 'streams-configuration' && stored) {
          return stored;
        }
        throw notFoundError;
      });
      soClient.create.mockImplementation(async (type: string, attributes) => {
        order.push(`create:${type}`);
        if (type === 'streams-configuration') {
          written = {
            ...asSavedObject<StreamsConfigurationSavedObjectAttributes>(
              type,
              attributes as StreamsConfigurationSavedObjectAttributes
            ),
            version: 'v1',
          };
        }
        return asSavedObject(type, attributes);
      });
      soClient.update.mockImplementation(async () => {
        order.push('update');
        return {} as never;
      });
      return soClient;
    };

    const save = (service: StreamsUnitService) =>
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });

    it('is stamped with a partial update once the first publish succeeds', async () => {
      const order: string[] = [];
      const soClient = createSoClientForSave(undefined, order);
      const publishUnit = jest.fn().mockImplementation(async () => {
        order.push('publish');
      });

      await save(createService({ soClient, publishUnit }));

      expect(order.slice(0, 3)).toEqual(['create:streams-configuration', 'publish', 'update']);
      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { first_published_at: firstPublishedAt },
        { version: 'v1' }
      );
      expect(soClient.create).toHaveBeenNthCalledWith(
        1,
        'streams-configuration',
        expect.not.objectContaining({ first_published_at: expect.anything() }),
        expect.anything()
      );
    });

    it('is stamped when the first save replaces a key-only document', async () => {
      const keyOnly = asSavedObject<StreamsConfigurationSavedObjectAttributes>(
        'streams-configuration',
        {
          unit_id: 'default',
          unit: { sources: [], destinations: [], pipelines: [] },
          secrets: {},
          key_only: true,
        },
        { id: 'default' }
      );
      const soClient = createSoClientForSave(keyOnly);

      await save(createService({ soClient, publishUnit: jest.fn().mockResolvedValue(undefined) }));

      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { first_published_at: firstPublishedAt },
        expect.anything()
      );
    });

    it('is not stamped when the publish fails', async () => {
      const soClient = createSoClientForSave(undefined);
      const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

      await expect(save(createService({ soClient, publishUnit }))).rejects.toThrow(
        'distributor down'
      );

      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is kept by a later save, which does not stamp again', async () => {
      const stored = asSavedObject<StreamsConfigurationSavedObjectAttributes>(
        'streams-configuration',
        { ...storedConfiguration.attributes, first_published_at: earlierPublishedAt },
        { references: storedConfiguration.references }
      );
      const soClient = createSoClientForSave(stored);

      await save(createService({ soClient, publishUnit: jest.fn().mockResolvedValue(undefined) }));

      expect(soClient.create).toHaveBeenNthCalledWith(
        1,
        'streams-configuration',
        expect.objectContaining({ first_published_at: earlierPublishedAt }),
        expect.anything()
      );
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('keeps the source creation ids through a save and through the first publish stamp', async () => {
      const sourceCreationIds = { 'otlp-input': 'created-1' };
      const storedWith = (attributes: Partial<StreamsConfigurationSavedObjectAttributes>) =>
        asSavedObject<StreamsConfigurationSavedObjectAttributes>(
          'streams-configuration',
          { ...storedConfiguration.attributes, ...attributes },
          { references: storedConfiguration.references }
        );
      const publishUnit = jest.fn().mockResolvedValue(undefined);

      const published = createSoClientForSave(
        storedWith({
          first_published_at: earlierPublishedAt,
          source_creation_ids: sourceCreationIds,
        })
      );
      await save(createService({ soClient: published, publishUnit }));

      expect(published.create).toHaveBeenNthCalledWith(
        1,
        'streams-configuration',
        expect.objectContaining({
          first_published_at: earlierPublishedAt,
          source_creation_ids: sourceCreationIds,
        }),
        expect.anything()
      );

      const unstamped = createSoClientForSave(
        storedWith({ source_creation_ids: sourceCreationIds })
      );
      await save(createService({ soClient: unstamped, publishUnit }));

      expect(unstamped.create).toHaveBeenNthCalledWith(
        1,
        'streams-configuration',
        expect.objectContaining({ source_creation_ids: sourceCreationIds }),
        expect.anything()
      );
      expect(unstamped.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { first_published_at: firstPublishedAt },
        expect.anything()
      );
    });

    it('is stamped on the next save for a unit stored before the attribute existed', async () => {
      const soClient = createSoClientForSave(storedConfiguration);

      await save(createService({ soClient, publishUnit: jest.fn().mockResolvedValue(undefined) }));

      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { first_published_at: firstPublishedAt },
        expect.anything()
      );
    });

    it('is restored with the previous configuration when a later publish fails', async () => {
      const stored = asSavedObject<StreamsConfigurationSavedObjectAttributes>(
        'streams-configuration',
        { ...storedConfiguration.attributes, first_published_at: earlierPublishedAt },
        { references: storedConfiguration.references }
      );
      const soClient = createSoClientForSave(stored);
      const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

      await expect(save(createService({ soClient, publishUnit }))).rejects.toThrow(
        'distributor down'
      );

      expect(soClient.create).toHaveBeenLastCalledWith(
        'streams-configuration',
        expect.objectContaining({ first_published_at: earlierPublishedAt }),
        expect.anything()
      );
    });

    it('does not fail the save when stamping fails, and logs it', async () => {
      const logger = loggerMock.create();
      const soClient = createSoClientForSave(undefined);
      soClient.update.mockRejectedValue(new Error('saved object write failed'));

      await expect(
        save(
          createService({ soClient, logger, publishUnit: jest.fn().mockResolvedValue(undefined) })
        )
      ).resolves.toBeDefined();

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('first published'));
    });
  });

  it('writes the configuration saved object with secrets, publishes, then writes UI metadata', async () => {
    const order: string[] = [];
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockImplementation(async (type: string, attributes) => {
      order.push(`create:${type}`);
      return asSavedObject(type, attributes);
    });
    const publishUnit = jest.fn().mockImplementation(async () => {
      order.push('publish');
    });

    const service = createService({ soClient, publishUnit });

    await service.upsertUnit({
      unitId: 'default',
      unit,
      ui_metadata: {
        nodes: {
          'otlp-input': { x: 0, y: 0 },
          stale: { x: 1, y: 1 },
        },
      },
      secrets,
    });

    expect(order).toEqual([
      'create:streams-configuration',
      'publish',
      'create:streams-ui-metadata',
    ]);
    expect(soClient.create).toHaveBeenNthCalledWith(
      1,
      'streams-configuration',
      {
        unit_id: 'default',
        unit,
        secrets,
        sealed_credentials: storedFor(['es-prod']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      },
      {
        id: 'default',
        overwrite: false,
        initialNamespaces: ['*'],
        references: [
          {
            name: 'streamsMetadata',
            type: 'streams-ui-metadata',
            id: 'default-streams-ui-metadata',
          },
        ],
      }
    );
    expect(publishUnit).toHaveBeenCalledWith({
      unitId: 'default',
      unit,
      credentials: sealedFor(['es-prod']),
    });
    expect(soClient.create).toHaveBeenNthCalledWith(
      2,
      'streams-ui-metadata',
      {
        metadata: {
          nodes: {
            'otlp-input': { x: 0, y: 0 },
          },
        },
      },
      {
        id: 'default-streams-ui-metadata',
        overwrite: true,
        initialNamespaces: ['*'],
      }
    );
  });

  it.each([
    ['revokes', 0, {}],
    ['reports', 1, { api_keys_may_remain: true }],
  ])(
    '%s the keys the unit no longer uses after publishing, even when the UI metadata write then fails',
    async (_, errorCount, leftover) => {
      const order: string[] = [];
      const removedKey: UnitApiKey = {
        key_id: 'key-removed',
        component_type: 'destination',
        component_id: 'removed-dest',
        created_at: '2026-11-03T00:00:00.000Z',
      };
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration') {
          return {
            ...storedConfiguration,
            attributes: { ...storedConfiguration.attributes, api_keys: [removedKey] },
          };
        }
        throw notFoundError;
      });
      soClient.create.mockImplementation(async (type: string, attributes) => {
        if (type === 'streams-ui-metadata') {
          throw new Error('metadata write failed');
        }
        return asSavedObject(type, attributes);
      });
      const publishUnit = jest.fn().mockImplementation(async () => {
        order.push('publish');
      });
      const invalidateApiKeys = jest.fn(async (ids: string[]) => {
        order.push('revoke');
        return {
          invalidated_api_keys: errorCount === 0 ? ids : [],
          previously_invalidated_api_keys: [],
          error_count: errorCount,
        };
      });

      const service = new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        publishUnit,
        prepareCredentials: fakePrepareCredentials(),
        canEncrypt: true,
        invalidateApiKeys,
      });

      await expect(
        service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets })
      ).resolves.toEqual({
        added_source_creation_ids: {},
        ...leftover,
        ui_metadata_not_persisted: true,
      });
      expect(invalidateApiKeys).toHaveBeenCalledWith(['key-removed']);
      expect(order).toEqual(['publish', 'revoke']);
    }
  );

  it('keeps stored secrets when the PUT omits them', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(new Error('should decrypt rather than use stripped get'));
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue(storedConfiguration),
    } as unknown as EncryptedSavedObjectsClient;
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });

    await service.upsertUnit({
      unitId: 'default',
      unit,
      ui_metadata: {},
    });

    expect(soClient.create).toHaveBeenCalledWith(
      'streams-configuration',
      {
        unit_id: 'default',
        unit,
        secrets,
        sealed_credentials: storedFor(['es-prod']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      },
      expect.anything()
    );
    expect(publishUnit).toHaveBeenCalledWith({
      unitId: 'default',
      unit,
      credentials: sealedFor(['es-prod']),
    });
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      'streams-configuration',
      'default',
      { namespace: 'default' }
    );
  });

  it('overlays newly sent secrets onto the stored bag', async () => {
    const soClient = createSoClient();
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue(storedConfiguration),
    } as unknown as EncryptedSavedObjectsClient;
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });
    const unitWithS3: StreamsUnit.Configuration = {
      ...unit,
      destinations: [
        ...unit.destinations,
        {
          id: 's3-archive',
          type: 's3',
          supported_telemetry: ['logs'],
          config: [{ name: 'secret_access_key', value: { credential: 's3-archive' } }],
        },
      ],
    };

    await service.upsertUnit({
      unitId: 'default',
      unit: unitWithS3,
      ui_metadata: {},
      secrets: { 's3-archive': 'bucket' },
    });

    expect(soClient.create).toHaveBeenCalledWith(
      'streams-configuration',
      {
        unit_id: 'default',
        unit: unitWithS3,
        secrets: { 'es-prod': 's3cret', 's3-archive': 'bucket' },
        sealed_credentials: storedFor(['es-prod', 's3-archive']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      },
      expect.anything()
    );
  });

  it('prunes a stored secret after the node that referenced it is deleted', async () => {
    const soClient = createSoClient();
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        ...storedConfiguration,
        attributes: {
          ...storedConfiguration.attributes,
          secrets: { ...secrets, 'deleted-dest': 'stale' },
        },
      }),
    } as unknown as EncryptedSavedObjectsClient;
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });

    await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {} });

    expect(soClient.create).toHaveBeenCalledWith(
      'streams-configuration',
      {
        unit_id: 'default',
        unit,
        secrets,
        sealed_credentials: storedFor(['es-prod']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      },
      expect.anything()
    );
    expect(publishUnit).toHaveBeenCalledWith({
      unitId: 'default',
      unit,
      credentials: sealedFor(['es-prod']),
    });
  });

  it('rejects a request secret that no config value references with 400', async () => {
    const soClient = createSoClient();
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue(storedConfiguration),
    } as unknown as EncryptedSavedObjectsClient;
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
        secrets: { 'es-prod': 'new', unknown: 'typed-value' },
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message:
        'Streams unit secrets must be referenced by a { credential: <name> } config value: unknown',
    });
    expect(soClient.create).not.toHaveBeenCalled();
    expect(publishUnit).not.toHaveBeenCalled();
  });

  const unitReferencing = (value: unknown): StreamsUnit.Configuration => ({
    ...unit,
    destinations: [{ ...unit.destinations[0], config: [{ name: 'api_key', value }] }],
  });

  it.each([
    ['a plain string config value', 'es-prod'],
    ['an object with extra keys', { credential: 'es-prod', extra: 1 }],
    ['a non-string credential', { credential: 1 }],
  ])('does not treat %s as a reference', async (_, value) => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit: unitReferencing(value),
        ui_metadata: {},
        secrets: { 'es-prod': 'x' },
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(soClient.create).not.toHaveBeenCalled();
    expect(publishUnit).not.toHaveBeenCalled();
  });

  it.each([
    ['a regular name', 'es-prod'],
    ['an Object.prototype name', 'constructor'],
  ])('rejects a reference to %s with no request or stored secret with 400', async (_, name) => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    const publishUnit = jest.fn().mockResolvedValue(undefined);

    const service = createService({ soClient, publishUnit });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit: unitReferencing({ credential: name }),
        ui_metadata: {},
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: `Streams unit references credentials that have no secret: ${name}`,
    });
    expect(soClient.create).not.toHaveBeenCalled();
    expect(publishUnit).not.toHaveBeenCalled();
  });

  it('shares one secret between nodes that reference the same name', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const publishUnit = jest.fn().mockResolvedValue(undefined);
    const sharedUnit: StreamsUnit.Configuration = {
      ...unit,
      destinations: ['es-a', 'es-b'].map((id) => ({
        id,
        type: 'debug',
        supported_telemetry: ['logs'],
        config: [{ name: 'api_key', value: { credential: 'es-shared' } }],
      })),
    };

    const service = createService({ soClient, publishUnit });

    await service.upsertUnit({
      unitId: 'default',
      unit: sharedUnit,
      ui_metadata: {},
      secrets: { 'es-shared': 'x' },
    });

    expect(soClient.create).toHaveBeenCalledWith(
      'streams-configuration',
      {
        unit_id: 'default',
        unit: sharedUnit,
        secrets: { 'es-shared': 'x' },
        sealed_credentials: storedFor(['es-shared']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      },
      expect.anything()
    );
    expect(publishUnit).toHaveBeenCalledWith({
      unitId: 'default',
      unit: sharedUnit,
      credentials: sealedFor(['es-shared']),
    });
  });

  it('drops all secrets from a unit without component lists', async () => {
    const soClient = createSoClient();
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue(storedConfiguration),
    } as unknown as EncryptedSavedObjectsClient;
    const publishUnit = jest.fn().mockResolvedValue(undefined);
    const bareUnit = { pipelines: [] } as unknown as StreamsUnit.Configuration;

    const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });

    await service.upsertUnit({ unitId: 'default', unit: bareUnit, ui_metadata: {} });

    expect(publishUnit).toHaveBeenCalledWith({
      unitId: 'default',
      unit: bareUnit,
      credentials: [],
    });
  });

  it('prepares once, then validates, writes, and publishes with the same credentials', async () => {
    const order: string[] = [];
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockImplementation(async (type: string, attributes) => {
      order.push(`create:${type}`);
      return asSavedObject(type, attributes);
    });
    const prepareCredentials = jest.fn(async () => {
      order.push('prepare');
      return { credentials: sealedFor(['es-prod']), sealed: storedFor(['es-prod']) };
    });
    const validateUnit = jest.fn(async () => {
      order.push('validate');
      return {};
    });
    const publishUnit = jest.fn(async () => {
      order.push('publish');
    });

    const service = createService({ soClient, publishUnit, validateUnit, prepareCredentials });

    await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });

    expect(order).toEqual([
      'prepare',
      'validate',
      'create:streams-configuration',
      'publish',
      'create:streams-ui-metadata',
    ]);
    expect(prepareCredentials).toHaveBeenCalledTimes(1);
    expect(prepareCredentials).toHaveBeenCalledWith({
      secrets,
      previous: { secrets: {}, sealed: [] },
    });
    const [[{ credentials: validated }]] = validateUnit.mock.calls as unknown as Array<
      [{ credentials: UnitCredential[] }]
    >;
    const [[{ credentials: published }]] = publishUnit.mock.calls as unknown as Array<
      [{ credentials: UnitCredential[] }]
    >;
    expect(validated).toBe(published);
  });

  it('writes nothing when validation fails', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    const validateUnit = jest.fn().mockRejectedValue(new StatusError('invalid unit', 400));
    const publishUnit = jest.fn();

    const service = createService({ soClient, publishUnit, validateUnit });

    await expect(
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(soClient.create).not.toHaveBeenCalled();
    expect(soClient.delete).not.toHaveBeenCalled();
    expect(publishUnit).not.toHaveBeenCalled();
  });

  it('seals, validates, writes and publishes nothing when the stored document fails to decrypt', async () => {
    const soClient = createSoClient();
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest
        .fn()
        .mockRejectedValue(
          new EncryptionError(
            'Unable to decrypt attribute "secrets"',
            'secrets',
            EncryptionErrorOperation.Decryption
          )
        ),
    } as unknown as EncryptedSavedObjectsClient;
    const prepareCredentials = fakePrepareCredentials();
    const validateUnit = jest.fn();
    const publishUnit = jest.fn();

    const service = createService({
      soClient,
      publishUnit,
      validateUnit,
      prepareCredentials,
      encryptedSavedObjectsClient,
    });

    await expect(
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {} })
    ).rejects.toBeInstanceOf(EncryptionError);
    expect(prepareCredentials).not.toHaveBeenCalled();
    expect(validateUnit).not.toHaveBeenCalled();
    expect(soClient.create).not.toHaveBeenCalled();
    expect(soClient.delete).not.toHaveBeenCalled();
    expect(publishUnit).not.toHaveBeenCalled();
  });

  it('rejects with 503 before validating when secrets exist and no preparer is configured', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    const validateUnit = jest.fn();

    const service = createService({ soClient, validateUnit, prepareCredentials: null });

    await expect(
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets })
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(validateUnit).not.toHaveBeenCalled();
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('skips the preparer for a unit without secrets', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const prepareCredentials = fakePrepareCredentials();
    const validateUnit = jest.fn().mockResolvedValue({});
    const unitWithoutSecrets = unitReferencing('plain');

    const service = createService({ soClient, validateUnit, prepareCredentials });

    await service.upsertUnit({ unitId: 'default', unit: unitWithoutSecrets, ui_metadata: {} });

    expect(prepareCredentials).not.toHaveBeenCalled();
    expect(validateUnit).toHaveBeenCalledWith({ unit: unitWithoutSecrets, credentials: [] });
  });

  it('rejects with 500 when the preparer does not return one credential per secret', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    const prepareCredentials = jest.fn().mockResolvedValue({ credentials: [], sealed: [] });

    const service = createService({ soClient, prepareCredentials });

    await expect(
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets })
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('returns the validation result', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const validateUnit = jest.fn().mockResolvedValue({ compiled_config: 'receivers: {}' });

    const service = createService({ soClient, validateUnit });

    await expect(
      service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets })
    ).resolves.toEqual({
      compiled_config: 'receivers: {}',
      added_source_creation_ids: { 'otlp-input': expect.any(String) },
    });
  });

  describe('validateUpsert', () => {
    const warning: StreamsUnit.Diagnostic = {
      severity: 'warning',
      code: 'unused_field',
      message: 'field is unused',
    };
    const error: StreamsUnit.Diagnostic = {
      severity: 'error',
      code: 'unknown_reference',
      message: 'pipeline main references unknown destination missing',
      path: '/pipelines/0/config/1',
    };

    type Destination = StreamsUnit.Configuration['destinations'][number];

    const remoteDestination = (id: string): Destination => ({
      id,
      type: 'remote_elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'endpoint', value: 'https://abc.elastic.cloud' },
        { name: 'api_key', value: { credential: `${id}-api-key` } },
      ],
    });
    const remoteUnit: StreamsUnit.Configuration = {
      ...unit,
      destinations: [remoteDestination('remote-1')],
    };
    const remoteSecrets: StreamsUnit.Secrets = { 'remote-1-api-key': 'REMOTE-KEY' };
    const unverifiedRemote = {
      destination_id: 'remote-1',
      host: 'abc.elastic.cloud',
      reason: 'unexpected_status',
      status: 503,
    };

    const setup = ({
      validateUnit = jest.fn().mockResolvedValue({}),
      probeRemoteDestination,
      stored,
      canEncrypt = true,
      prepareCredentials = fakePrepareCredentials(),
    }: {
      validateUnit?: jest.Mock;
      probeRemoteDestination?: ProbeRemoteDestination;
      stored?: SavedObject<StreamsConfigurationSavedObjectAttributes>;
      canEncrypt?: boolean;
      prepareCredentials?: jest.MockedFunction<PrepareUnitCredentials>;
    } = {}) => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration' && stored) {
          return stored;
        }
        throw notFoundError;
      });
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn(async () => {
          if (!stored) {
            throw notFoundError;
          }
          return stored;
        }),
      } as unknown as EncryptedSavedObjectsClient;
      const publishUnit = jest.fn();
      const invalidateApiKeys = jest.fn();
      const service = new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        validateUnit,
        publishUnit,
        prepareCredentials,
        encryptedSavedObjectsClient,
        canEncrypt,
        invalidateApiKeys,
        probeRemoteDestination,
      });

      const expectNothingWritten = () => {
        expect(soClient.create).not.toHaveBeenCalled();
        expect(soClient.update).not.toHaveBeenCalled();
        expect(soClient.delete).not.toHaveBeenCalled();
        expect(publishUnit).not.toHaveBeenCalled();
        expect(invalidateApiKeys).not.toHaveBeenCalled();
      };

      return { service, validateUnit, prepareCredentials, expectNothingWritten };
    };

    it('returns a valid verdict without writing, publishing or revoking keys', async () => {
      const { service, validateUnit, expectNothingWritten } = setup({
        validateUnit: jest.fn().mockResolvedValue({ compiled_config: 'receivers: {}' }),
      });

      await expect(service.validateUpsert({ unitId: 'default', unit, secrets })).resolves.toEqual({
        valid: true,
        diagnostics: [],
      });
      expect(validateUnit).toHaveBeenCalledWith({ unit, credentials: sealedFor(['es-prod']) });
      expectNothingWritten();
    });

    it('returns the warnings of a valid unit', async () => {
      const { service } = setup({
        validateUnit: jest.fn().mockResolvedValue({ diagnostics: [warning] }),
      });

      await expect(service.validateUpsert({ unitId: 'default', unit, secrets })).resolves.toEqual({
        valid: true,
        diagnostics: [warning],
      });
    });

    it('returns an invalid verdict with every diagnostic instead of throwing', async () => {
      const { service, expectNothingWritten } = setup({
        validateUnit: jest.fn().mockRejectedValue(unitValidationError([error, warning])),
      });

      await expect(service.validateUpsert({ unitId: 'default', unit, secrets })).resolves.toEqual({
        valid: false,
        diagnostics: [error, warning],
      });
      expectNothingWritten();
    });

    it('rethrows a validation failure that carries no verdict', async () => {
      const failure = new StatusError('Failed to validate Streams unit: 413 too large', 413);
      const { service } = setup({ validateUnit: jest.fn().mockRejectedValue(failure) });

      await expect(service.validateUpsert({ unitId: 'default', unit, secrets })).rejects.toBe(
        failure
      );
    });

    it('validates with the stored secrets merged in, as the save does', async () => {
      const { service, validateUnit, prepareCredentials, expectNothingWritten } = setup({
        stored: storedConfiguration,
      });

      await service.validateUpsert({ unitId: 'default', unit });

      expect(prepareCredentials).toHaveBeenCalledWith({
        secrets,
        previous: { secrets, sealed: [] },
      });
      expect(validateUnit).toHaveBeenCalledWith({ unit, credentials: sealedFor(['es-prod']) });
      expectNothingWritten();
    });

    it.each([
      ['a valid', jest.fn().mockResolvedValue({}), true],
      ['an invalid', jest.fn().mockRejectedValue(unitValidationError([error])), false],
    ])('reports unverified remote destinations with %s verdict', async (_, validateUnit, valid) => {
      const { service, expectNothingWritten } = setup({
        validateUnit,
        probeRemoteDestination: jest.fn().mockResolvedValue({
          outcome: 'unverified',
          reason: 'unexpected_status',
          status: 503,
        }),
      });

      await expect(
        service.validateUpsert({ unitId: 'default', unit: remoteUnit, secrets: remoteSecrets })
      ).resolves.toEqual({
        valid,
        diagnostics: valid ? [] : [error],
        remote_destinations_unverified: [unverifiedRemote],
      });
      expectNothingWritten();
    });

    it.each<
      [string, { unit: StreamsUnit.Configuration; secrets?: StreamsUnit.Secrets; probe?: boolean }]
    >([
      ['a credential with no secret', { unit }],
      ['a rejected remote destination', { unit: remoteUnit, secrets: remoteSecrets, probe: true }],
    ])('answers the 400 the save answers for %s', async (_, input) => {
      const create = () =>
        setup({
          probeRemoteDestination: input.probe
            ? jest.fn().mockResolvedValue({ outcome: 'rejected', message: 'nope' })
            : undefined,
        });
      const params = { unitId: 'default', unit: input.unit, secrets: input.secrets };
      const saveError = await create()
        .service.upsertUnit(params)
        .catch((rejection: StatusError) => rejection);
      const { service, validateUnit, expectNothingWritten } = create();

      expect(saveError).toMatchObject({ statusCode: 400 });
      await expect(service.validateUpsert(params)).rejects.toMatchObject({
        statusCode: 400,
        message: (saveError as StatusError).message,
      });
      expect(validateUnit).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('answers 503 like the save when encrypted saved objects are not configured', async () => {
      const { service, validateUnit } = setup({ canEncrypt: false });

      await expect(
        service.validateUpsert({ unitId: 'default', unit, secrets })
      ).rejects.toMatchObject({
        statusCode: 503,
        message:
          'Cannot store Streams unit credentials: encrypted saved objects are not configured.',
      });
      expect(validateUnit).not.toHaveBeenCalled();
    });
  });

  describe('fixed index check', () => {
    const localUnit = (logsIndex: string): StreamsUnit.Configuration => ({
      ...unit,
      destinations: [
        {
          id: 'es-local',
          type: 'elasticsearch',
          supported_telemetry: ['logs'],
          config: [
            { name: 'api_key', value: { credential: 'es-local-api-key' } },
            { name: 'index', value: logsIndex },
          ],
        },
      ],
    });
    const localSecrets: StreamsUnit.Secrets = { 'es-local-api-key': 'local-key' };

    const soClientWith = (storedUnit?: StreamsUnit.Configuration) => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration' && storedUnit) {
          return asSavedObject<StreamsConfigurationSavedObjectAttributes>(type, {
            unit_id: 'default',
            unit: storedUnit,
            secrets: localSecrets,
          });
        }
        throw notFoundError;
      });
      soClient.create.mockImplementation(async (type: string, attributes) =>
        asSavedObject(type, attributes)
      );
      return soClient;
    };

    it('rejects a fixed index that is not an otel data stream name and stores nothing', async () => {
      const soClient = soClientWith();
      const validateUnit = jest.fn().mockResolvedValue({});
      const service = createService({ soClient, validateUnit });

      await expect(
        service.upsertUnit({
          unitId: 'default',
          unit: localUnit('logs-billing-default'),
          secrets: localSecrets,
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        message:
          'Destination [es-local] writes logs to [logs-billing-default], which is not shaped logs-<dataset>.otel-<namespace> (for example logs-billing.otel-default). Only those data streams have the OpenTelemetry index templates.',
      });
      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('saves an otel data stream name', async () => {
      const soClient = soClientWith();
      const service = createService({ soClient });

      await service.upsertUnit({
        unitId: 'default',
        unit: localUnit('logs-billing.otel-default'),
        secrets: localSecrets,
      });

      expect(soClient.create).toHaveBeenCalled();
    });

    it('keeps saving a stored unit whose fixed index did not change', async () => {
      const soClient = soClientWith(localUnit('logs-billing-default'));
      const service = createService({ soClient });

      await service.upsertUnit({
        unitId: 'default',
        unit: localUnit('logs-billing-default'),
        secrets: {},
      });

      expect(soClient.create).toHaveBeenCalled();
    });
  });

  describe('remote destination check', () => {
    type Destination = StreamsUnit.Configuration['destinations'][number];

    const REMOTE_KEY = 'SECRET-KEY-VALUE';

    const remoteDestination = (
      id = 'remote-1',
      endpoint = 'https://abc.elastic.cloud'
    ): Destination => ({
      id,
      type: 'remote_elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'endpoint', value: endpoint },
        { name: 'api_key', value: { credential: `${id}-api-key` } },
      ],
    });

    const unitWith = (destinations: Destination[]): StreamsUnit.Configuration => ({
      ...unit,
      destinations,
    });

    const remoteUnit = unitWith([remoteDestination()]);
    const remoteSecrets: StreamsUnit.Secrets = { 'remote-1-api-key': REMOTE_KEY };

    const storedWith = (
      storedUnit: StreamsUnit.Configuration,
      storedSecrets: StreamsUnit.Secrets
    ) =>
      asSavedObject<StreamsConfigurationSavedObjectAttributes>('streams-configuration', {
        unit_id: 'default',
        unit: storedUnit,
        secrets: storedSecrets,
      });

    const soClientWith = (stored?: SavedObject<StreamsConfigurationSavedObjectAttributes>) => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration' && stored) {
          return stored;
        }
        throw notFoundError;
      });
      soClient.create.mockImplementation(async (type: string, attributes) =>
        asSavedObject(type, attributes)
      );
      return soClient;
    };

    const probeReturning = (result: RemoteProbeResult) =>
      jest.fn<Promise<RemoteProbeResult>, Parameters<ProbeRemoteDestination>>(async () => result);

    it('checks a new remote with its key before validating', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const validateUnit = jest.fn().mockResolvedValue({});
      const service = createService({
        soClient: soClientWith(),
        validateUnit,
        probeRemoteDestination: probe,
      });

      await service.upsertUnit({ unitId: 'default', unit: remoteUnit, secrets: remoteSecrets });

      expect(probe).toHaveBeenCalledTimes(1);
      expect(probe).toHaveBeenCalledWith({
        endpoint: 'https://abc.elastic.cloud',
        apiKey: REMOTE_KEY,
      });
      expect(probe.mock.invocationCallOrder[0]).toBeLessThan(
        validateUnit.mock.invocationCallOrder[0]
      );
    });

    it('rejects the save and stores nothing when the check rejects', async () => {
      const soClient = soClientWith();
      const validateUnit = jest.fn().mockResolvedValue({});
      const service = createService({
        soClient,
        validateUnit,
        probeRemoteDestination: probeReturning({ outcome: 'rejected', message: 'nope' }),
      });

      await expect(
        service.upsertUnit({ unitId: 'default', unit: remoteUnit, secrets: remoteSecrets })
      ).rejects.toMatchObject({ message: 'nope', statusCode: 400 });
      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('saves and reports an unverified remote', async () => {
      const soClient = soClientWith();
      const service = createService({
        soClient,
        probeRemoteDestination: probeReturning({
          outcome: 'unverified',
          reason: 'unexpected_status',
          status: 503,
        }),
      });

      const result = await service.upsertUnit({
        unitId: 'default',
        unit: remoteUnit,
        secrets: remoteSecrets,
      });

      expect(result).toEqual(
        expect.objectContaining({
          remote_destinations_unverified: [
            {
              destination_id: 'remote-1',
              host: 'abc.elastic.cloud',
              reason: 'unexpected_status',
              status: 503,
            },
          ],
        })
      );
      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        expect.anything(),
        expect.anything()
      );
    });

    it('checks an edited endpoint with the new key sent with it', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const service = createService({
        soClient: soClientWith(storedWith(remoteUnit, remoteSecrets)),
        probeRemoteDestination: probe,
      });

      await service.upsertUnit({
        unitId: 'default',
        unit: unitWith([remoteDestination('remote-1', 'https://def.elastic.cloud')]),
        secrets: { 'remote-1-api-key': 'NEW-KEY' },
      });

      expect(probe).toHaveBeenCalledWith({
        endpoint: 'https://def.elastic.cloud',
        apiKey: 'NEW-KEY',
      });
    });

    it.each([
      ['an upsert', 'upsertUnit'],
      ['a validation', 'validateUpsert'],
    ] as const)(
      'refuses %s that would send the stored key to another cluster, without checking it',
      async (_, method) => {
        const soClient = soClientWith(storedWith(remoteUnit, remoteSecrets));
        const probe = probeReturning({ outcome: 'ok' });
        const validateUnit = jest.fn().mockResolvedValue({});
        const service = createService({ soClient, validateUnit, probeRemoteDestination: probe });

        await expect(
          service[method]({
            unitId: 'default',
            unit: unitWith([remoteDestination('remote-1', 'https://def.elastic.cloud')]),
            secrets: undefined,
          })
        ).rejects.toMatchObject({
          statusCode: 400,
          message:
            'Enter the API key again for remote Elasticsearch destinations: remote-1. A saved key is only sent to the cluster it was entered for.',
        });
        expect(probe).not.toHaveBeenCalled();
        expect(validateUnit).not.toHaveBeenCalled();
        expect(soClient.create).not.toHaveBeenCalled();
      }
    );

    const localWithRemoteKey = (id: string): Destination => ({
      id,
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [{ name: 'api_key', value: { credential: 'remote-1-api-key' } }],
    });

    it.each([
      [
        'a local destination points at it',
        unitWith([remoteDestination(), localWithRemoteKey('es-local')]),
      ],
      ['the remote destination is retyped', unitWith([localWithRemoteKey('remote-1')])],
    ])(
      'refuses a stored remote key from the PUT and _validate when %s, without checking it',
      async (_, unitToSave) => {
        const soClient = soClientWith(storedWith(remoteUnit, remoteSecrets));
        const probe = probeReturning({ outcome: 'ok' });
        const validateUnit = jest.fn().mockResolvedValue({});
        const service = createService({ soClient, validateUnit, probeRemoteDestination: probe });
        const components = unitToSave.destinations.length > 1 ? 'es-local' : 'remote-1';
        const refusal = {
          statusCode: 400,
          message: `Credential [remote-1-api-key] holds the API key of remote Elasticsearch destination [remote-1], so only that destination can reference it. It is referenced by [${components}]. Enter the API key again, or remove the other references.`,
        };

        for (const method of ['upsertUnit', 'validateUpsert'] as const) {
          await expect(
            service[method]({ unitId: 'default', unit: unitToSave, secrets: undefined })
          ).rejects.toMatchObject(refusal);
        }
        expect(probe).not.toHaveBeenCalled();
        expect(validateUnit).not.toHaveBeenCalled();
        expect(soClient.create).not.toHaveBeenCalled();
      }
    );

    it('saves a local destination that shares the remote credential when the request sends the key', async () => {
      const soClient = soClientWith(storedWith(remoteUnit, remoteSecrets));
      const service = createService({
        soClient,
        probeRemoteDestination: probeReturning({ outcome: 'ok' }),
      });

      await service.upsertUnit({
        unitId: 'default',
        unit: unitWith([remoteDestination(), localWithRemoteKey('es-local')]),
        secrets: remoteSecrets,
      });

      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        expect.objectContaining({ secrets: remoteSecrets }),
        expect.anything()
      );
    });

    it('refuses a new remote that points at the stored key of another destination', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const service = createService({
        soClient: soClientWith(storedWith(remoteUnit, remoteSecrets)),
        probeRemoteDestination: probe,
      });
      const borrowing: Destination = {
        ...remoteDestination('remote-2', 'https://def.elastic.cloud'),
        config: [
          { name: 'endpoint', value: 'https://def.elastic.cloud' },
          { name: 'api_key', value: { credential: 'remote-1-api-key' } },
        ],
      };

      await expect(
        service.upsertUnit({
          unitId: 'default',
          unit: unitWith([remoteDestination(), borrowing]),
          secrets: undefined,
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(probe).not.toHaveBeenCalled();
    });

    it('does not check an unchanged remote on an unrelated save', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const service = createService({
        soClient: soClientWith(storedWith(remoteUnit, remoteSecrets)),
        probeRemoteDestination: probe,
      });

      await service.upsertUnit({
        unitId: 'default',
        unit: unitWith([
          remoteDestination(),
          {
            id: 'es-local',
            type: 'elasticsearch',
            supported_telemetry: ['logs'],
            config: [{ name: 'api_key', value: { credential: 'es-local-api-key' } }],
          },
        ]),
        secrets: { 'es-local-api-key': 'local-key' },
      });

      expect(probe).not.toHaveBeenCalled();
    });

    it('rejects a save with more than 10 new or changed remotes without checking any', async () => {
      const soClient = soClientWith();
      const probe = probeReturning({ outcome: 'ok' });
      const ids = Array.from({ length: 11 }, (_, index) => `remote-${index}`);
      const service = createService({ soClient, probeRemoteDestination: probe });

      await expect(
        service.upsertUnit({
          unitId: 'default',
          unit: unitWith(ids.map((id) => remoteDestination(id))),
          secrets: Object.fromEntries(ids.map((id) => [`${id}-api-key`, REMOTE_KEY])),
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        message:
          'At most 10 new or changed remote Elasticsearch destinations can be checked in one save.',
      });
      expect(probe).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('rejects a 401 end to end with the real probe', async () => {
      const logger = loggerMock.create();
      const soClient = soClientWith();
      const fetchImpl = jest.fn().mockResolvedValue({ status: 401, text: async () => '' });
      const service = createService({
        soClient,
        logger,
        probeRemoteDestination: createRemoteDestinationProbe({ fetchImpl }),
      });

      const error = await service
        .upsertUnit({ unitId: 'default', unit: remoteUnit, secrets: remoteSecrets })
        .then(
          () => undefined,
          (rejection: StatusError) => rejection
        );

      expect(error).toMatchObject({
        statusCode: 400,
        message:
          'abc.elastic.cloud rejected the API key (HTTP 401). Check that the key is valid and has not expired.',
      });
      expect(soClient.create).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledWith(
        'https://abc.elastic.cloud/_prometheus/api/v1/write',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `ApiKey ${REMOTE_KEY}` }),
        })
      );
      expect(JSON.stringify({ message: error?.message, ...error })).not.toContain(REMOTE_KEY);
      expect(JSON.stringify(loggerMock.collect(logger))).not.toContain(REMOTE_KEY);
    });

    it('rejects a key with a newline end to end without sending a request', async () => {
      const logger = loggerMock.create();
      const soClient = soClientWith();
      const fetchImpl = jest.fn();
      const service = createService({
        soClient,
        logger,
        probeRemoteDestination: createRemoteDestinationProbe({ fetchImpl }),
      });

      const error = await service
        .upsertUnit({
          unitId: 'default',
          unit: remoteUnit,
          secrets: { 'remote-1-api-key': `${REMOTE_KEY}\n` },
        })
        .then(
          () => undefined,
          (rejection: StatusError) => rejection
        );

      expect(error).toMatchObject({
        statusCode: 400,
        message:
          'The API key contains characters that cannot be sent in an HTTP header. Paste the key again.',
      });
      expect(soClient.create).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(JSON.stringify({ message: error?.message, ...error })).not.toContain(REMOTE_KEY);
      expect(JSON.stringify(loggerMock.collect(logger))).not.toContain(REMOTE_KEY);
    });

    it('passes the request signal to the check of a validation and none to the check of a save', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const service = createService({ soClient: soClientWith(), probeRemoteDestination: probe });
      const { signal } = new AbortController();

      await service.validateUpsert({
        unitId: 'default',
        unit: remoteUnit,
        secrets: remoteSecrets,
        signal,
      });
      await service.upsertUnit({ unitId: 'default', unit: remoteUnit, secrets: remoteSecrets });

      expect(probe.mock.calls.map(([{ signal: probeSignal }]) => probeSignal)).toEqual([
        signal,
        undefined,
      ]);
    });

    it('stops a validation aborted during the check, without a warning or the distributor validation', async () => {
      const logger = loggerMock.create();
      const validateUnit = jest.fn().mockResolvedValue({});
      const caller = new AbortController();
      const fetchImpl = jest.fn(
        (_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise<never>((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
            caller.abort();
          })
      );
      const service = createService({
        soClient: soClientWith(),
        logger,
        validateUnit,
        probeRemoteDestination: createRemoteDestinationProbe({ fetchImpl, timeoutMs: 60_000 }),
      });

      await expect(
        service.validateUpsert({
          unitId: 'default',
          unit: remoteUnit,
          secrets: remoteSecrets,
          signal: caller.signal,
        })
      ).rejects.toMatchObject({ name: 'AbortError' });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(validateUnit).not.toHaveBeenCalled();
    });

    it('republishUnit never checks', async () => {
      const probe = probeReturning({ outcome: 'ok' });
      const soClient = soClientWith(storedWith(remoteUnit, remoteSecrets));
      const service = createService({ soClient, probeRemoteDestination: probe });

      await service.republishUnit('default');

      expect(probe).not.toHaveBeenCalled();
    });
  });

  describe('sealed credential cache', () => {
    const storedWithCache = (
      sealedCredentials: StoredUnitCredential[],
      extraSecrets: StreamsUnit.Secrets = {}
    ) => ({
      ...storedConfiguration,
      attributes: {
        ...storedConfiguration.attributes,
        secrets: { ...secrets, ...extraSecrets },
        sealed_credentials: sealedCredentials,
      },
    });

    const decryptingClient = (stored: SavedObject<StreamsConfigurationSavedObjectAttributes>) =>
      ({
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue(stored),
      }) as unknown as EncryptedSavedObjectsClient;

    it('persists the prepared blobs next to the secrets', async () => {
      const soClient = createSoClient();
      soClient.get.mockRejectedValue(notFoundError);
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));

      const service = createService({ soClient });

      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });

      expect(soClient.create.mock.calls[0][1]).toEqual({
        unit_id: 'default',
        unit,
        secrets,
        sealed_credentials: storedFor(['es-prod']),
        api_keys: [],
        source_creation_ids: { 'otlp-input': expect.any(String) },
      });
    });

    it('passes stored secrets and blobs to the preparer', async () => {
      const soClient = createSoClient();
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
      const cache = storedFor(['es-prod']);
      const prepareCredentials = fakePrepareCredentials();

      const service = createService({
        soClient,
        prepareCredentials,
        encryptedSavedObjectsClient: decryptingClient(storedWithCache(cache)),
      });

      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {} });

      expect(prepareCredentials).toHaveBeenCalledWith({
        secrets,
        previous: { secrets, sealed: cache },
      });
    });

    it('treats a configuration without a cache as having no blobs', async () => {
      const soClient = createSoClient();
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
      const prepareCredentials = fakePrepareCredentials();

      const service = createService({
        soClient,
        prepareCredentials,
        encryptedSavedObjectsClient: decryptingClient(storedConfiguration),
      });

      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {} });

      expect(prepareCredentials).toHaveBeenCalledWith({
        secrets,
        previous: { secrets, sealed: [] },
      });
    });

    it('drops the blob with its pruned secret', async () => {
      const soClient = createSoClient();
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));

      const service = createService({
        soClient,
        encryptedSavedObjectsClient: decryptingClient(
          storedWithCache(storedFor(['es-prod', 's3-archive']), { 's3-archive': 'bucket' })
        ),
      });

      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {} });

      expect(soClient.create.mock.calls[0][1]).toMatchObject({
        secrets,
        sealed_credentials: storedFor(['es-prod']),
      });
    });

    it('restores the previous blobs when publish fails', async () => {
      const soClient = createSoClient();
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
      const stored = storedWithCache(storedFor(['es-prod']));
      const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decryptingClient(stored),
      });

      await expect(
        service.upsertUnit({
          unitId: 'default',
          unit,
          ui_metadata: {},
          secrets: { 'es-prod': 'new-secret' },
        })
      ).rejects.toThrow('distributor down');

      expect(soClient.create).toHaveBeenLastCalledWith(
        'streams-configuration',
        {
          ...stored.attributes,
          api_keys: [],
          // Assigned against the document the rollback overwrites, so the PUT's id stays.
          source_creation_ids: (
            soClient.create.mock.calls[0][1] as StreamsConfigurationSavedObjectAttributes
          ).source_creation_ids,
        },
        expect.objectContaining({ id: 'default', overwrite: true })
      );
    });

    it('does not return the cache from GET', async () => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration') {
          return storedWithCache(storedFor(['es-prod']));
        }
        throw notFoundError;
      });

      const service = createService({ soClient });

      const response = await service.getUnit('default');

      expect(Object.keys(response).sort()).toEqual(['metadata', 'ui_metadata', 'unit']);
      expect(JSON.stringify(response)).not.toContain('sealed');
    });
  });

  it('lists the ids of stored units across all spaces', async () => {
    const soClient = createSoClient();
    soClient.openPointInTimeForType.mockResolvedValue({ id: 'pit-1' });
    soClient.find.mockResolvedValueOnce({
      saved_objects: [
        { ...storedConfiguration, score: 0 },
        { ...storedConfiguration, id: 'unit-2', score: 0 },
      ],
      total: 2,
      per_page: 100,
      page: 1,
      pit_id: 'pit-1',
    });

    const service = createService({ soClient });

    await expect(service.listUnitIds()).resolves.toEqual(['default', 'unit-2']);
    expect(soClient.find.mock.calls[0][0]).toMatchObject({
      type: 'streams-configuration',
      namespaces: ['*'],
    });
    expect(soClient.closePointInTime.mock.calls[0][0]).toBe('pit-1');
  });

  describe('republishUnit', () => {
    const oldKidBlobs: StoredUnitCredential[] = [
      { name: 'es-prod', target: 'dev', ciphertext: 'sealed-under-old-kid' },
    ];

    const storedAt = (
      sealedCredentials?: StoredUnitCredential[],
      attributes: Partial<StreamsConfigurationSavedObjectAttributes> = {}
    ): SavedObject<StreamsConfigurationSavedObjectAttributes> => ({
      ...storedConfiguration,
      version: 'v1',
      attributes: {
        ...storedConfiguration.attributes,
        ...(sealedCredentials ? { sealed_credentials: sealedCredentials } : {}),
        ...attributes,
      },
    });

    const decrypting = (stored: SavedObject<StreamsConfigurationSavedObjectAttributes>) =>
      ({
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue(stored),
      }) as unknown as EncryptedSavedObjectsClient;

    // `get` is the version re-read before the PUT; `create` answers a write with version v2.
    const soClientAt = (currentVersion: string) => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue({ ...storedConfiguration, version: currentVersion });
      soClient.create.mockImplementation(async (type: string, attributes) => ({
        ...asSavedObject(type, attributes),
        version: 'v2',
      }));
      return soClient;
    };

    it('publishes the stored unit and blobs without validating or writing when nothing changed', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn();
      const validateUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        validateUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(storedFor(['es-prod']))),
      });

      await expect(service.republishUnit('default')).resolves.toBe('republished');

      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(publishUnit).toHaveBeenCalledWith({
        unitId: 'default',
        unit,
        credentials: sealedFor(['es-prod']),
      });
    });

    it('does not re-seal when the stored blobs are in a different order', async () => {
      const soClient = soClientAt('v1');
      const validateUnit = jest.fn();
      const twoSecrets = { 'es-prod': 's3cret', 's3-key': 'k3y' };

      const service = createService({
        soClient,
        publishUnit: jest.fn(),
        validateUnit,
        encryptedSavedObjectsClient: decrypting(
          storedAt(storedFor(['es-prod', 's3-key']).reverse(), { secrets: twoSecrets })
        ),
      });

      await expect(service.republishUnit('default')).resolves.toBe('republished');

      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('passes the run signal to validate and publish', async () => {
      const { signal } = new AbortController();
      const validateUnit = jest.fn().mockResolvedValue({});
      const publishUnit = jest.fn();

      const service = createService({
        soClient: soClientAt('v2'),
        validateUnit,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default', signal)).resolves.toBe('resealed');

      expect(validateUnit).toHaveBeenCalledWith(expect.objectContaining({ signal }));
      expect(publishUnit).toHaveBeenCalledWith(expect.objectContaining({ signal }));
    });

    it('publishes a unit without secrets without calling the preparer', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn();
      const prepareCredentials = fakePrepareCredentials();

      const service = createService({
        soClient,
        publishUnit,
        prepareCredentials,
        encryptedSavedObjectsClient: decrypting(storedAt([], { secrets: {} })),
      });

      await expect(service.republishUnit('default')).resolves.toBe('republished');

      expect(prepareCredentials).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).toHaveBeenCalledWith({ unitId: 'default', unit, credentials: [] });
    });

    it('validates, writes with the read version, then publishes when a blob was re-sealed', async () => {
      const order: string[] = [];
      const soClient = soClientAt('v2');
      soClient.create.mockImplementation(async (type: string, attributes) => {
        order.push('write');
        return { ...asSavedObject(type, attributes), version: 'v2' };
      });
      const validateUnit = jest.fn(async () => {
        order.push('validate');
        return {};
      });
      const publishUnit = jest.fn(async () => {
        order.push('publish');
      });

      const service = createService({
        soClient,
        validateUnit,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).resolves.toBe('resealed');

      expect(order).toEqual(['validate', 'write', 'publish']);
      expect(validateUnit).toHaveBeenCalledWith({ unit, credentials: sealedFor(['es-prod']) });
      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        {
          unit_id: 'default',
          unit,
          secrets,
          sealed_credentials: storedFor(['es-prod']),
          api_keys: [],
        },
        expect.objectContaining({
          id: 'default',
          overwrite: true,
          version: 'v1',
          initialNamespaces: ['*'],
        })
      );
      expect(publishUnit).toHaveBeenCalledWith({
        unitId: 'default',
        unit,
        credentials: sealedFor(['es-prod']),
      });
    });

    it('keeps the stored creation ids in a re-seal write', async () => {
      const soClient = soClientAt('v2');
      const service = createService({
        soClient,
        encryptedSavedObjectsClient: decrypting(
          storedAt(oldKidBlobs, { source_creation_ids: { 'otlp-input': 'created-1' } })
        ),
      });

      await expect(service.republishUnit('default')).resolves.toBe('resealed');

      expect(soClient.create.mock.calls[0][1]).toMatchObject({
        source_creation_ids: { 'otlp-input': 'created-1' },
      });
    });

    it('keeps the first publish time of the unit when a blob was re-sealed', async () => {
      const soClient = soClientAt('v2');

      const service = createService({
        soClient,
        publishUnit: jest.fn(),
        encryptedSavedObjectsClient: decrypting(
          storedAt(oldKidBlobs, { first_published_at: '2026-11-20T08:00:00.000Z' })
        ),
      });

      await expect(service.republishUnit('default')).resolves.toBe('resealed');

      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        expect.objectContaining({ first_published_at: '2026-11-20T08:00:00.000Z' }),
        expect.anything()
      );
    });

    it('does not give a re-sealed unit a first publish time it never had', async () => {
      const soClient = soClientAt('v2');

      const service = createService({
        soClient,
        publishUnit: jest.fn(),
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).resolves.toBe('resealed');

      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        expect.not.objectContaining({ first_published_at: expect.anything() }),
        expect.anything()
      );
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('re-seals a document stored without a blob cache', async () => {
      const soClient = soClientAt('v2');
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt()),
      });

      await expect(service.republishUnit('default')).resolves.toBe('resealed');

      expect(soClient.create).toHaveBeenCalledTimes(1);
      expect(publishUnit).toHaveBeenCalledTimes(1);
    });

    it('skips the PUT when the re-seal write hits a version conflict', async () => {
      const soClient = soClientAt('v1');
      soClient.create.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError('streams-configuration', 'default')
      );
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).resolves.toBe('conflict');

      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('skips the PUT when the version moved before it', async () => {
      const soClient = soClientAt('v9');
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(storedFor(['es-prod']))),
      });

      await expect(service.republishUnit('default')).resolves.toBe('conflict');

      expect(publishUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('skips the PUT when a save landed after the re-seal write', async () => {
      const soClient = soClientAt('v3');
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).resolves.toBe('conflict');

      expect(soClient.create).toHaveBeenCalledTimes(1);
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('keeps the re-sealed blobs when publish fails after a re-seal', async () => {
      const soClient = soClientAt('v2');
      const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).rejects.toThrow('distributor down');

      expect(soClient.create).toHaveBeenCalledTimes(1);
      expect(soClient.delete).not.toHaveBeenCalled();
    });

    it('rejects and touches nothing when the stored document fails to decrypt', async () => {
      const soClient = soClientAt('v1');
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest
          .fn()
          .mockRejectedValue(
            new EncryptionError(
              'Unable to decrypt attribute "secrets"',
              'secrets',
              EncryptionErrorOperation.Decryption
            )
          ),
      } as unknown as EncryptedSavedObjectsClient;
      const prepareCredentials = fakePrepareCredentials();
      const validateUnit = jest.fn();
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        validateUnit,
        prepareCredentials,
        encryptedSavedObjectsClient,
      });

      await expect(service.republishUnit('default')).rejects.toBeInstanceOf(EncryptionError);

      expect(prepareCredentials).not.toHaveBeenCalled();
      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('validates, writes and publishes nothing when the run is aborted before validation', async () => {
      const soClient = soClientAt('v1');
      const validateUnit = jest.fn();
      const publishUnit = jest.fn();
      const abortController = new AbortController();
      abortController.abort();

      const service = createService({
        soClient,
        validateUnit,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default', abortController.signal)).resolves.toBe(
        'aborted'
      );

      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('writes nothing when the run is aborted during validation', async () => {
      const soClient = soClientAt('v1');
      const abortController = new AbortController();
      const validateUnit = jest.fn(async () => {
        abortController.abort();
        return {};
      });
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        validateUnit,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default', abortController.signal)).resolves.toBe(
        'aborted'
      );

      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('keeps the re-sealed write and skips the PUT when aborted after the write', async () => {
      const soClient = soClientAt('v2');
      const abortController = new AbortController();
      soClient.create.mockImplementationOnce(async (type: string, attributes) => {
        abortController.abort();
        return { ...asSavedObject(type, attributes), version: 'v2' };
      });
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default', abortController.signal)).resolves.toBe(
        'aborted'
      );

      expect(publishUnit).not.toHaveBeenCalled();
      expect(soClient.create).toHaveBeenCalledTimes(1);
      expect(soClient.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['nothing was re-sealed', storedFor(['es-prod']), 'v1', 0],
      ['a blob was re-sealed', oldKidBlobs, 'v2', 1],
    ])(
      'skips the PUT when aborted during the version re-read and %s',
      async (_, sealedCredentials, currentVersion, writes) => {
        const soClient = soClientAt(currentVersion);
        const abortController = new AbortController();
        soClient.get.mockImplementation(async () => {
          abortController.abort();
          return { ...storedConfiguration, version: currentVersion };
        });
        const publishUnit = jest.fn();

        const service = createService({
          soClient,
          publishUnit,
          encryptedSavedObjectsClient: decrypting(storedAt(sealedCredentials)),
        });

        await expect(service.republishUnit('default', abortController.signal)).resolves.toBe(
          'aborted'
        );

        expect(soClient.get).toHaveBeenCalledTimes(1);
        expect(soClient.create).toHaveBeenCalledTimes(writes);
        expect(publishUnit).not.toHaveBeenCalled();
      }
    );

    it('skips the PUT without writing when aborted and nothing was re-sealed', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn();
      const abortController = new AbortController();
      abortController.abort();

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(storedFor(['es-prod']))),
      });

      await expect(service.republishUnit('default', abortController.signal)).resolves.toBe(
        'aborted'
      );

      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('fails with 503 and touches nothing when a unit with secrets has no preparer', async () => {
      const soClient = soClientAt('v1');
      const validateUnit = jest.fn();
      const publishUnit = jest.fn();

      const service = createService({
        soClient,
        validateUnit,
        publishUnit,
        prepareCredentials: null,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).rejects.toMatchObject({ statusCode: 503 });

      expect(validateUnit).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('writes nothing when publish fails and nothing was re-sealed', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

      const service = createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(storedFor(['es-prod']))),
      });

      await expect(service.republishUnit('default')).rejects.toThrow('distributor down');

      expect(soClient.create).not.toHaveBeenCalled();
      expect(soClient.delete).not.toHaveBeenCalled();
    });

    it('writes and publishes nothing when validation of the re-sealed unit fails', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn();
      const validateUnit = jest.fn().mockRejectedValue(new StatusError('invalid unit', 400));

      const service = createService({
        soClient,
        publishUnit,
        validateUnit,
        encryptedSavedObjectsClient: decrypting(storedAt(oldKidBlobs)),
      });

      await expect(service.republishUnit('default')).rejects.toThrow('invalid unit');

      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('returns not_found when the unit was deleted after listing', async () => {
      const soClient = soClientAt('v1');
      const publishUnit = jest.fn();
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn().mockRejectedValue(notFoundError),
      } as unknown as EncryptedSavedObjectsClient;

      const service = createService({ soClient, publishUnit, encryptedSavedObjectsClient });

      await expect(service.republishUnit('default')).resolves.toBe('not_found');

      expect(publishUnit).not.toHaveBeenCalled();
    });
  });

  describe('with the real preparer and distributor client', () => {
    let keyDir: string;

    beforeEach(async () => {
      keyDir = await mkdtemp(join(tmpdir(), 'streams-unit-service-key-'));
      await writeKey('kid-1');
    });

    afterEach(async () => {
      await rm(keyDir, { recursive: true, force: true });
    });

    const writeKey = async (kid: string) => {
      await writeFile(join(keyDir, 'current-kid'), kid);
      await writeFile(join(keyDir, `streams-encryption-key.${kid}`), randomBytes(32));
    };

    // Real sealing and hashing, with the last configuration write fed back as the stored object.
    const createRealService = () => {
      const fetchImpl = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ valid: true, diagnostics: [] }),
      });
      const client = createConfigDistributorClient({
        config: { url: 'http://distributor.example', ssl: {} },
        logger: loggerMock.create(),
        fallbackTargetId: 'dev',
        fetchImpl,
      });
      const prepareCredentials = createCredentialPreparer({
        store: createEncryptionKeyStore({ path: keyDir }),
        resolveTargetId: client.resolveTargetId,
        logger: loggerMock.create(),
      });
      let stored: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined;
      const soClient = createSoClient();
      soClient.create.mockImplementation(async (type: string, attributes) => {
        if (type === 'streams-configuration') {
          stored = asSavedObject(type, attributes as StreamsConfigurationSavedObjectAttributes);
        }
        return asSavedObject(type, attributes);
      });
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration' && stored) {
          return stored;
        }
        throw notFoundError;
      });
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn(async () => {
          if (!stored) {
            throw notFoundError;
          }
          return stored;
        }),
      } as unknown as EncryptedSavedObjectsClient;
      const service = new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        validateUnit: client.validate,
        publishUnit: client.publish,
        prepareCredentials,
        encryptedSavedObjectsClient,
        canEncrypt: true,
      });
      const unitPuts = () =>
        fetchImpl.mock.calls
          .filter(([, init]) => init.method === 'PUT')
          .map(([, init]) => JSON.parse(init.body));

      return { service, soClient, unitPuts, fetchImpl };
    };

    const saveTwice = async (betweenSaves: () => Promise<void> = async () => {}) => {
      const { service, unitPuts } = createRealService();

      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });
      await betweenSaves();
      // The UI re-sends the same value, which must not count as a change.
      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });

      return unitPuts();
    };

    it('seals and validates on a dry run without writing a key file, a document or a unit PUT', async () => {
      const { service, soClient, unitPuts, fetchImpl } = createRealService();
      const keyFilesBefore = await readdir(keyDir);

      await expect(service.validateUpsert({ unitId: 'default', unit, secrets })).resolves.toEqual({
        valid: true,
        diagnostics: [],
      });

      const [[validateUrl, validateInit]] = fetchImpl.mock.calls;
      expect(validateUrl).toBe('http://distributor.example/v1/units/validate');
      expect(JSON.parse(validateInit.body).credentials[0].ciphertext.startsWith('v1.kid-1.')).toBe(
        true
      );
      expect(unitPuts()).toHaveLength(0);
      expect(soClient.create).not.toHaveBeenCalled();
      expect(await readdir(keyDir)).toEqual(keyFilesBefore);
    });

    it('keeps the same config_hash on a no-op re-save', async () => {
      const [first, second] = await saveTwice();

      expect(second.config_hash).toBe(first.config_hash);
      expect(second.credentials).toEqual(first.credentials);
    });

    it('changes config_hash after a key rotation', async () => {
      const [first, second] = await saveTwice(() => writeKey('kid-2'));

      expect(second.config_hash).not.toBe(first.config_hash);
      expect(second.credentials[0].ciphertext.startsWith('v1.kid-2.')).toBe(true);
    });

    it('re-seals under the new kid once after a rotation, then republishes the same hash', async () => {
      const { service, unitPuts } = createRealService();
      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });
      await writeKey('kid-2');

      await expect(service.republishUnit('default')).resolves.toBe('resealed');
      await expect(service.republishUnit('default')).resolves.toBe('republished');

      const [saved, resealed, steady] = unitPuts();
      expect(resealed.config_hash).not.toBe(saved.config_hash);
      expect(resealed.credentials[0].ciphertext.startsWith('v1.kid-2.')).toBe(true);
      expect(steady).toEqual(resealed);
    });

    it('writes and publishes nothing when current-kid is unreadable', async () => {
      const { service, soClient, unitPuts } = createRealService();
      await service.upsertUnit({ unitId: 'default', unit, ui_metadata: {}, secrets });
      await rm(join(keyDir, 'current-kid'));
      soClient.create.mockClear();

      await expect(service.republishUnit('default')).rejects.toMatchObject({ statusCode: 503 });

      expect(soClient.create).not.toHaveBeenCalled();
      expect(unitPuts()).toHaveLength(1);
    });
  });

  it('rejects upsert when encrypted saved objects cannot encrypt', async () => {
    const soClient = createSoClient();
    const service = createService({ soClient, canEncrypt: false });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
        secrets,
      })
    ).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('rolls back a newly created configuration to a version-checked key-only document when publish fails', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create.mockResolvedValue({
      ...asSavedObject('streams-configuration', {}),
      version: 'v1',
    });
    const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

    const service = createService({ soClient, publishUnit });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
        secrets,
      })
    ).rejects.toThrow('distributor down');

    expect(soClient.delete).not.toHaveBeenCalled();
    expect(soClient.create).toHaveBeenCalledTimes(2);
    expect(soClient.create).toHaveBeenLastCalledWith(
      'streams-configuration',
      expect.objectContaining({ key_only: true, api_keys: [] }),
      expect.objectContaining({ id: 'default', overwrite: true, version: 'v1' })
    );
  });

  it('still throws the publish error when rollback fails', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);
    soClient.create
      .mockResolvedValueOnce(asSavedObject('streams-configuration', {}))
      .mockRejectedValueOnce(new Error('saved object write failed'));
    const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

    const service = createService({ soClient, publishUnit });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
        secrets,
      })
    ).rejects.toThrow('distributor down');
  });

  it('restores the previous decrypted configuration when publish fails on update', async () => {
    const soClient = createSoClient();
    soClient.get.mockResolvedValue(storedConfiguration);
    soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
    const publishUnit = jest.fn().mockRejectedValue(new Error('distributor down'));

    const service = createService({ soClient, publishUnit });

    await expect(
      service.upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
        secrets: { 'es-prod': 'new-secret' },
      })
    ).rejects.toThrow('distributor down');

    expect(soClient.delete).not.toHaveBeenCalled();
    expect(soClient.create).toHaveBeenLastCalledWith(
      'streams-configuration',
      {
        ...storedConfiguration.attributes,
        api_keys: [],
        source_creation_ids: (
          soClient.create.mock.calls[0][1] as StreamsConfigurationSavedObjectAttributes
        ).source_creation_ids,
      },
      {
        id: 'default',
        overwrite: true,
        initialNamespaces: ['*'],
        references: storedConfiguration.references,
      }
    );
  });

  it('keeps stored UI metadata on a YAML-style PUT that omits it, pruning stale nodes', async () => {
    const unitWithFileDrop: StreamsUnit.Configuration = {
      ...unit,
      sources: [
        ...unit.sources,
        {
          id: 'file-drop',
          type: 'file',
          supported_telemetry: ['logs'],
        },
      ],
    };
    let storedMetadata: StreamsUnit.UiMetadata | undefined;
    let hasConfiguration = false;
    const soClient = createSoClient();
    soClient.get.mockImplementation(async (type: string) => {
      if (type === 'streams-configuration') {
        if (!hasConfiguration) {
          throw notFoundError;
        }
        return storedConfiguration;
      }
      if (storedMetadata === undefined) {
        throw notFoundError;
      }
      return asSavedObject<StreamsUiMetadataSavedObjectAttributes>(
        'streams-ui-metadata',
        { metadata: storedMetadata },
        { id: 'default-streams-ui-metadata' }
      );
    });
    soClient.create.mockImplementation(async (type: string, attributes) => {
      if (type === 'streams-configuration') {
        hasConfiguration = true;
      }
      if (type === 'streams-ui-metadata') {
        storedMetadata = (attributes as StreamsUiMetadataSavedObjectAttributes).metadata;
      }
      return asSavedObject(type, attributes);
    });

    const service = createService({ soClient });

    await service.upsertUnit({
      unitId: 'default',
      unit: unitWithFileDrop,
      secrets,
      ui_metadata: {
        nodes: {
          'otlp-input': { x: 1, y: 2 },
          'file-drop': { x: 3, y: 4 },
          stale: { x: 9, y: 9 },
        },
      },
    });

    await service.upsertUnit({
      unitId: 'default',
      unit,
    });

    const uiMetadataWrites = soClient.create.mock.calls.filter(
      ([type]) => type === 'streams-ui-metadata'
    );

    expect(uiMetadataWrites).toHaveLength(2);
    expect(uiMetadataWrites[0][1]).toEqual({
      metadata: {
        nodes: {
          'otlp-input': { x: 1, y: 2 },
          'file-drop': { x: 3, y: 4 },
        },
      },
    });
    expect(uiMetadataWrites[1][1]).toEqual({
      metadata: {
        nodes: {
          'otlp-input': { x: 1, y: 2 },
        },
      },
    });
  });

  describe('source creation ids', () => {
    const withSource = (id: string): StreamsUnit.Configuration => ({
      ...unit,
      sources: [...unit.sources, { id, type: 'otlp', supported_telemetry: ['logs'] }],
    });
    type StoredConfiguration = SavedObject<StreamsConfigurationSavedObjectAttributes>;

    /** An in-memory saved objects store with version checks, as the real client has. */
    const createStore = ({
      initial,
      failMetadataWrite = () => false,
      publishUnit,
      validateUnit,
    }: {
      initial?: StoredConfiguration;
      failMetadataWrite?: () => boolean;
      publishUnit?: PublishUnitConfig;
      validateUnit?: ValidateUnitConfig;
    } = {}) => {
      let configuration = initial;
      let metadata: StreamsUnit.UiMetadata | undefined;
      let version = 0;
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration') {
          if (!configuration) {
            throw notFoundError;
          }
          return configuration;
        }
        if (metadata === undefined) {
          throw notFoundError;
        }
        return asSavedObject<StreamsUiMetadataSavedObjectAttributes>(
          'streams-ui-metadata',
          { metadata },
          { id: 'default-streams-ui-metadata' }
        );
      });
      soClient.create.mockImplementation(async (type: string, attributes, options) => {
        if (type === 'streams-configuration') {
          if (options?.version !== undefined && options.version !== configuration?.version) {
            throw SavedObjectsErrorHelpers.createConflictError(type, 'default');
          }
          configuration = {
            ...asSavedObject(type, attributes as StreamsConfigurationSavedObjectAttributes),
            version: `v${++version}`,
          };
          return configuration;
        }
        if (failMetadataWrite()) {
          throw new Error('metadata write failed');
        }
        metadata = (attributes as StreamsUiMetadataSavedObjectAttributes).metadata;
        return asSavedObject(type, attributes);
      });
      const service = createService({ soClient, publishUnit, validateUnit });
      return {
        soClient,
        put: (body: { unit: StreamsUnit.Configuration; ui_metadata?: StreamsUnit.UiMetadata }) =>
          service.upsertUnit({ unitId: 'default', secrets, ...body }),
        get: () => service.getUnit('default'),
        stored: () => configuration,
        ids: (): StreamsUnit.SourceCreationIds =>
          configuration?.attributes.source_creation_ids ?? {},
        replace: (next: StoredConfiguration) => {
          configuration = { ...next, version: `v${++version}` };
        },
      };
    };

    it('gives a new source a creation id and keeps it while the source stays', async () => {
      const store = createStore();

      const first = await store.put({ unit });
      const firstIds = store.ids();
      const second = await store.put({ unit: withSource('web') });

      expect(first.added_source_creation_ids).toEqual({ 'otlp-input': expect.any(String) });
      expect(second.added_source_creation_ids).toEqual({ web: expect.any(String) });
      expect(store.ids()).toEqual({
        'otlp-input': firstIds['otlp-input'],
        web: second.added_source_creation_ids.web,
      });
      expect((await store.get()).source_creation_ids).toEqual(store.ids());
    });

    it('returns no creation id for a source that a PUT finds already stored', async () => {
      const store = createStore();
      await store.put({ unit });
      // Another client adds the source first, then a client that loaded before writes it too.
      const theirs = await store.put({ unit: withSource('intake') });

      const ours = await store.put({ unit: withSource('intake') });

      expect(ours.added_source_creation_ids).toEqual({});
      expect(store.ids().intake).toBe(theirs.added_source_creation_ids.intake);
    });

    it('gives a source deleted and created again under the same id a new creation id', async () => {
      const store = createStore();

      const created = await store.put({ unit: withSource('web') });
      const deleted = await store.put({ unit });
      const again = await store.put({ unit: withSource('web') });

      expect(deleted.added_source_creation_ids).toEqual({});
      expect(again.added_source_creation_ids).toEqual({ web: expect.any(String) });
      expect(again.added_source_creation_ids.web).not.toBe(created.added_source_creation_ids.web);
    });

    it.each([
      ['all writes succeed', false],
      ['the UI metadata write fails on the delete', true],
    ])(
      'ignores a creation id a client writes back from an earlier GET when %s',
      async (_, failOnDelete) => {
        let failNext = false;
        const store = createStore({ failMetadataWrite: () => failNext });
        const created = await store.put({ unit: withSource('web') });
        const earlier = await store.get();

        failNext = failOnDelete;
        await store.put({ unit });
        failNext = false;
        const restored = await store.put({
          unit: earlier.unit,
          ui_metadata: {
            ...earlier.ui_metadata,
            source_creations: { web: created.added_source_creation_ids.web },
            source_creation_ids: earlier.source_creation_ids,
          },
        });

        expect(restored.added_source_creation_ids).toEqual({ web: expect.any(String) });
        expect(restored.added_source_creation_ids.web).not.toBe(
          created.added_source_creation_ids.web
        );
        expect(store.ids()).toEqual({
          'otlp-input': earlier.source_creation_ids?.['otlp-input'],
          web: restored.added_source_creation_ids.web,
        });
      }
    );

    it('stores and returns the creation id when the UI metadata write fails at create', async () => {
      const store = createStore({ failMetadataWrite: () => true });

      const created = await store.put({ unit: withSource('web') });

      expect(created.ui_metadata_not_persisted).toBe(true);
      expect(created.added_source_creation_ids.web).toEqual(expect.any(String));
      expect((await store.get()).source_creation_ids).toEqual(created.added_source_creation_ids);
    });

    const withSources = (...ids: string[]): StreamsUnit.Configuration => ({
      ...unit,
      sources: [
        ...unit.sources,
        ...ids.map((id) => ({ id, type: 'otlp' as const, supported_telemetry: ['logs' as const] })),
      ],
    });
    /** Another client deletes `web` and creates it again, so the stored `web` has a new id. */
    const replaceWeb = (store: ReturnType<typeof createStore>) => {
      const current = store.stored();
      if (!current) {
        throw new Error('nothing stored');
      }
      store.replace({
        ...current,
        attributes: {
          ...current.attributes,
          unit: withSource('web'),
          source_creation_ids: { ...current.attributes.source_creation_ids, web: 'replacement' },
        },
      });
    };

    it('keeps the creation ids when publish fails and nobody else wrote', async () => {
      const publishUnit = jest.fn().mockResolvedValue(undefined);
      const store = createStore({ publishUnit });
      await store.put({ unit: withSource('web') });
      const before = store.ids();
      publishUnit.mockRejectedValueOnce(new Error('distributor down'));

      await expect(store.put({ unit: withSources('web', 'other') })).rejects.toThrow(
        'distributor down'
      );

      expect(store.ids()).toEqual(before);
      expect(store.stored()?.attributes.unit).toEqual(withSource('web'));
    });

    it.each([
      ['before the failing PUT writes', 'validate'],
      ['after the failing PUT wrote', 'publish'],
    ])(
      'keeps the id of a source another client created again %s, when the publish fails',
      async (_, when) => {
        const validateUnit = jest.fn().mockResolvedValue({});
        const publishUnit = jest.fn().mockResolvedValue(undefined);
        const store = createStore({ validateUnit, publishUnit });
        await store.put({ unit: withSource('web') });
        const original = store.ids().web;
        if (when === 'validate') {
          validateUnit.mockImplementationOnce(async () => {
            replaceWeb(store);
            return {};
          });
        }
        publishUnit.mockImplementationOnce(async () => {
          if (when === 'publish') {
            replaceWeb(store);
          }
          throw new Error('distributor down');
        });

        await expect(store.put({ unit: withSources('web', 'other') })).rejects.toThrow(
          'distributor down'
        );

        expect(store.stored()?.attributes.unit).toEqual(withSource('web'));
        expect(store.ids().web).toBe('replacement');
        expect(store.ids().web).not.toBe(original);
      }
    );

    it('gives a new id to a source the failing PUT deleted, as the rollback adds it again', async () => {
      const publishUnit = jest.fn().mockResolvedValue(undefined);
      const store = createStore({ publishUnit });
      await store.put({ unit: withSource('web') });
      const before = store.ids();
      publishUnit.mockRejectedValueOnce(new Error('distributor down'));

      await expect(store.put({ unit })).rejects.toThrow('distributor down');

      expect(store.ids()['otlp-input']).toBe(before['otlp-input']);
      expect(store.ids().web).toEqual(expect.any(String));
      expect(store.ids().web).not.toBe(before.web);
    });

    it('assigns against the document a conflict retry re-reads and keeps its API keys', async () => {
      const recordedKey: UnitApiKey = {
        key_id: 'key-1',
        component_type: 'source',
        component_id: 'web',
        created_at: '2026-12-04T00:00:00.000Z',
      };
      let interfere = false;
      const store = createStore({
        // Another client writes between this PUT's read and its write.
        validateUnit: jest.fn(async () => {
          const current = store.stored();
          if (interfere && current) {
            interfere = false;
            store.replace({
              ...current,
              attributes: {
                ...current.attributes,
                unit: withSource('web'),
                source_creation_ids: { ...current.attributes.source_creation_ids, web: 'theirs' },
                api_keys: [recordedKey],
              },
            });
          }
          return {};
        }),
      });
      await store.put({ unit });
      interfere = true;

      const result = await store.put({ unit: withSource('web') });

      expect(result.added_source_creation_ids).toEqual({});
      expect(store.stored()?.attributes.api_keys).toEqual([recordedKey]);
      expect(store.ids().web).toBe('theirs');
    });

    it('gives every source a creation id on the first PUT to a document stored without them', async () => {
      const store = createStore({ initial: { ...storedConfiguration, version: 'v0' } });

      const loaded = await store.get();
      expect(loaded).not.toHaveProperty('source_creation_ids');
      expect(store.soClient.create).not.toHaveBeenCalled();

      const saved = await store.put({ unit: withSource('web') });
      expect(store.ids()).toEqual({
        'otlp-input': expect.any(String),
        web: expect.any(String),
      });
      // The stored source predates the ids, so this write did not add it.
      expect(saved.added_source_creation_ids).toEqual({ web: store.ids().web });
    });

    it('treats a key-only document as having no stored sources', async () => {
      const store = createStore({
        initial: {
          ...storedConfiguration,
          version: 'v0',
          attributes: {
            ...storedConfiguration.attributes,
            key_only: true,
            source_creation_ids: { 'otlp-input': 'stale' },
          },
        },
      });

      const saved = await store.put({ unit });

      expect(saved.added_source_creation_ids['otlp-input']).toEqual(expect.any(String));
      expect(saved.added_source_creation_ids['otlp-input']).not.toBe('stale');
    });

    it('gives a new creation id to a source the stored unit does not have, whatever the stored ids say', async () => {
      const store = createStore({
        initial: {
          ...storedConfiguration,
          version: 'v0',
          attributes: { ...storedConfiguration.attributes, source_creation_ids: { web: 'stale' } },
        },
      });

      const saved = await store.put({ unit: withSource('web') });

      expect(saved.added_source_creation_ids.web).toEqual(expect.any(String));
      expect(saved.added_source_creation_ids.web).not.toBe('stale');
    });

    it('sends no creation id to the validation or the publish', async () => {
      const validateUnit = jest.fn().mockResolvedValue({});
      const publishUnit = jest.fn().mockResolvedValue(undefined);
      const store = createStore({ validateUnit, publishUnit });

      await store.put({ unit: withSource('web') });
      const first = store.ids();
      await store.put({ unit: withSource('web'), ui_metadata: { source_creations: first } });

      const sent = JSON.stringify([validateUnit.mock.calls, publishUnit.mock.calls]);
      expect(sent).not.toContain('source_creation');
      for (const creationId of Object.values(store.ids())) {
        expect(sent).not.toContain(creationId);
      }
    });
  });

  it('deletes the configuration and UI metadata saved objects', async () => {
    const soClient = createSoClient();
    soClient.get.mockResolvedValue(storedConfiguration);
    soClient.delete.mockResolvedValue({});

    const service = createService({ soClient });
    await service.resetUnit('default');

    expect(soClient.delete).toHaveBeenNthCalledWith(
      1,
      'streams-ui-metadata',
      'default-streams-ui-metadata',
      { force: true }
    );
    expect(soClient.delete).toHaveBeenNthCalledWith(2, 'streams-configuration', 'default', {
      force: true,
    });
  });

  it('does nothing when the unit is not stored', async () => {
    const soClient = createSoClient();
    soClient.get.mockRejectedValue(notFoundError);

    const service = createService({ soClient });
    await service.resetUnit('default');

    expect(soClient.delete).not.toHaveBeenCalled();
  });

  describe('API key registry', () => {
    const sourceKey: UnitApiKey = {
      key_id: 'key-1',
      component_type: 'source',
      component_id: 'otlp-input',
      created_at: '2026-11-03T00:00:00.000Z',
    };
    const removedDestinationKey: UnitApiKey = {
      key_id: 'key-2',
      component_type: 'destination',
      component_id: 'removed-dest',
      created_at: '2026-11-03T00:00:00.000Z',
    };
    const conflictError = SavedObjectsErrorHelpers.createConflictError(
      'streams-configuration',
      'default'
    );
    const withApiKeys = (apiKeys: UnitApiKey[], version = 'v1') => ({
      ...storedConfiguration,
      version,
      attributes: { ...storedConfiguration.attributes, api_keys: apiKeys },
    });
    const invalidateAll = () =>
      jest.fn<ReturnType<InvalidateApiKeysAsInternalUser>, [string[]]>(async (ids) => ({
        invalidated_api_keys: ids,
        previously_invalidated_api_keys: [],
        error_count: 0,
      }));

    it('stores a key-only document when the unit has never been saved', async () => {
      const soClient = createSoClient();
      soClient.get.mockRejectedValue(notFoundError);
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));

      await createService({ soClient }).recordApiKey('default', sourceKey);

      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        {
          unit_id: 'default',
          unit: { sources: [], destinations: [], pipelines: [] },
          secrets: {},
          sealed_credentials: [],
          api_keys: [sourceKey],
          key_only: true,
        },
        expect.objectContaining({ id: 'default', overwrite: false, initialNamespaces: ['*'] })
      );
    });

    it('rejects recording a key with 503 when the document cannot be encrypted', async () => {
      const soClient = createSoClient();
      soClient.get.mockRejectedValue(notFoundError);

      await expect(
        createService({ soClient, canEncrypt: false }).recordApiKey('default', sourceKey)
      ).rejects.toMatchObject({ statusCode: 503 });
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('appends to the stored keys with a version-checked partial update', async () => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue(withApiKeys([removedDestinationKey]));

      await createService({ soClient }).recordApiKey('default', sourceKey);

      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { api_keys: [removedDestinationKey, sourceKey] },
        { version: 'v1' }
      );
    });

    it('re-reads and retries when the document changed concurrently', async () => {
      const soClient = createSoClient();
      soClient.get
        .mockResolvedValueOnce(withApiKeys([], 'v1'))
        .mockResolvedValueOnce(withApiKeys([removedDestinationKey], 'v2'));
      soClient.update.mockRejectedValueOnce(conflictError);

      await createService({ soClient }).recordApiKey('default', sourceKey);

      expect(soClient.update).toHaveBeenLastCalledWith(
        'streams-configuration',
        'default',
        { api_keys: [removedDestinationKey, sourceKey] },
        { version: 'v2' }
      );
    });

    const emptyUnitConfiguration = (keyOnly: boolean) => ({
      ...withApiKeys([sourceKey]),
      attributes: {
        ...withApiKeys([sourceKey]).attributes,
        unit: { sources: [], destinations: [], pipelines: [] },
        ...(keyOnly ? { key_only: true } : {}),
      },
    });

    it('treats a key-only document as a unit that has not been stored', async () => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration') {
          return emptyUnitConfiguration(true);
        }
        throw notFoundError;
      });

      await expect(createService({ soClient }).getUnit('default')).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('returns a saved unit with no components', async () => {
      const soClient = createSoClient();
      soClient.get.mockImplementation(async (type: string) => {
        if (type === 'streams-configuration') {
          return emptyUnitConfiguration(false);
        }
        throw notFoundError;
      });

      await expect(createService({ soClient }).getUnit('default')).resolves.toMatchObject({
        unit: { sources: [], destinations: [], pipelines: [] },
      });
    });

    it('republishes a saved unit with no components', async () => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue(emptyUnitConfiguration(false));
      const publishUnit = jest.fn().mockResolvedValue(undefined);
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
          ...emptyUnitConfiguration(false),
          attributes: { ...emptyUnitConfiguration(false).attributes, secrets: {} },
        }),
      } as unknown as EncryptedSavedObjectsClient;

      const outcome = await createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient,
      }).republishUnit('default');

      expect(outcome).toBe('republished');
      expect(publishUnit).toHaveBeenCalledTimes(1);
    });

    it('does not republish a key-only document', async () => {
      const soClient = createSoClient();
      const publishUnit = jest.fn();
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue(emptyUnitConfiguration(true)),
      } as unknown as EncryptedSavedObjectsClient;

      const outcome = await createService({
        soClient,
        publishUnit,
        encryptedSavedObjectsClient,
      }).republishUnit('default');

      expect(outcome).toBe('not_found');
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('keeps stored keys when a unit is saved', async () => {
      const soClient = createSoClient();
      soClient.create.mockResolvedValue(asSavedObject('streams-configuration', {}));
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue(withApiKeys([sourceKey])),
      } as unknown as EncryptedSavedObjectsClient;

      await createService({ soClient, encryptedSavedObjectsClient }).upsertUnit({
        unitId: 'default',
        unit,
        ui_metadata: {},
      });

      expect(soClient.create).toHaveBeenCalledWith(
        'streams-configuration',
        expect.objectContaining({ api_keys: [sourceKey] }),
        expect.objectContaining({ overwrite: true, version: 'v1' })
      );
    });

    it('invalidates the selected keys as the internal user and removes them', async () => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue(withApiKeys([sourceKey, removedDestinationKey]));
      const invalidateApiKeys = invalidateAll();

      const result = await new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        invalidateApiKeys,
      }).revokeApiKeys('default', ({ component_type: type }) => type === 'destination');

      expect(invalidateApiKeys).toHaveBeenCalledWith(['key-2']);
      expect(result).toEqual({ revoked: [removedDestinationKey], apiKeysMayRemain: false });
      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { api_keys: [sourceKey] },
        { version: 'v1' }
      );
    });

    it('keeps keys that could not be invalidated so they can be revoked later', async () => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue(withApiKeys([sourceKey, removedDestinationKey]));
      const invalidateApiKeys = jest.fn(async () => ({
        invalidated_api_keys: ['key-1'],
        previously_invalidated_api_keys: [],
        error_count: 1,
      }));

      const result = await new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        invalidateApiKeys,
      }).revokeApiKeys('default', () => true);

      expect(result).toEqual({ revoked: [sourceKey], apiKeysMayRemain: true });
      expect(soClient.update).toHaveBeenCalledWith(
        'streams-configuration',
        'default',
        { api_keys: [removedDestinationKey] },
        { version: 'v1' }
      );
    });

    it('does nothing when no stored key is selected', async () => {
      const soClient = createSoClient();
      soClient.get.mockResolvedValue(withApiKeys([sourceKey]));
      const invalidateApiKeys = invalidateAll();

      const result = await new StreamsUnitService({
        soClient,
        logger: loggerMock.create(),
        invalidateApiKeys,
      }).revokeApiKeys('default', () => false);

      expect(result).toEqual({ revoked: [], apiKeysMayRemain: false });
      expect(invalidateApiKeys).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
    });
  });

  describe('destination API key minting', () => {
    type Destination = StreamsUnit.Configuration['destinations'][number];

    const localDestination = (id: string, config: Destination['config'] = []): Destination => ({
      id,
      type: 'elasticsearch',
      supported_telemetry: ['logs', 'metrics'],
      config: [...(config ?? []), { name: 'api_key', value: { credential: `${id}-api-key` } }],
    });
    const unitWith = (destinations: Destination[]): StreamsUnit.Configuration => ({
      ...unit,
      destinations,
      pipelines: [
        {
          id: 'main',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['otlp-input'] },
            { name: 'destinations', value: destinations.map(({ id }) => id) },
          ],
        },
      ],
    });
    const localUnit = unitWith([localDestination('es-local')]);
    /** Like Elasticsearch: base64 of `id:api_key`. */
    const encodedKey = (id: string) => Buffer.from(`${id}:secret-of-${id}`).toString('base64');
    /** A publish the distributor refused, so it stored nothing. */
    const rejectedPublish = () => new StatusError('publish failed: 400 invalid unit', 400);
    /** A publish with no clear answer, like a timeout. */
    const unansweredPublish = () =>
      new StatusError('Failed to reach streams-config-distributor: socket hang up.', 502);
    const conflictError = SavedObjectsErrorHelpers.createConflictError(
      'streams-configuration',
      'default'
    );

    /** A configuration store that versions writes, so the save's retry and rollback run for real. */
    const setup = ({
      stored,
      validateUnit = jest.fn().mockResolvedValue({}),
      publishUnit = jest.fn().mockResolvedValue(undefined),
      writeError,
      rollbackError,
      mintError,
      invalidateApiKeys = jest.fn(async (ids: string[]) => ({
        invalidated_api_keys: ids,
        previously_invalidated_api_keys: [],
        error_count: 0,
      })),
      probeRemoteDestination,
      canEncrypt = true,
    }: {
      stored?: StreamsConfigurationSavedObjectAttributes;
      validateUnit?: jest.Mock;
      publishUnit?: jest.Mock;
      writeError?: Error;
      /** Fails every configuration write once the publish ran. */
      rollbackError?: Error;
      mintError?: (destinationId: string) => Error | undefined;
      invalidateApiKeys?: jest.MockedFunction<InvalidateApiKeysAsInternalUser>;
      probeRemoteDestination?: ProbeRemoteDestination;
      canEncrypt?: boolean;
    } = {}) => {
      let revision = 1;
      let document: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined = stored && {
        ...asSavedObject('streams-configuration', stored),
        version: `v${revision}`,
      };
      const read = async (type: string) => {
        if (type === 'streams-configuration' && document) {
          return document;
        }
        throw notFoundError;
      };
      const soClient = createSoClient();
      soClient.get.mockImplementation(read);
      soClient.create.mockImplementation(async (type, attributes, options) => {
        if (type !== 'streams-configuration') {
          return asSavedObject(type, attributes);
        }
        const written = attributes as StreamsConfigurationSavedObjectAttributes;
        if (writeError && !written.key_only && written.unit.destinations.length > 0) {
          throw writeError;
        }
        if (rollbackError && publishUnit.mock.calls.length > 0) {
          throw rollbackError;
        }
        if (document && (!options?.overwrite || options.version !== document.version)) {
          throw conflictError;
        }
        revision += 1;
        document = { ...asSavedObject(type, written), version: `v${revision}` };
        return document;
      });
      soClient.update.mockImplementation(async (type, id, attributes, options) => {
        if (!document || options?.version !== document.version) {
          throw conflictError;
        }
        revision += 1;
        document = {
          ...document,
          attributes: { ...document.attributes, ...attributes },
          version: `v${revision}`,
        };
        return document;
      });
      const encryptedSavedObjectsClient = {
        getDecryptedAsInternalUser: jest.fn(read),
      } as unknown as EncryptedSavedObjectsClient;
      const prepareCredentials = fakePrepareCredentials();
      const logger = loggerMock.create();

      // Records the key like the real hook, so a revoke finds it in the registry. Each key is a
      // millisecond newer than the last, as keys minted by separate requests are.
      const mintCounts = new Map<string, number>();
      let lastMintedAt = 0;
      const mint: jest.MockedFunction<MintDestinationApiKey> = jest.fn(
        async ({ unitId, destinationId }) => {
          const error = mintError?.(destinationId);
          if (error) {
            throw error;
          }
          const count = (mintCounts.get(destinationId) ?? 0) + 1;
          mintCounts.set(destinationId, count);
          const id = count === 1 ? `key-${destinationId}` : `key-${destinationId}-${count}`;
          lastMintedAt = Math.max(Date.now(), lastMintedAt + 1);
          await service.recordApiKey(unitId, {
            key_id: id,
            component_type: 'destination',
            component_id: destinationId,
            created_at: new Date(lastMintedAt).toISOString(),
          });
          return { id, encoded: encodedKey(id) };
        }
      );
      const service = new StreamsUnitService({
        soClient,
        logger,
        validateUnit,
        publishUnit,
        prepareCredentials,
        encryptedSavedObjectsClient,
        canEncrypt,
        invalidateApiKeys,
        probeRemoteDestination,
        mintDestinationApiKey: mint,
      });

      return {
        service,
        soClient,
        validateUnit,
        publishUnit,
        prepareCredentials,
        invalidateApiKeys,
        encryptedSavedObjectsClient,
        logger,
        mint,
        stored: () => document?.attributes,
      };
    };

    const unitWrites = (soClient: ReturnType<typeof createSoClient>) =>
      soClient.create.mock.calls.filter(
        ([type, attributes]) =>
          type === 'streams-configuration' &&
          !(attributes as StreamsConfigurationSavedObjectAttributes).key_only
      );

    const save = (service: StreamsUnitService, unitToSave = localUnit, secretsToSend = {}) =>
      service.upsertUnit({
        unitId: 'default',
        unit: unitToSave,
        ui_metadata: {},
        secrets: secretsToSend,
      });

    it('mints one key scoped to the destination write patterns and stores it', async () => {
      const { service, mint, validateUnit, publishUnit, prepareCredentials, stored } = setup();

      await save(service);

      expect(mint).toHaveBeenCalledTimes(1);
      expect(mint).toHaveBeenCalledWith({
        unitId: 'default',
        destinationId: 'es-local',
        patterns: ['logs-*-*', 'metrics-*-*'],
      });
      expect(stored()).toMatchObject({
        secrets: { 'es-local-api-key': encodedKey('key-es-local') },
        api_keys: [expect.objectContaining({ key_id: 'key-es-local', component_id: 'es-local' })],
      });
      // Validated with a placeholder, then sealed again with the minted key for the write and publish.
      const [validationSeal, writeSeal] = prepareCredentials.mock.calls.map(
        ([{ secrets: sealedSecrets }]) => sealedSecrets
      );
      expect(validationSeal['es-local-api-key']).not.toBe(encodedKey('key-es-local'));
      expect(writeSeal).toEqual({ 'es-local-api-key': encodedKey('key-es-local') });
      expect(validateUnit.mock.invocationCallOrder[0]).toBeLessThan(
        mint.mock.invocationCallOrder[0]
      );
      expect(publishUnit).toHaveBeenCalledWith(
        expect.objectContaining({ credentials: sealedFor(['es-local-api-key']) })
      );
    });

    it('scopes the key to a fixed index and its Prometheus data stream', async () => {
      const { service, mint } = setup();

      await save(
        service,
        unitWith([
          localDestination('es-local', [
            { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
          ]),
        ])
      );

      expect(mint).toHaveBeenCalledWith(
        expect.objectContaining({
          patterns: ['logs-*-*', 'metrics-app.otel-default', 'metrics-app.prometheus-default'],
        })
      );
    });

    it.each<[string, Parameters<typeof setup>[0]]>([
      ['a stored unit', { stored: { unit_id: 'default', unit, secrets } }],
      ['a first save', {}],
    ])('writes the unit once when it mints a key for %s', async (_, options) => {
      const { service, soClient, stored } = setup(options);

      await save(service);

      expect(unitWrites(soClient)).toHaveLength(1);
      expect(stored()?.api_keys).toEqual([
        expect.objectContaining({ key_id: 'key-es-local', component_id: 'es-local' }),
      ]);
    });

    it('mints and revokes nothing on a second save of the same unit', async () => {
      const { service, mint, invalidateApiKeys, stored } = setup();

      await save(service);
      await save(service);

      expect(mint).toHaveBeenCalledTimes(1);
      expect(invalidateApiKeys).not.toHaveBeenCalled();
      expect(stored()?.secrets).toEqual({ 'es-local-api-key': encodedKey('key-es-local') });
    });

    describe('the stored key a destination keeps', () => {
      const withCredential = (destination: Destination, credential: string): Destination => ({
        ...destination,
        config: destination.config?.map((entry) =>
          entry.name === 'api_key' ? { ...entry, value: { credential } } : entry
        ),
      });
      /** Keeps a unit valid when a test removes its local destination. */
      const debugOut: Destination = {
        id: 'debug-out',
        type: 'debug',
        supported_telemetry: ['logs'],
      };
      const registered = (keyId: string): UnitApiKey => ({
        key_id: keyId,
        component_type: 'destination',
        component_id: 'es-local',
        created_at: new Date().toISOString(),
      });

      it('mints a key for a destination whose id changed and revokes only the old key', async () => {
        const { service, mint, invalidateApiKeys, stored } = setup();
        await save(service);

        await save(
          service,
          unitWith([withCredential(localDestination('es-renamed'), 'es-local-api-key')])
        );

        expect(mint).toHaveBeenLastCalledWith(
          expect.objectContaining({ destinationId: 'es-renamed' })
        );
        expect(stored()).toMatchObject({
          secrets: { 'es-local-api-key': encodedKey('key-es-renamed') },
          api_keys: [
            expect.objectContaining({ key_id: 'key-es-renamed', component_id: 'es-renamed' }),
          ],
        });
        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
      });

      const afterRetirement = async (run: () => Promise<unknown>) => {
        const now = jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.now() + REPLACED_API_KEY_RETIREMENT_PERIOD_MS + 1);
        try {
          await run();
        } finally {
          now.mockRestore();
        }
      };

      it.each([
        [
          'the credential name',
          unitWith([withCredential(localDestination('es-local'), 'es-new-key')]),
          'es-new-key',
          ['logs-*-*', 'metrics-*-*'],
        ],
        [
          'the index',
          unitWith([
            localDestination('es-local', [
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
            ]),
          ]),
          'es-local-api-key',
          ['logs-*-*', 'metrics-app.otel-default', 'metrics-app.prometheus-default'],
        ],
      ])(
        'keeps the old key for the retirement period when %s changes',
        async (_, changed, credentialName, patterns) => {
          const { service, mint, invalidateApiKeys, stored } = setup();
          await save(service);

          await save(service, changed);
          await save(service, changed);

          expect(mint).toHaveBeenCalledTimes(2);
          expect(mint).toHaveBeenLastCalledWith(
            expect.objectContaining({ destinationId: 'es-local', patterns })
          );
          expect(stored()?.secrets).toEqual({ [credentialName]: encodedKey('key-es-local-2') });
          expect(invalidateApiKeys).not.toHaveBeenCalled();

          await afterRetirement(() => save(service, changed));

          expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
          expect(stored()?.api_keys).toEqual([
            expect.objectContaining({ key_id: 'key-es-local-2' }),
          ]);
        }
      );

      it('revokes the key of a removed destination in the same save', async () => {
        const { service, invalidateApiKeys, stored } = setup();
        await save(service, unitWith([localDestination('es-local'), debugOut]));

        await save(service, unitWith([debugOut]));

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
        expect(stored()?.api_keys).toEqual([]);
      });

      it('keeps the stored key when a stale save lands after a save that replaced it', async () => {
        let reportValidating = () => {};
        const validating = new Promise<void>((resolve) => {
          reportValidating = resolve;
        });
        let resume = () => {};
        const paused = new Promise<void>((resolve) => {
          resume = resolve;
        });
        const validateUnit = jest.fn().mockResolvedValue({});
        const { service, invalidateApiKeys, stored } = setup({ validateUnit });
        await save(service);
        validateUnit.mockImplementationOnce(async () => {
          reportValidating();
          await paused;
          return {};
        });

        const stale = save(service);
        await validating;
        await save(
          service,
          unitWith([
            localDestination('es-local', [
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
            ]),
          ])
        );
        resume();
        await stale;

        expect(stored()?.secrets).toEqual({ 'es-local-api-key': encodedKey('key-es-local') });
        expect(invalidateApiKeys).not.toHaveBeenCalled();
      });

      it('keeps the key of a first save whose publish got no clear answer for the retirement period', async () => {
        const publishUnit = jest
          .fn()
          .mockRejectedValueOnce(unansweredPublish())
          .mockResolvedValue(undefined);
        const { service, mint, invalidateApiKeys, logger, stored } = setup({ publishUnit });

        await expect(save(service)).rejects.toMatchObject({ statusCode: 502 });

        expect(stored()).toMatchObject({
          key_only: true,
          api_keys: [expect.objectContaining({ key_id: 'key-es-local' })],
        });
        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Kept the API keys a save of Streams unit [default] created: the publish got no clear answer'
          )
        );

        await save(service);
        await save(service);

        expect(mint).toHaveBeenCalledTimes(2);
        expect(stored()?.secrets).toEqual({ 'es-local-api-key': encodedKey('key-es-local-2') });
        expect(invalidateApiKeys).not.toHaveBeenCalled();

        await afterRetirement(() => save(service));

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
        expect(stored()?.api_keys).toEqual([expect.objectContaining({ key_id: 'key-es-local-2' })]);
      });

      it('keeps both keys when a rotation publish gets no clear answer', async () => {
        const publishUnit = jest
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(unansweredPublish())
          .mockResolvedValue(undefined);
        const { service, invalidateApiKeys, stored } = setup({ publishUnit });
        await save(service);

        await expect(
          save(
            service,
            unitWith([
              localDestination('es-local', [
                { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
              ]),
            ])
          )
        ).rejects.toMatchObject({ statusCode: 502 });

        expect(stored()).toMatchObject({
          unit: localUnit,
          secrets: { 'es-local-api-key': encodedKey('key-es-local') },
          api_keys: [
            expect.objectContaining({ key_id: 'key-es-local' }),
            expect.objectContaining({ key_id: 'key-es-local-2' }),
          ],
        });
        expect(invalidateApiKeys).not.toHaveBeenCalled();
      });

      it('keeps a key whose publish got no clear answer through an unrelated save 11 minutes later', async () => {
        const publishUnit = jest
          .fn()
          .mockRejectedValueOnce(unansweredPublish())
          .mockResolvedValue(undefined);
        const { service, invalidateApiKeys, stored } = setup({ publishUnit });
        await expect(save(service)).rejects.toMatchObject({ statusCode: 502 });

        const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000);
        try {
          await save(service, unitWith([debugOut]));
        } finally {
          now.mockRestore();
        }

        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(stored()?.api_keys).toEqual([expect.objectContaining({ key_id: 'key-es-local' })]);
      });

      it('revokes every key of a destination deleted within 10 minutes of its creation', async () => {
        const { service, invalidateApiKeys, stored } = setup();
        await save(service, unitWith([localDestination('es-local'), debugOut]));
        await save(
          service,
          unitWith([
            localDestination('es-local', [
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
            ]),
            debugOut,
          ])
        );
        expect(invalidateApiKeys).not.toHaveBeenCalled();

        await save(service, unitWith([debugOut]));

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local', 'key-es-local-2']]]);
        expect(stored()?.api_keys).toEqual([]);
      });

      it('keeps the key a failed save could not revoke until the first save after the retirement period', async () => {
        const invalidateApiKeys = jest
          .fn()
          .mockRejectedValueOnce(new Error('security is down'))
          .mockImplementation(async (ids: string[]) => ({
            invalidated_api_keys: ids,
            previously_invalidated_api_keys: [],
            error_count: 0,
          }));
        const { service, stored } = setup({
          publishUnit: jest
            .fn()
            .mockRejectedValueOnce(rejectedPublish())
            .mockResolvedValue(undefined),
          invalidateApiKeys,
        });
        await expect(save(service)).rejects.toThrow('publish failed');

        await save(service);
        await save(service);

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
        expect(stored()?.api_keys).toEqual([
          expect.objectContaining({ key_id: 'key-es-local' }),
          expect.objectContaining({ key_id: 'key-es-local-2' }),
        ]);

        // Its destination uses a replacement younger than the retirement period.
        const now = jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.now() + PENDING_API_KEY_GRACE_PERIOD_MS + 1);
        await save(service);
        now.mockRestore();
        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);

        await afterRetirement(() => save(service));

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']], [['key-es-local']]]);
        expect(stored()).toMatchObject({
          secrets: { 'es-local-api-key': encodedKey('key-es-local-2') },
          api_keys: [expect.objectContaining({ key_id: 'key-es-local-2' })],
        });
      });

      it('keeps two young keys of a destination that was not on the stored unit', async () => {
        const { service, invalidateApiKeys, stored } = setup({
          stored: {
            unit_id: 'default',
            unit,
            secrets,
            api_keys: [registered('key-a'), registered('key-b')],
          },
        });

        await save(service);

        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(stored()?.api_keys?.map(({ key_id: keyId }) => keyId)).toEqual([
          'key-a',
          'key-b',
          'key-es-local',
        ]);
      });

      it('keeps a stored key the registry does not know when the destination id changes', async () => {
        const callerKey = encodedKey('caller-key');
        const { service, mint, invalidateApiKeys, stored } = setup({
          stored: {
            unit_id: 'default',
            unit: localUnit,
            secrets: { 'es-local-api-key': callerKey },
            api_keys: [],
          },
        });

        await save(
          service,
          unitWith([withCredential(localDestination('es-renamed'), 'es-local-api-key')])
        );

        expect(mint).not.toHaveBeenCalled();
        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(stored()?.secrets).toEqual({ 'es-local-api-key': callerKey });
      });

      it('uses a key sent with the request as sent', async () => {
        const { service, mint, stored } = setup();
        await save(service);

        await save(
          service,
          unitWith([
            localDestination('es-local', [
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
            ]),
          ]),
          { 'es-local-api-key': encodedKey('sent-key') }
        );

        expect(mint).toHaveBeenCalledTimes(1);
        expect(stored()?.secrets).toEqual({ 'es-local-api-key': encodedKey('sent-key') });
      });

      const sharedByTwo = unitWith([
        withCredential(localDestination('b'), 'es-local-api-key'),
        withCredential(localDestination('c'), 'es-local-api-key'),
      ]);
      const referencedFromPassword = unitWith([
        localDestination('es-renamed', [
          { name: 'password', value: { credential: 'es-local-api-key' } },
        ]),
      ]);

      it.each([
        ['two destinations', sharedByTwo, '[b, c]'],
        ['an entry not named api_key', referencedFromPassword, '[es-renamed]'],
      ])(
        'refuses a stored key Kibana created that %s reference, from the PUT and _validate',
        async (_, unitToSave, components) => {
          const { service, mint, publishUnit, validateUnit, invalidateApiKeys, stored } = setup();
          await save(service);
          const storedBefore = stored();
          const refusal = {
            statusCode: 400,
            message: expect.stringContaining(
              `Credential [es-local-api-key] holds an API key Kibana created for a local Elasticsearch destination, so only the api_key of one local Elasticsearch destination can reference it. It is referenced by ${components}.`
            ),
          };

          await expect(save(service, unitToSave)).rejects.toMatchObject(refusal);
          await expect(
            service.validateUpsert({ unitId: 'default', unit: unitToSave })
          ).rejects.toMatchObject(refusal);

          expect(mint).toHaveBeenCalledTimes(1);
          expect(validateUnit).toHaveBeenCalledTimes(1);
          expect(publishUnit).toHaveBeenCalledTimes(1);
          expect(invalidateApiKeys).not.toHaveBeenCalled();
          expect(stored()).toEqual(storedBefore);
        }
      );

      it('never names the key in the refusal', async () => {
        const { service } = setup();
        await save(service);

        const refusal = await save(service, sharedByTwo).catch((error: Error) => error);

        expect(refusal).toMatchObject({ statusCode: 400 });
        expect(String(refusal)).not.toContain('key-es-local');
        expect(String(refusal)).not.toContain(encodedKey('key-es-local'));
      });

      it('saves a shared credential whose stored key the registry does not know', async () => {
        const callerKey = encodedKey('caller-key');
        const { service, mint, invalidateApiKeys, stored } = setup({
          stored: {
            unit_id: 'default',
            unit: localUnit,
            secrets: { 'es-local-api-key': callerKey },
            api_keys: [],
          },
        });

        await save(service, sharedByTwo);

        expect(mint).not.toHaveBeenCalled();
        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(stored()).toMatchObject({
          unit: sharedByTwo,
          secrets: { 'es-local-api-key': callerKey },
        });
      });

      it('saves a shared credential with the key sent in the request', async () => {
        const { service, invalidateApiKeys, stored } = setup();
        await save(service);

        await save(service, sharedByTwo, { 'es-local-api-key': encodedKey('sent-key') });

        expect(stored()).toMatchObject({
          unit: sharedByTwo,
          secrets: { 'es-local-api-key': encodedKey('sent-key') },
        });
        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
      });

      it('keeps the keys of two destinations after the grace period', async () => {
        const { service, mint, invalidateApiKeys, stored } = setup();
        const twoDestinations = unitWith([localDestination('es-a'), localDestination('es-b')]);
        await save(service, twoDestinations);

        const now = jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.now() + PENDING_API_KEY_GRACE_PERIOD_MS + 1);
        await save(service, twoDestinations);
        now.mockRestore();

        expect(mint).toHaveBeenCalledTimes(2);
        expect(invalidateApiKeys).not.toHaveBeenCalled();
        expect(stored()?.secrets).toEqual({
          'es-a-api-key': encodedKey('key-es-a'),
          'es-b-api-key': encodedKey('key-es-b'),
        });
      });

      it('keeps the replacement a paused save minted when another save removes its destination', async () => {
        const { service, mint, invalidateApiKeys, stored } = setup();
        await save(service, unitWith([localDestination('es-local'), debugOut]));
        const mintAndRecord = mint.getMockImplementation();
        if (!mintAndRecord) {
          throw new Error('the mint hook has no implementation');
        }
        let reportMinted = () => {};
        const hasMinted = new Promise<void>((resolve) => {
          reportMinted = resolve;
        });
        let resume = () => {};
        const paused = new Promise<void>((resolve) => {
          resume = resolve;
        });
        mint.mockImplementationOnce(async (params) => {
          const minted = await mintAndRecord(params);
          reportMinted();
          await paused;
          return minted;
        });

        const changingPatterns = save(
          service,
          unitWith([
            localDestination('es-local', [
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app.otel-default' },
            ]),
            debugOut,
          ])
        );
        await hasMinted;
        await save(service, unitWith([debugOut]));

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);

        resume();
        await changingPatterns;

        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
        expect(stored()).toMatchObject({
          secrets: { 'es-local-api-key': encodedKey('key-es-local-2') },
          api_keys: [expect.objectContaining({ key_id: 'key-es-local-2' })],
        });
      });

      const revokedKeyConflict = {
        statusCode: 409,
        message:
          'Another save changed this Map and revoked an API key this save uses. Reload the Map and save again.',
      };
      const withIndex = (index: string) =>
        unitWith([
          localDestination('es-local', [{ name: 'index', telemetry: ['metrics'], value: index }]),
          debugOut,
        ]);
      /** Pauses the next save in validation, before it writes anything. */
      const pauseInValidation = (validateUnit: jest.Mock) => {
        let reportValidating = () => {};
        const validating = new Promise<void>((resolve) => {
          reportValidating = resolve;
        });
        let resume = () => {};
        const paused = new Promise<void>((resolve) => {
          resume = resolve;
        });
        validateUnit.mockImplementationOnce(async () => {
          reportValidating();
          await paused;
          return {};
        });
        return { validating, resume };
      };

      it('refuses a paused save whose minted key a later save revoked', async () => {
        const { service, mint, publishUnit, stored } = setup();
        await save(service, unitWith([localDestination('es-local'), debugOut]));
        const mintAndRecord = mint.getMockImplementation();
        if (!mintAndRecord) {
          throw new Error('the mint hook has no implementation');
        }
        let reportMinted = () => {};
        const hasMinted = new Promise<void>((resolve) => {
          reportMinted = resolve;
        });
        let resume = () => {};
        const paused = new Promise<void>((resolve) => {
          resume = resolve;
        });
        mint.mockImplementationOnce(async (params) => {
          const minted = await mintAndRecord(params);
          reportMinted();
          await paused;
          return minted;
        });

        const rotatingFirst = save(service, withIndex('metrics-app.otel-default'));
        await hasMinted;
        await save(service, withIndex('metrics-other.otel-default'));
        await save(service, unitWith([debugOut]));
        const storedAfterDelete = stored();
        expect(storedAfterDelete?.api_keys).toEqual([]);

        resume();

        await expect(rotatingFirst).rejects.toMatchObject(revokedKeyConflict);
        expect(publishUnit).toHaveBeenCalledTimes(3);
        expect(stored()).toEqual(storedAfterDelete);
      });

      it('refuses a stale save that would store the key a save deleting its destination revoked', async () => {
        const validateUnit = jest.fn().mockResolvedValue({});
        const { service, invalidateApiKeys, publishUnit, stored } = setup({ validateUnit });
        const withDestination = unitWith([localDestination('es-local'), debugOut]);
        await save(service, withDestination);
        const { validating, resume } = pauseInValidation(validateUnit);

        const stale = save(service, withDestination);
        await validating;
        await save(service, unitWith([debugOut]));
        expect(invalidateApiKeys.mock.calls).toEqual([[['key-es-local']]]);
        const storedAfterDelete = stored();

        resume();

        await expect(stale).rejects.toMatchObject(revokedKeyConflict);
        expect(publishUnit).toHaveBeenCalledTimes(2);
        expect(stored()).toEqual(storedAfterDelete);
      });

      it('saves after a conflict caused by recording an unrelated key', async () => {
        const validateUnit = jest.fn().mockResolvedValue({});
        const { service, soClient, stored } = setup({ validateUnit });
        await save(service);
        const { validating, resume } = pauseInValidation(validateUnit);

        const saving = save(service);
        await validating;
        await service.recordApiKey('default', {
          key_id: 'source-key',
          component_type: 'source',
          component_id: 'otlp-input',
          created_at: new Date().toISOString(),
        });
        const writesBefore = unitWrites(soClient).length;

        resume();

        await expect(saving).resolves.toMatchObject({ added_source_creation_ids: {} });
        expect(unitWrites(soClient).length - writesBefore).toBe(2);
        expect(stored()).toMatchObject({
          secrets: { 'es-local-api-key': encodedKey('key-es-local') },
          api_keys: [
            expect.objectContaining({ key_id: 'key-es-local' }),
            expect.objectContaining({ key_id: 'source-key' }),
          ],
        });
      });
    });

    const compiling = () => jest.fn().mockResolvedValue({ compiled_config: 'receivers: {}' });

    it('leaves the compiled config out of a save that minted, as it holds the placeholder key', async () => {
      const { service, mint } = setup({ validateUnit: compiling() });

      const result = await save(service);

      expect(mint).toHaveBeenCalledTimes(1);
      expect(result).not.toHaveProperty('compiled_config');
    });

    it('returns the compiled config of a save that minted nothing', async () => {
      const { service, mint } = setup({
        validateUnit: compiling(),
        stored: { unit_id: 'default', unit: localUnit, secrets: { 'es-local-api-key': 'STORED' } },
      });

      const result = await save(service);

      expect(mint).not.toHaveBeenCalled();
      expect(result).toHaveProperty('compiled_config', 'receivers: {}');
    });

    it('keeps the stored key of a destination', async () => {
      const { service, mint, stored } = setup({
        stored: { unit_id: 'default', unit: localUnit, secrets: { 'es-local-api-key': 'STORED' } },
      });

      await save(service);

      expect(mint).not.toHaveBeenCalled();
      expect(stored()?.secrets).toEqual({ 'es-local-api-key': 'STORED' });
    });

    it.each<[string, Parameters<typeof setup>[0], StreamsUnit.Configuration, StreamsUnit.Secrets]>([
      ['an unreferenced secret', {}, localUnit, { unused: 'x' }],
      [
        'another credential with no secret',
        {},
        unitWith([localDestination('es-local'), ...unit.destinations]),
        {},
      ],
      [
        'an invalid fixed index',
        {},
        unitWith([
          localDestination('es-local', [
            { name: 'index', telemetry: ['logs'], value: 'logs-billing-default' },
          ]),
        ]),
        {},
      ],
      [
        'a rejected remote destination',
        {
          probeRemoteDestination: jest
            .fn()
            .mockResolvedValue({ outcome: 'rejected', message: 'nope' }),
        },
        unitWith([
          localDestination('es-local'),
          {
            id: 'remote-1',
            type: 'remote_elasticsearch',
            supported_telemetry: ['logs'],
            config: [
              { name: 'endpoint', value: 'https://abc.elastic.cloud' },
              { name: 'api_key', value: { credential: 'remote-1-api-key' } },
            ],
          },
        ]),
        { 'remote-1-api-key': 'REMOTE-KEY' },
      ],
      [
        'the distributor validation',
        { validateUnit: jest.fn().mockRejectedValue(new StatusError('invalid unit', 400)) },
        localUnit,
        {},
      ],
      ['encryption that is not configured', { canEncrypt: false }, localUnit, {}],
    ])('mints nothing for a save refused by %s', async (_, options, unitToSave, secretsToSend) => {
      const { service, mint, soClient, publishUnit } = setup(options);

      await expect(save(service, unitToSave, secretsToSend)).rejects.toBeInstanceOf(StatusError);

      expect(mint).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('is refused like any credential with no secret by a service that cannot mint', async () => {
      const soClient = createSoClient();
      soClient.get.mockRejectedValue(notFoundError);

      await expect(
        createService({ soClient }).upsertUnit({ unitId: 'default', unit: localUnit })
      ).rejects.toMatchObject({
        statusCode: 400,
        message: 'Streams unit references credentials that have no secret: es-local-api-key',
      });
    });

    it('refuses a key scope above the pattern cap before minting', async () => {
      const { service, mint } = setup();
      const patterns = Array.from({ length: 33 }, (_, index) => `logs-app${index}-*`);

      await expect(
        save(
          service,
          unitWith([
            {
              ...localDestination('es-local'),
              supported_telemetry: ['docs'],
              config: [
                { name: 'write_patterns', telemetry: ['docs'], value: patterns },
                { name: 'api_key', value: { credential: 'es-local-api-key' } },
              ],
            },
          ])
        )
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(mint).not.toHaveBeenCalled();
    });

    it('keeps the 403 of a refused privilege check and revokes the keys it already minted', async () => {
      const refused = new StatusError("Your account can't create API keys.", 403);
      const { service, invalidateApiKeys, publishUnit, stored } = setup({
        mintError: (destinationId) => (destinationId === 'es-b' ? refused : undefined),
      });

      await expect(
        save(service, unitWith([localDestination('es-a'), localDestination('es-b')]))
      ).rejects.toBe(refused);

      expect(invalidateApiKeys).toHaveBeenCalledWith(['key-es-a']);
      // Only the registry entry of the first key was ever stored.
      expect(stored()).toMatchObject({ key_only: true, api_keys: [] });
      expect(publishUnit).not.toHaveBeenCalled();
    });

    it('revokes the minted key when the write fails', async () => {
      const writeError = new Error('write failed');
      const { service, publishUnit, invalidateApiKeys, stored } = setup({ writeError });

      await expect(save(service)).rejects.toBe(writeError);

      expect(publishUnit).not.toHaveBeenCalled();
      expect(invalidateApiKeys).toHaveBeenCalledWith(['key-es-local']);
      expect(stored()?.api_keys).toEqual([]);
    });

    it('rolls back and revokes the minted key when the distributor refuses the publish', async () => {
      const publishError = rejectedPublish();
      const { service, invalidateApiKeys, stored } = setup({
        stored: { unit_id: 'default', unit, secrets },
        publishUnit: jest.fn().mockRejectedValue(publishError),
      });

      await expect(save(service)).rejects.toBe(publishError);

      expect(invalidateApiKeys).toHaveBeenCalledWith(['key-es-local']);
      expect(stored()).toMatchObject({ unit, secrets, api_keys: [] });
    });

    it('keeps the minted key the stored unit still holds when the rollback fails', async () => {
      const publishError = rejectedPublish();
      const { service, invalidateApiKeys, stored } = setup({
        stored: { unit_id: 'default', unit, secrets },
        publishUnit: jest.fn().mockRejectedValue(publishError),
        rollbackError: new Error('rollback failed'),
      });

      await expect(save(service)).rejects.toBe(publishError);

      expect(invalidateApiKeys).not.toHaveBeenCalled();
      expect(stored()).toMatchObject({
        unit: localUnit,
        secrets: { 'es-local-api-key': encodedKey('key-es-local') },
        api_keys: [expect.objectContaining({ key_id: 'key-es-local', component_id: 'es-local' })],
      });
    });

    it('keeps the minted keys and logs it when it cannot read the stored unit', async () => {
      const publishError = rejectedPublish();
      const publishUnit = jest.fn();
      const { service, invalidateApiKeys, encryptedSavedObjectsClient, logger, stored } = setup({
        publishUnit,
      });
      publishUnit.mockImplementation(async () => {
        jest
          .mocked(encryptedSavedObjectsClient.getDecryptedAsInternalUser)
          .mockRejectedValue(new Error('read failed'));
        throw publishError;
      });

      await expect(save(service)).rejects.toBe(publishError);

      expect(invalidateApiKeys).not.toHaveBeenCalled();
      expect(stored()?.api_keys).toEqual([expect.objectContaining({ key_id: 'key-es-local' })]);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          'Kept the API keys a failed save of Streams unit [default] created: cannot read the stored unit'
        )
      );
    });

    it('logs a failed revoke without hiding the save error', async () => {
      const publishError = rejectedPublish();
      const { service, logger } = setup({
        publishUnit: jest.fn().mockRejectedValue(publishError),
        invalidateApiKeys: jest.fn().mockRejectedValue(new Error('security is down')),
      });

      await expect(save(service)).rejects.toBe(publishError);

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          'Failed to revoke the API keys a failed save of Streams unit [default] created'
        )
      );
    });

    it('validates a destination whose key is still to mint without minting', async () => {
      const { service, mint, validateUnit, soClient } = setup();

      await expect(service.validateUpsert({ unitId: 'default', unit: localUnit })).resolves.toEqual(
        { valid: true, diagnostics: [] }
      );

      expect(mint).not.toHaveBeenCalled();
      expect(validateUnit).toHaveBeenCalledWith({
        unit: localUnit,
        credentials: sealedFor(['es-local-api-key']),
      });
      expect(soClient.create).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
    });
  });
});
