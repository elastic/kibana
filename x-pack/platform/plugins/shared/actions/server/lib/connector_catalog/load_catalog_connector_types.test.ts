/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { analyticsServiceMock, securityServiceMock } from '@kbn/core/server/mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { eventLoggerMock } from '@kbn/event-log-plugin/server/mocks';
import { spacesServiceMock } from '@kbn/spaces-plugin/server/spaces_service/spaces_service.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ActionTypeRegistry } from '../../action_type_registry';
import { actionsConfigMock } from '../../actions_config.mock';
import { getConnectorType } from '../../fixtures';
import type { PluginSetupContract } from '../../plugin';
import { ActionExecutionSourceType } from '../action_execution_source';
import { ActionExecutor } from '../action_executor';
import { SpecVersionUnavailableError } from '../errors';
import { ConnectorRateLimiter } from '../connector_rate_limiter';
import { loadFixture } from '../declarative_connectors/__fixtures__/load_fixture';
import { licenseStateMock } from '../license_state.mock';
import { TaskRunnerFactory } from '../task_runner_factory';
import { inMemoryMetricsMock } from '../../monitoring/in_memory_metrics.mock';
import { actionsAuthorizationMock, actionsMock } from '../../mocks';
import { buildTypeFromStoredSpec } from './build_type_from_stored_spec';
import { createCatalogIconStore } from './catalog_icon_store';
import { loadCatalogConnectorTypes } from './load_catalog_connector_types';
import type {
  CatalogDefinitionRef,
  ConnectorCatalogStorage,
  StoredCatalogAsset,
  StoredCatalogDefinition,
} from './types';

const abuseIpdbYaml = loadFixture('abuseipdb-1.1.0.yaml');

const createYaml = (id: string, version: string): string =>
  abuseIpdbYaml
    .replace('id: .abuseipdb', `id: ${id}`)
    .replace('version: 1.1.0', `version: ${version}`);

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

const iconHash = (char: string): string => char.repeat(64);

