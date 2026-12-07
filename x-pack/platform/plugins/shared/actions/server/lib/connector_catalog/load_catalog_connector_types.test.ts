/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ActionTypeRegistry } from '../../action_type_registry';
import { actionsConfigMock } from '../../actions_config.mock';
import { getConnectorType } from '../../fixtures';
import type { PluginSetupContract } from '../../plugin';
import { ActionExecutor } from '../action_executor';
import { ConnectorRateLimiter } from '../connector_rate_limiter';
import { loadFixture } from '../declarative_connectors/__fixtures__/load_fixture';
import { licenseStateMock } from '../license_state.mock';
import { TaskRunnerFactory } from '../task_runner_factory';
import { inMemoryMetricsMock } from '../../monitoring/in_memory_metrics.mock';
import { buildTypeFromStoredSpec } from './build_type_from_stored_spec';
import { loadCatalogConnectorTypes } from './load_catalog_connector_types';
import type {
  CatalogDefinitionRef,
  CatalogVerifier,
  ConnectorCatalogStorage,
  StoredCatalogDefinition,
} from './types';

const abuseIpdbYaml = loadFixture('abuseipdb-1.1.yaml');

const createYaml = (id: string, version: string): string =>
  abuseIpdbYaml
    .replace('id: .abuseipdb', `id: ${id}`)
    .replace('version: 1.1', `version: ${version}`);

const createDefinition = (
  id: string,
  version: string,
  yaml = createYaml(id, version)
): StoredCatalogDefinition => ({
  connectorId: id,
  version,
  yaml,
  contentHash: `sha256:${id}${version}`,
  catalogVersion: '2026.11.1',
});

const createManifest = (refs: CatalogDefinitionRef[]): { raw: string } => ({
  raw: JSON.stringify({ connectors: refs }),
});

const createStorage = ({
  manifest,
  definitions = [],
}: {
  manifest?: { raw: string; signature?: string };
  definitions?: StoredCatalogDefinition[];
}): jest.Mocked<Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions'>> => ({
  getManifest: jest.fn().mockResolvedValue(manifest),
  getDefinitions: jest
    .fn()
    .mockImplementation(async (refs: CatalogDefinitionRef[]) =>
      definitions.filter((definition) =>
        refs.some(
          ({ id, version }) => id === definition.connectorId && version === definition.version
        )
      )
    ),
});