const createManifest = (
  refs: CatalogDefinitionRef[],
  iconHashes: Record<string, string> = {}
): { raw: string } => ({
  raw: JSON.stringify({
    connectors: refs,
    typeMetadata: Object.fromEntries(
      Object.entries(iconHashes).map(([id, sha256]) => [
        id,
        { icon: { path: `assets/${sha256}.svg`, contentHash: `sha256:${sha256}` } },
      ])
    ),
  }),
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const createAsset = (sha256: string, svg = SVG): StoredCatalogAsset => ({
  sha256,
  content: Buffer.from(svg).toString('base64'),
});

const createStorage = ({
  manifest,
  definitions = [],
  assets = [],
}: {
  manifest?: { raw: string };
  definitions?: StoredCatalogDefinition[];
  assets?: StoredCatalogAsset[];
}): jest.Mocked<Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions' | 'getAssets'>> => ({
  getAssets: jest
    .fn()
    .mockImplementation(async (sha256s: string[]) =>
      assets.filter(({ sha256 }) => sha256s.includes(sha256))
    ),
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
  const KIBANA_VERSION = '9.5.0';
  const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
  let registry: ActionTypeRegistry;
  let iconStore: ReturnType<typeof createCatalogIconStore>;
  let actionExecutor: ActionExecutor;
  let licenseState: ReturnType<typeof licenseStateMock.create>;

  const createLicensedYaml = (id: string, version: string, minimumLicense: string) =>
    createYaml(id, version).replace('minimumLicense: gold', `minimumLicense: ${minimumLicense}`);

  const executeConnector = async (typeId: string, specVersion: string) => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      id: 'connector-1',
      type: 'action',
      attributes: {
        name: 'connector',
        actionTypeId: typeId,
        specVersion,
        config: {},
        secrets: {},
        isMissingSecrets: false,
      },
      references: [],
    });
    return actionExecutor.execute({
      actionExecutionId: 'execution-1',
      actionId: 'connector-1',
      params: {},
      executionId: 'execution-id',
      request: {} as KibanaRequest,
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: 'test' },
    });
  };

  const load = (
    storage: ReturnType<typeof createStorage>,
    signal: AbortSignal = new AbortController().signal
  ) =>
    loadCatalogConnectorTypes({
      storage,
      actionTypeRegistry: registry,
      iconStore,
      buildType: (definition) => buildTypeFromStoredSpec(definition, actions),
      logger,
      signal,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    iconStore = createCatalogIconStore();
    actionExecutor = new ActionExecutor({
      isESOCanEncrypt: true,
      connectorRateLimiter: new ConnectorRateLimiter({
        config: { email: { limit: 100, lookbackWindow: '1m' } },
      }),
    });
    licenseState = licenseStateMock.create();
    licenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
    registry = new ActionTypeRegistry({
      licensing: licensingMock.createSetup(),
      taskManager,
      taskRunnerFactory: new TaskRunnerFactory(actionExecutor, inMemoryMetricsMock.create()),
      actionsConfigUtils: actionsConfigMock.create(),
      licenseState,
      inMemoryConnectors: [],
    });
    const spaces = spacesServiceMock.createStartContract();
    const security = securityServiceMock.createStart();
    const authorization = actionsAuthorizationMock.create();
    actionExecutor.initialize({
      logger,
      kibanaVersion: KIBANA_VERSION,
      spaces,
      security,
      getServices: () => actionsMock.createServices(),
      getUnsecuredServices: () => actionsMock.createUnsecuredServices(),
      actionTypeRegistry: registry,
      analyticsService: analyticsServiceMock.createAnalyticsServiceStart(),
      encryptedSavedObjectsClient,
      eventLogger: eventLoggerMock.create(),
      getActionsAuthorizationWithRequest: jest.fn().mockReturnValue(authorization),
      getCurrentUserProfileIdFromAPIKey: jest.fn().mockResolvedValue(undefined),
      inMemoryConnectors: [],
    });
  });

  it('registers a type per seeded id and defines its task type without an outbound call', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '1.0.0' },
        { id: '.declarative-b', version: '1.0.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '1.0.0'),
        createDefinition('.declarative-b', '1.0.0'),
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
            { id: '.declarative-a', version: '1.0.0' },
            { id: 42, version: '1.0.0' },
            { id: '.declarative-b' },
            { id: '.declarative-c', version: 'not-a-version' },
            { id: '.declarative-d', version: '1.0' },
            { id: '.declarative-e', version: '1' },
            { id: '.declarative-f', version: '01.0.0' },
            null,
          ],
        }),
      },
      definitions: [createDefinition('.declarative-a', '1.0.0')],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(storage.getDefinitions).toHaveBeenCalledWith(
      [{ id: '.declarative-a', version: '1.0.0' }],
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
        { id: '.declarative-good', version: '1.0.0' },
        { id: '.declarative-bad', version: '1.0.0' },
      ]),
      definitions: [
        createDefinition('.declarative-good', '1.0.0'),
        createDefinition('.declarative-bad', '1.0.0', 'id: [unclosed'),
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
        { id: '.declarative-a', version: '1.0.0' },
        { id: '.declarative-b', version: '1.0.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '1.0.0'),
        createDefinition('.declarative-b', '1.0.0'),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(registry.get('.declarative-a')).toBe(registeredBefore);
    expect(registry.get('.declarative-a').name).toBe('In tree');
    expect(registry.has('.declarative-b')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.declarative-a'));
  });

  it.each([
    ['1.0.0', '2.0.0'],
    ['2.0.0', '1.0.0'],
  ])(
    'registers one versioned type serving both stored versions in order: %s, %s',
    async (firstVersion, secondVersion) => {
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
          iconStore,
          buildType,
          logger,
          signal: new AbortController().signal,
        })
      ).resolves.toBe(1);

      expect(buildType).toHaveBeenCalledTimes(2);
      expect(buildType).toHaveBeenNthCalledWith(1, definitions[0]);
      expect(buildType).toHaveBeenNthCalledWith(2, definitions[1]);
      expect(registry.isVersioned('.declarative-a')).toBe(true);
      expect(registry.get('.declarative-a', '1.0')).toBeDefined();
      expect(registry.get('.declarative-a', '2.0')).toBeDefined();
      expect(registry.getAllTypes().filter((id) => id === '.declarative-a')).toHaveLength(1);
      expect(taskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    }
  );

  it('adds a newly stored version to the existing entry on a second load', async () => {
    await load(
      createStorage({
        manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
        definitions: [createDefinition('.declarative-a', '1.0.0')],
      })
    );

    await expect(
      load(
        createStorage({
          manifest: createManifest([
            { id: '.declarative-a', version: '1.0.0' },
            { id: '.declarative-a', version: '1.1.0' },
          ]),
          definitions: [
            createDefinition('.declarative-a', '1.0.0'),
            createDefinition('.declarative-a', '1.1.0'),
          ],
        })
      )
    ).resolves.toBe(0);

    expect(registry.hasVersion('.declarative-a', '1.0.0')).toBe(true);
    expect(registry.hasVersion('.declarative-a', '1.1.0')).toBe(true);
    expect(taskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('version 1.0.0: version is already loaded')
    );
  });

  describe('patch resolution', () => {
    const ID = '.declarative-a';
    const rowsFor = (versions: string[]) =>
      createManifest(versions.map((version) => ({ id: ID, version })));
    const definitionsFor = (versions: string[]) =>
      versions.map((version) => createDefinition(ID, version));
    const runningVersion = (pin: string) => registry.get(ID, pin).spec?.metadata.specVersion;

    it('builds only the highest patch of each major.minor', async () => {
      const versions = ['1.5.0', '1.5.1', '1.6.0'];
      const storage = createStorage({
        manifest: rowsFor(versions),
        definitions: definitionsFor(versions),
      });

      await expect(load(storage)).resolves.toBe(1);

      expect(storage.getDefinitions).toHaveBeenCalledTimes(1);
      expect(storage.getDefinitions).toHaveBeenCalledWith(
        [
          { id: ID, version: '1.5.1' },
          { id: ID, version: '1.6.0' },
        ],
        expect.anything()
      );
      expect(runningVersion('1.5')).toBe('1.5.1');
      expect(runningVersion('1.6')).toBe('1.6.0');
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it.each([
      ['ascending', ['1.5.0', '1.5.1', '1.5.10', '1.5.9']],
      ['descending', ['1.5.9', '1.5.10', '1.5.1', '1.5.0']],
    ])('picks the highest patch by number when the rows are %s', async (_order, versions) => {
      const storage = createStorage({
        manifest: rowsFor(versions),
        definitions: definitionsFor(versions),
      });

      await load(storage);

      expect(storage.getDefinitions).toHaveBeenCalledWith(
        [{ id: ID, version: '1.5.10' }],
        expect.anything()
      );
      expect(runningVersion('1.5')).toBe('1.5.10');
    });

    it('keeps the highest patch separately for each connector id', async () => {
      const storage = createStorage({
        manifest: createManifest([
          { id: '.declarative-a', version: '1.0.0' },
          { id: '.declarative-b', version: '1.0.2' },
          { id: '.declarative-a', version: '1.0.1' },
          { id: '.declarative-b', version: '1.0.0' },
        ]),
        definitions: [
          createDefinition('.declarative-a', '1.0.1'),
          createDefinition('.declarative-b', '1.0.2'),
        ],
      });

      await expect(load(storage)).resolves.toBe(2);

      expect(storage.getDefinitions).toHaveBeenCalledWith(
        expect.arrayContaining([
          { id: '.declarative-a', version: '1.0.1' },
          { id: '.declarative-b', version: '1.0.2' },
        ]),
        expect.anything()
      );
      expect(registry.get('.declarative-a', '1.0').spec?.metadata.specVersion).toBe('1.0.1');
      expect(registry.get('.declarative-b', '1.0').spec?.metadata.specVersion).toBe('1.0.2');
    });

    it('moves the pin to a higher patch added by a later load', async () => {
      const first = ['1.5.0', '1.5.1', '1.6.0'];
      await load(createStorage({ manifest: rowsFor(first), definitions: definitionsFor(first) }));
      expect(runningVersion('1.5')).toBe('1.5.1');

      const second = [...first, '1.5.2'];
      await expect(
        load(createStorage({ manifest: rowsFor(second), definitions: definitionsFor(second) }))
      ).resolves.toBe(0);

      expect(runningVersion('1.5')).toBe('1.5.2');
      expect(runningVersion('1.6')).toBe('1.6.0');
      expect(taskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    });

    it('does not change an older pin when a later load adds a higher minor patch', async () => {
      const first = ['1.5.0', '1.6.0'];
      await load(createStorage({ manifest: rowsFor(first), definitions: definitionsFor(first) }));

      const second = [...first, '1.6.1'];
      await load(createStorage({ manifest: rowsFor(second), definitions: definitionsFor(second) }));

      expect(runningVersion('1.5')).toBe('1.5.0');
      expect(runningVersion('1.6')).toBe('1.6.1');
    });

    describe('when the highest patch fails to build', () => {
      const brokenYaml = 'id: [unclosed';

      it('does not build a lower patch, marks the highest, and fails closed for the pin', async () => {
        const buildType = jest.fn((definition: StoredCatalogDefinition) =>
          buildTypeFromStoredSpec(definition, actions)
        );
        const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
        const storage = createStorage({
          manifest: rowsFor(['1.5.0', '1.5.1']),
          definitions: [createDefinition(ID, '1.5.0'), createDefinition(ID, '1.5.1', brokenYaml)],
        });

        await loadCatalogConnectorTypes({
          storage,
          actionTypeRegistry: registry,
          iconStore,
          buildType,
          logger,
          signal: new AbortController().signal,
        });

        expect(buildType).toHaveBeenCalledTimes(1);
        expect(buildType).toHaveBeenCalledWith(expect.objectContaining({ version: '1.5.1' }));
        expect(markUnbuildableVersion).toHaveBeenCalledWith(ID, '1.5.1');
        expect(() => registry.get(ID, '1.5')).toThrow(
          expect.objectContaining({
            constructor: SpecVersionUnavailableError,
            reason: 'cannot_build',
            specVersion: '1.5.1',
          })
        );
      });

      it('fails closed on a node that built the previous patch in an earlier load', async () => {
        await load(
          createStorage({ manifest: rowsFor(['1.5.0']), definitions: definitionsFor(['1.5.0']) })
        );
        expect(runningVersion('1.5')).toBe('1.5.0');

        await load(
          createStorage({
            manifest: rowsFor(['1.5.0', '1.5.1']),
            definitions: [createDefinition(ID, '1.5.0'), createDefinition(ID, '1.5.1', brokenYaml)],
          })
        );

        expect(() => registry.get(ID, '1.5')).toThrow(
          expect.objectContaining({ reason: 'cannot_build', specVersion: '1.5.1' })
        );
        const result = await executeConnector(ID, '1.5');
        expect(result).toEqual(
          expect.objectContaining({
            status: 'error',
            retry: false,
            message: expect.stringContaining('"1.5.1"'),
          })
        );
      });

      it('recovers the pin when a later load builds a higher patch', async () => {
        await load(
          createStorage({
            manifest: rowsFor(['1.5.0', '1.5.1']),
            definitions: [createDefinition(ID, '1.5.0'), createDefinition(ID, '1.5.1', brokenYaml)],
          })
        );
        expect(() => registry.get(ID, '1.5')).toThrow(SpecVersionUnavailableError);

        await load(
          createStorage({
            manifest: rowsFor(['1.5.0', '1.5.1', '1.5.2']),
            definitions: definitionsFor(['1.5.2']),
          })
        );

        expect(runningVersion('1.5')).toBe('1.5.2');
      });

      it('does not affect another minor of the same connector', async () => {
        await load(
          createStorage({
            manifest: rowsFor(['1.5.1', '1.6.0']),
            definitions: [createDefinition(ID, '1.5.1', brokenYaml), createDefinition(ID, '1.6.0')],
          })
        );

        expect(runningVersion('1.6')).toBe('1.6.0');
        expect(() => registry.get(ID, '1.5')).toThrow(
          expect.objectContaining({ reason: 'cannot_build' })
        );
      });
    });

    it('does not build a patch that is already loaded when the highest row is unchanged', async () => {
      const versions = ['1.5.0', '1.5.1'];
      await load(
        createStorage({ manifest: rowsFor(versions), definitions: definitionsFor(versions) })
      );
      const buildType = jest.fn((definition: StoredCatalogDefinition) =>
        buildTypeFromStoredSpec(definition, actions)
      );

      await loadCatalogConnectorTypes({
        storage: createStorage({
          manifest: rowsFor(versions),
          definitions: definitionsFor(versions),
        }),
        actionTypeRegistry: registry,
        iconStore,
        buildType,
        logger,
        signal: new AbortController().signal,
      });

      expect(buildType).not.toHaveBeenCalled();
      expect(runningVersion('1.5')).toBe('1.5.1');
    });
  });

  it('skips a duplicate version row in the same load with a warning', async () => {
    const buildType = jest.fn((definition: StoredCatalogDefinition) =>
      buildTypeFromStoredSpec(definition, actions)
    );
    const definition = createDefinition('.declarative-a', '1.0.0');
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [definition, definition],
    });

    await expect(
      loadCatalogConnectorTypes({
        storage,
        actionTypeRegistry: registry,
        iconStore,
        buildType,
        logger,
        signal: new AbortController().signal,
      })
    ).resolves.toBe(1);

    expect(buildType).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('already loaded'));
  });

  it('marks only a version that fails to build as unbuildable and keeps the good version', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '2.0.0' },
        { id: '.declarative-a', version: '1.0.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '2.0.0', 'id: [unclosed'),
        createDefinition('.declarative-a', '1.0.0'),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(registry.get('.declarative-a', '1.0')).toBeDefined();
    expect(() => registry.get('.declarative-a', '2.0')).toThrow(
      expect.objectContaining({
        constructor: SpecVersionUnavailableError,
        reason: 'cannot_build',
      })
    );

    const result = await executeConnector('.declarative-a', '2.0');
    expect(result).toEqual(
      expect.objectContaining({
        actionId: 'connector-1',
        status: 'error',
        retry: false,
        message: expect.stringContaining('"2.0.0"'),
      })
    );
    expect(result.message).toContain(KIBANA_VERSION);
  });

  it('marks only a version that fails the license check as unbuildable', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '1.0.0' },
        { id: '.declarative-a', version: '2.0.0' },
      ]),
      definitions: [
        createDefinition('.declarative-a', '1.0.0'),
        createDefinition(
          '.declarative-a',
          '2.0.0',
          createLicensedYaml('.declarative-a', '2.0.0', 'basic')
        ),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('gold license'));
    expect(registry.get('.declarative-a', '1.0')).toBeDefined();
    expect(() => registry.get('.declarative-a', '2.0')).toThrow(
      expect.objectContaining({ reason: 'cannot_build' })
    );

    const result = await executeConnector('.declarative-a', '2.0');
    expect(result).toEqual(
      expect.objectContaining({
        status: 'error',
        retry: false,
        message: expect.stringContaining('"2.0.0"'),
      })
    );
    expect(result.message).toContain(KIBANA_VERSION);
  });

  it('marks a version as unbuildable when its license tier differs from the registered version', async () => {
    const storage = createStorage({
      manifest: createManifest([
        { id: '.declarative-a', version: '1.0.0' },
        { id: '.declarative-a', version: '1.1.0' },
      ]),
      definitions: [
        createDefinition(
          '.declarative-a',
          '1.0.0',
          createLicensedYaml('.declarative-a', '1.0.0', 'gold')
        ),
        createDefinition(
          '.declarative-a',
          '1.1.0',
          createLicensedYaml('.declarative-a', '1.1.0', 'enterprise')
        ),
      ],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'requires "enterprise" license, which does not match the registered "gold" license'
      )
    );
    expect(registry.get('.declarative-a', '1.0')).toBeDefined();
    expect(registry.hasVersion('.declarative-a', '1.1.0')).toBe(false);
    expect(() => registry.get('.declarative-a', '1.1')).toThrow(
      expect.objectContaining({
        constructor: SpecVersionUnavailableError,
        reason: 'cannot_build',
      })
    );

    const result = await executeConnector('.declarative-a', '1.1');
    expect(result).toEqual(
      expect.objectContaining({
        status: 'error',
        retry: false,
        message: expect.stringContaining('"1.1.0"'),
      })
    );
    expect(result.message).toContain(KIBANA_VERSION);
  });

  it('warns about manifest rows with an invalid or major 0 version and does not mark them', async () => {
    const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
    const storage = createStorage({
      manifest: {
        raw: JSON.stringify({
          connectors: [
            { id: '.declarative-a', version: '1.0.0' },
            { id: '.declarative-b', version: '0.1.0' },
            { id: '.declarative-c', version: '0.0.0' },
            { id: '.declarative-d', version: 'not-a-version' },
            { id: '.declarative-e' },
          ],
        }),
      },
      definitions: [createDefinition('.declarative-a', '1.0.0')],
    });

    await expect(load(storage)).resolves.toBe(1);

    expect(logger.warn).toHaveBeenCalledTimes(4);
    for (const id of ['.declarative-b', '.declarative-c', '.declarative-d', '.declarative-e']) {
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(`"${id}"`));
    }
    expect(markUnbuildableVersion).not.toHaveBeenCalled();
  });

  it('skips a manifest row with a 2-part version with a warning that names the format', async () => {
    const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0')],
    });

    await expect(load(storage)).resolves.toBe(0);

    expect(storage.getDefinitions).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('"major.minor.patch" version')
    );
    expect(markUnbuildableVersion).not.toHaveBeenCalled();
    expect(registry.has('.declarative-a')).toBe(false);
  });

  it('warns about a stored definition with an invalid or major 0 version and does not mark it', async () => {
    const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
    const buildType = jest.fn((definition: StoredCatalogDefinition) =>
      buildTypeFromStoredSpec(definition, actions)
    );
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
    });
    storage.getDefinitions.mockResolvedValue([
      createDefinition('.declarative-a', '0.1.0'),
      createDefinition('.declarative-a', '1.0'),
    ]);

    await expect(
      loadCatalogConnectorTypes({
        storage,
        actionTypeRegistry: registry,
        iconStore,
        buildType,
        logger,
        signal: new AbortController().signal,
      })
    ).resolves.toBe(0);

    expect(buildType).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(markUnbuildableVersion).not.toHaveBeenCalled();
    expect(registry.has('.declarative-a')).toBe(false);
  });

  it('does not mark a version unbuildable when its id is already registered in-tree', async () => {
    registry.register(getConnectorType({ id: '.declarative-a', name: 'In tree' }));
    const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0')],
    });

    await expect(load(storage)).resolves.toBe(0);

    expect(registry.isVersioned('.declarative-a')).toBe(false);
    expect(registry.get('.declarative-a').name).toBe('In tree');
    expect(markUnbuildableVersion).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('already registered'));
  });

  it('does not mark an in-tree id unbuildable when its stored YAML fails to build', async () => {
    registry.register(getConnectorType({ id: '.declarative-a', name: 'In tree' }));
    const markUnbuildableVersion = jest.spyOn(registry, 'markUnbuildableVersion');
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0', 'id: [unclosed')],
    });

    await expect(load(storage)).resolves.toBe(0);

    expect(registry.isVersioned('.declarative-a')).toBe(false);
    expect(registry.get('.declarative-a').name).toBe('In tree');
    expect(markUnbuildableVersion).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.declarative-a'));
  });

  it.each([
    [
      'version',
      createYaml('.declarative-a', '1.1.0'),
      'holds a spec for ".declarative-a" version 1.1.0',
    ],
    [
      'id',
      createYaml('.declarative-other', '1.0.0'),
      'holds a spec for ".declarative-other" version 1.0.0',
    ],
  ])(
    'fails closed and marks the version unbuildable when the stored row has a different %s than its YAML',
    async (_field, yaml, expectedMessage) => {
      const storage = createStorage({
        manifest: createManifest([
          { id: '.declarative-a', version: '2.0.0' },
          { id: '.declarative-a', version: '1.0.0' },
        ]),
        definitions: [
          createDefinition('.declarative-a', '2.0.0'),
          createDefinition('.declarative-a', '1.0.0', yaml),
        ],
      });

      await expect(load(storage)).resolves.toBe(1);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(expectedMessage));
      expect(registry.get('.declarative-a', '2.0')).toBeDefined();
      expect(registry.hasVersion('.declarative-a', '1.0.0')).toBe(false);
      expect(() => registry.get('.declarative-a', '1.0')).toThrow(
        expect.objectContaining({
          constructor: SpecVersionUnavailableError,
          reason: 'cannot_build',
        })
      );

      const result = await executeConnector('.declarative-a', '1.0');
      expect(result).toEqual(expect.objectContaining({ status: 'error', retry: false }));
    }
  );

  it('still throws when an existing id is registered again after the load', async () => {
    const storage = createStorage({
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0')],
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
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0')],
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
      manifest: createManifest([{ id: '.declarative-a', version: '1.0.0' }]),
      definitions: [createDefinition('.declarative-a', '1.0.0')],
    });
    storage.getDefinitions.mockImplementation(async () => {
      controller.abort();
      return [createDefinition('.declarative-a', '1.0.0')];
    });

    await expect(load(storage, controller.signal)).resolves.toBe(0);

    expect(registry.has('.declarative-a')).toBe(false);
  });

  describe('icons', () => {
    const definitions = [
      createDefinition('.declarative-a', '1.0.0'),
      createDefinition('.declarative-b', '1.0.0'),
    ];
    const refs = [
      { id: '.declarative-a', version: '1.0.0' },
      { id: '.declarative-b', version: '1.0.0' },
    ];

    it('stores the decoded icon bytes per connector id with 1 asset read', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, {
          '.declarative-a': iconHash('a'),
          '.declarative-b': iconHash('b'),
        }),
        definitions,
        assets: [createAsset(iconHash('a')), createAsset(iconHash('b'), '<svg id="b"/>')],
      });

      await load(storage);

      expect(storage.getAssets).toHaveBeenCalledTimes(1);
      expect(iconStore.get('.declarative-a')?.toString()).toBe(SVG);
      expect(iconStore.get('.declarative-b')?.toString()).toBe('<svg id="b"/>');
    });

    it('reads icons only for connectors with a registered catalog version', async () => {
      registry.register(getConnectorType({ id: '.in-tree', name: 'In tree' }));
      const storage = createStorage({
        manifest: createManifest(
          [
            { id: '.in-tree', version: '1.0.0' },
            { id: '.failed', version: '1.0.0' },
            { id: '.declarative-a', version: '2.0.0' },
            { id: '.declarative-a', version: '1.0.0' },
          ],
          {
            '.in-tree': iconHash('b'),
            '.failed': iconHash('c'),
            '.declarative-a': iconHash('a'),
          }
        ),
        definitions: [
          createDefinition('.in-tree', '1.0.0'),
          createDefinition('.failed', '1.0.0', 'id: [unclosed'),
          createDefinition('.declarative-a', '2.0.0', 'id: [unclosed'),
          createDefinition('.declarative-a', '1.0.0'),
        ],
        assets: [
          createAsset(iconHash('a')),
          createAsset(iconHash('b')),
          createAsset(iconHash('c')),
        ],
      });

      await expect(load(storage)).resolves.toBe(1);

      expect(storage.getAssets).toHaveBeenCalledWith([iconHash('a')], expect.anything());
      expect(iconStore.has('.in-tree')).toBe(false);
      expect(iconStore.has('.failed')).toBe(false);
      expect(iconStore.get('.declarative-a')?.toString()).toBe(SVG);
    });

    it('loads an icon without a source path using its normalized hash', async () => {
      const sha256 = iconHash('a');
      const storage = createStorage({
        manifest: {
          raw: JSON.stringify({
            connectors: refs,
            typeMetadata: {
              '.declarative-a': { icon: { contentHash: `sha256:${sha256.toUpperCase()}` } },
            },
          }),
        },
        definitions,
        assets: [createAsset(sha256)],
      });

      await load(storage);

      expect(storage.getAssets).toHaveBeenCalledWith([sha256], expect.anything());
      expect(iconStore.get('.declarative-a')?.toString()).toBe(SVG);
    });

    it('reads a shared asset once', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, {
          '.declarative-a': iconHash('a'),
          '.declarative-b': iconHash('a'),
        }),
        definitions,
        assets: [createAsset(iconHash('a'))],
      });

      await load(storage);

      expect(storage.getAssets).toHaveBeenCalledWith([iconHash('a')], expect.anything());
      expect(iconStore.has('.declarative-a')).toBe(true);
      expect(iconStore.has('.declarative-b')).toBe(true);
    });

    it('does not read assets when the manifest has no icons', async () => {
      const storage = createStorage({ manifest: createManifest(refs), definitions });

      await expect(load(storage)).resolves.toBe(2);

      expect(storage.getAssets).not.toHaveBeenCalled();
      expect(iconStore.has('.declarative-a')).toBe(false);
    });

    it('skips an icon whose asset is missing and keeps the others', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, {
          '.declarative-a': iconHash('a'),
          '.declarative-b': iconHash('b'),
        }),
        definitions,
        assets: [createAsset(iconHash('b'))],
      });

      await expect(load(storage)).resolves.toBe(2);

      expect(iconStore.has('.declarative-a')).toBe(false);
      expect(iconStore.has('.declarative-b')).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('".declarative-a"'));
    });

    it('skips an icon whose asset content is empty or not a string', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, {
          '.declarative-a': iconHash('a'),
          '.declarative-b': iconHash('b'),
        }),
        definitions,
        assets: [
          { sha256: iconHash('a'), content: '' },
          { sha256: iconHash('b'), content: undefined as unknown as string },
        ],
      });

      await load(storage);

      expect(iconStore.has('.declarative-a')).toBe(false);
      expect(iconStore.has('.declarative-b')).toBe(false);
    });

    it('ignores an icon with an invalid hash', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, { '.declarative-a': 'not-a-hash' }),
        definitions,
      });

      await load(storage);

      expect(storage.getAssets).not.toHaveBeenCalled();
      expect(iconStore.has('.declarative-a')).toBe(false);
    });

    it('ignores an icon of a connector that is not in the manifest rows', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, { '.unlisted': iconHash('a') }),
        definitions,
        assets: [createAsset(iconHash('a'))],
      });

      await load(storage);

      expect(storage.getAssets).not.toHaveBeenCalled();
      expect(iconStore.has('.unlisted')).toBe(false);
    });

    it('still registers the types when the icon read fails', async () => {
      const storage = createStorage({
        manifest: createManifest(refs, { '.declarative-a': iconHash('a') }),
        definitions,
      });
      storage.getAssets.mockRejectedValue(new Error('boom'));

      await expect(load(storage)).resolves.toBe(2);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
      expect(iconStore.has('.declarative-a')).toBe(false);
    });

    it('replaces the icons of the previous load', async () => {
      await load(
        createStorage({
          manifest: createManifest(refs, { '.declarative-a': iconHash('a') }),
          definitions,
          assets: [createAsset(iconHash('a'))],
        })
      );
      expect(iconStore.has('.declarative-a')).toBe(true);

      await load(
        createStorage({
          manifest: createManifest(refs, { '.declarative-b': iconHash('b') }),
          definitions,
          assets: [createAsset(iconHash('b'))],
        })
      );

      expect(iconStore.has('.declarative-a')).toBe(false);
      expect(iconStore.has('.declarative-b')).toBe(true);
    });

    it('does not change the icons when the load is aborted during the asset read', async () => {
      iconStore.replaceAll(new Map([['.declarative-a', Buffer.from('old')]]));
      const controller = new AbortController();
      const storage = createStorage({
        manifest: createManifest(refs, { '.declarative-b': iconHash('b') }),
        definitions,
      });
      storage.getAssets.mockImplementation(async () => {
        controller.abort();
        return [createAsset(iconHash('b'))];
      });

      await load(storage, controller.signal);

      expect(iconStore.get('.declarative-a')?.toString()).toBe('old');
      expect(iconStore.has('.declarative-b')).toBe(false);
    });

    it('still registers the types when the load is aborted during the asset read', async () => {
      const controller = new AbortController();
      const storage = createStorage({
        manifest: createManifest(refs, { '.declarative-a': iconHash('a') }),
        definitions,
      });
      storage.getAssets.mockImplementation(async () => {
        controller.abort();
        return [createAsset(iconHash('a'))];
      });

      await expect(load(storage, controller.signal)).resolves.toBe(2);

      expect(registry.has('.declarative-a')).toBe(true);
      expect(registry.has('.declarative-b')).toBe(true);
      expect(iconStore.has('.declarative-a')).toBe(false);
    });

    it('does not read assets when the load is aborted before the icon read', async () => {
      const controller = new AbortController();
      const storage = createStorage({
        manifest: createManifest(refs, { '.declarative-a': iconHash('a') }),
        definitions,
        assets: [createAsset(iconHash('a'))],
      });
      storage.getDefinitions.mockImplementation(async () => {
        controller.abort();
        return definitions;
      });

      await load(storage, controller.signal);

      expect(storage.getAssets).not.toHaveBeenCalled();
    });
  });
});