describe('loadCatalogConnectorTypes', () => {
  const logger = loggingSystemMock.createLogger();
  const taskManager = taskManagerMock.createSetup();
  const getAxiosInstanceWithAuth = jest.fn();
  const actions = {
    getActionsConfigurationUtilities: () => actionsConfigMock.create(),
    getAxiosInstanceWithAuth,
    getCredential: jest.fn(),
    getClientLeasePool: jest.fn(),
    getRelayClient: jest.fn(),
    getConnectorJwtSigner: jest.fn(),
  } as unknown as PluginSetupContract;
  let registry: ActionTypeRegistry;

  const load = (
    storage: ReturnType<typeof createStorage>,
    signal: AbortSignal = new AbortController().signal,
    verifier?: CatalogVerifier
  ) =>
    loadCatalogConnectorTypes({
      storage,
      actionTypeRegistry: registry,
      buildType: (definition) => buildTypeFromStoredSpec(definition, actions),
      verifier,
      logger,
      signal,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    registry = new ActionTypeRegistry({
      licensing: licensingMock.createSetup(),
      taskManager,
      taskRunnerFactory: new TaskRunnerFactory(
        new ActionExecutor({
          isESOCanEncrypt: true,
          connectorRateLimiter: new ConnectorRateLimiter({
            config: { email: { limit: 100, lookbackWindow: '1m' } },
          }),
        }),
        inMemoryMetricsMock.create()
      ),
      actionsConfigUtils: actionsConfigMock.create(),
      licenseState: licenseStateMock.create(),
      inMemoryConnectors: [],
    });
  });

  it('registers a type per seeded id and defines its task type without an outbound call', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '1.0' },
        { id: '.declarative-b', version: '1.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '1.0'),
        createDefinition('.declarative-b', '1.0'),
      ],
    });

    await expect(load(storage)).resolves.toBe(2);

    expect(registry.has('.declarative-a')).toBe(true);
    expect(registry.has('.declarative-b')).toBe(true);
    expect(taskManager.registerTaskDefinitions).toHaveBeenCalledWith(
      expect.objectContaining({ 'actions:.declarative-a': expect.any(Object) })
    );
    expect(taskManager.registerTaskDefinitions).toHaveBeenCalledWith(
      expect.objectContaining({ 'actions:.declarative-b': expect.any(Object) })
    );
    expect(getAxiosInstanceWithAuth).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('registers nothing and does not warn when the manifest is missing', async () => {
    const storage = createStorage({});

    await expect(load(storage)).resolves.toBe(0);

    expect(storage.getDefinitions).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('registers nothing and does not warn when the manifest has no rows', async () => {
    const storage = createStorage({ manifest: createManifest([]) });

    await expect(load(storage)).resolves.toBe(0);

    expect(storage.getDefinitions).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('skips a manifest row that is not valid and keeps the others', async () => {
    const storage = createStorage({
      manifest: {
        raw: JSON.stringify({
          connectors: [
            { id: '.declarative-a', version: '1.0' },
            { id: 42, version: '1.0' },
            { id: '.declarative-b' },
            { id: '.declarative-c', version: 'not-a-version' },
            { id: '.declarative-d', version: '1.0.0' },
            { id: '.declarative-e', version: '1' },
            { id: '.declarative-f', version: '01.0' },
            null,
          ],
        }),
      },
      definitions: [createDefinition('.declarative-a', '1.0')],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(storage.getDefinitions).toHaveBeenCalledWith(
      [{ id: '.declarative-a', version: '1.0' }],
      expect.anything()
    );
  });

  it('warns and registers nothing when the manifest is not valid JSON', async () => {
    const storage = createStorage({ manifest: { raw: '{not json' } });

    await expect(load(storage)).resolves.toBe(0);

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('skips a bad spec with a warning and registers the others', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-good', version: '1.0' },
        { id: '.declarative-bad', version: '1.0' },
      ]),
      definitions: [
        createDefinition('.declarative-good', '1.0'),
        createDefinition('.declarative-bad', '1.0', 'id: [unclosed'),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(registry.has('.declarative-good')).toBe(true);
    expect(registry.has('.declarative-bad')).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.declarative-bad'));
  });

  it('skips a spec whose id is already registered and keeps the in-tree type', async () => {
    const inTreeType = getConnectorType({ id: '.declarative-a', name: 'In tree' });
    registry.register(inTreeType);
    const registeredBefore = registry.get('.declarative-a');
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '1.0' },
        { id: '.declarative-b', version: '1.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '1.0'),
        createDefinition('.declarative-b', '1.0'),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(registry.get('.declarative-a')).toBe(registeredBefore);
    expect(registry.get('.declarative-a').name).toBe('In tree');
    expect(registry.has('.declarative-b')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.declarative-a'));
  });

  it.each([
    ['1.0', '2.0'],
    ['2.0', '1.0'],
  ])('builds both stored versions in order: %s, %s', async (firstVersion, secondVersion) => {
    const buildType = jest.fn((definition: StoredCatalogDefinition) =>
      buildTypeFromStoredSpec(definition, actions)
    );
    const definitions = [
      createDefinition('.declarative-a', firstVersion),
      createDefinition('.declarative-a', secondVersion),
    ];
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: firstVersion },
        { id: '.declarative-a', version: secondVersion },
      ]),
      definitions,
    });

    await expect(
      loadCatalogConnectorTypes({
        storage,
        actionTypeRegistry: registry,
        buildType,
        logger,
        signal: new AbortController().signal,
      })
    ).resolves.toBe(1);

    expect(buildType).toHaveBeenCalledTimes(2);
    expect(buildType).toHaveBeenNthCalledWith(1, definitions[0]);
    expect(buildType).toHaveBeenNthCalledWith(2, definitions[1]);
    expect(registry.has('.declarative-a')).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('already registered'));
  });

  it('continues to another stored version when a version fails to build', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '2.0' },
        { id: '.declarative-a', version: '1.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '2.0', 'id: [unclosed'),
        createDefinition('.declarative-a', '1.0'),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(registry.has('.declarative-a')).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('still throws when an existing id is registered again after the load', async () => {
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0')],
    });
    await load(storage);

    expect(() =>
      registry.register(getConnectorType({ id: '.declarative-a', name: 'Again' }))
    ).toThrow('Action type ".declarative-a" is already registered.');
  });

  it('registers nothing when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0')],
    });

    await expect(load(storage, controller.signal)).resolves.toBe(0);

    expect(registry.has('.declarative-a')).toBe(false);
  });

  it('does not read definitions or warn when the manifest arrives after the signal aborted', async () => {
    const controller = new AbortController();
    const storage = createStorage({ manifest: { raw: 'not json' } });
    storage.getManifest.mockImplementation(async () => {
      controller.abort();
      return { raw: 'not json' } as never;
    });

    await expect(load(storage, controller.signal)).resolves.toBe(0);

    expect(storage.getDefinitions).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('registers nothing when the signal aborts while the reads are pending', async () => {
    const controller = new AbortController();
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0')],
    });
    storage.getDefinitions.mockImplementation(async () => {
      controller.abort();
      return [createDefinition('.declarative-a', '1.0')];
    });

    await expect(load(storage, controller.signal)).resolves.toBe(0);

    expect(registry.has('.declarative-a')).toBe(false);
  });

  describe('with a verifier', () => {
    const signedManifest = (refs: CatalogDefinitionRef[]) => ({
      raw: JSON.stringify({
        catalogVersion: '2026.11.1',
        connectors: refs.map(({ id, version }) => ({
          id,
          version,
          definitionUrl: `definitions/${id}/${version}.yaml`,
          contentHash: `sha256:${id}${version}`,
        })),
      }),
      signature: 'signature',
    });
    let verifier: jest.Mocked<CatalogVerifier>;

    beforeEach(() => {
      verifier = {
        verifyManifest: jest.fn().mockResolvedValue(undefined),
        verifyDefinition: jest.fn().mockResolvedValue(undefined),
        verifyAsset: jest.fn(),
      };
    });

    it('checks the stored manifest and each definition against its manifest row', async () => {
      const manifest = signedManifest([{ id: '.declarative-a', version: '1.0' }]);
      const storage = createStorage({
        manifest,
        definitions: [createDefinition('.declarative-a', '1.0')],
      });

      await expect(load(storage, undefined, verifier)).resolves.toBe(1);

      expect(verifier.verifyManifest).toHaveBeenCalledWith(manifest.raw, 'signature');
      expect(verifier.verifyDefinition).toHaveBeenCalledWith(
        expect.objectContaining({ id: '.declarative-a', contentHash: 'sha256:.declarative-a1.0' }),
        createYaml('.declarative-a', '1.0')
      );
    });

    it('reads no definition when the stored manifest fails its check', async () => {
      verifier.verifyManifest.mockRejectedValue(new Error('signature does not verify'));
      const storage = createStorage({
        manifest: signedManifest([{ id: '.declarative-a', version: '1.0' }]),
        definitions: [createDefinition('.declarative-a', '1.0')],
      });

      await expect(load(storage, undefined, verifier)).rejects.toThrow('signature does not verify');

      expect(storage.getDefinitions).not.toHaveBeenCalled();
      expect(registry.has('.declarative-a')).toBe(false);
    });

    it('skips a definition that fails its check and registers the others', async () => {
      verifier.verifyDefinition.mockImplementation(async ({ id }) => {
        if (id === '.declarative-a') {
          throw new Error('does not match its contentHash');
        }
      });
      const storage = createStorage({
        manifest: signedManifest([
          { id: '.declarative-a', version: '1.0' },
          { id: '.declarative-b', version: '1.0' },
        ]),
        definitions: [
          createDefinition('.declarative-a', '1.0'),
          createDefinition('.declarative-b', '1.0'),
        ],
      });

      await expect(load(storage, undefined, verifier)).resolves.toBe(1);

      expect(registry.has('.declarative-a')).toBe(false);
      expect(registry.has('.declarative-b')).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        'Skipping catalog connector ".declarative-a" version 1.0: does not match its contentHash'
      );
    });

    it('skips a definition whose manifest row has no content hash', async () => {
      const storage = createStorage({
        manifest: {
          raw: JSON.stringify({
            catalogVersion: '2026.11.1',
            connectors: [{ id: '.declarative-a', version: '1.0' }],
          }),
          signature: 'signature',
        },
        definitions: [createDefinition('.declarative-a', '1.0')],
      });

      await expect(load(storage, undefined, verifier)).resolves.toBe(0);

      expect(verifier.verifyDefinition).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Skipping catalog connector ".declarative-a" version 1.0: it is not a valid row of the stored manifest'
      );
    });
  });
});
