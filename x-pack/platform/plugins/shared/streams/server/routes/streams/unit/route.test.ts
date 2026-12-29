/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { UnitConfigHooks } from '../../../lib/unit_config/types';
import { unitValidationError } from '../../../lib/unit_config/validation_verdict';
import { getStreamsUnitRoute, putStreamsUnitRoute, validateStreamsUnitRoute } from './route';

const getRoute = getStreamsUnitRoute['GET /internal/streams/unit/{id}'];
const putRoute = putStreamsUnitRoute['PUT /internal/streams/unit/{id}'];
const validateRoute = validateStreamsUnitRoute['POST /internal/streams/unit/{id}/_validate'];

const SECRET = 'S3CRET-VALUE';

const unit: StreamsUnit.Configuration = {
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [
    {
      id: 'es-out',
      type: 'debug',
      supported_telemetry: ['logs'],
      config: [{ name: 'api_key', value: { credential: 'es-out' } }],
    },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['app'] },
        { name: 'destinations', value: ['es-out'] },
      ],
    },
  ],
};

const warning: StreamsUnit.Diagnostic = {
  severity: 'warning',
  code: 'unused_field',
  message: 'field is unused',
};

const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
  'streams-configuration',
  'default'
);

const setup = ({
  validate = jest.fn().mockResolvedValue({}),
  canvasEnabled = true,
  scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient(),
}: {
  validate?: jest.Mock;
  canvasEnabled?: boolean;
  scopedClusterClient?: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;
} = {}) => {
  const unitSoClient = savedObjectsClientMock.create();
  unitSoClient.getCurrentNamespace.mockReturnValue('default');
  unitSoClient.get.mockRejectedValue(notFoundError);
  const encryptedSavedObjectsClient = {
    getDecryptedAsInternalUser: jest.fn().mockRejectedValue(notFoundError),
  };
  const invalidateApiKeysAsInternalUser = jest.fn();
  const unitConfigHooks: jest.Mocked<Required<UnitConfigHooks>> = {
    validate,
    publish: jest.fn(),
    prepareCredentials: jest.fn(async ({ secrets }) => ({
      credentials: Object.keys(secrets).map((name) => ({ name, ciphertext: `sealed:${name}` })),
      sealed: [],
    })),
    probeRemoteDestination: jest.fn(),
  };
  const logger = loggerMock.create();
  const aborted$ = new Subject<void>();

  const contextFor = (body: unknown) => ({
    params: { path: { id: 'default' }, body },
    request: { headers: { 'content-type': 'application/json' }, events: { aborted$ } },
    logger,
    telemetry: {
      startTrackingEndpointLatency: jest.fn().mockReturnValue(jest.fn()),
      reportStreamsStateError: jest.fn(),
    },
    getScopedClients: jest.fn().mockResolvedValue({
      unitSoClient,
      uiSettingsClient: { get: jest.fn().mockResolvedValue(canvasEnabled) },
      encryptedSavedObjectsClient,
      canEncrypt: true,
      invalidateApiKeysAsInternalUser,
      scopedClusterClient,
      isSecurityEnabled: true,
    }),
    unitConfigHooks,
  });
  const call = (body: unknown) => validateRoute.handler(contextFor(body) as never);

  const expectNothingWritten = () => {
    expect(unitSoClient.create).not.toHaveBeenCalled();
    expect(unitSoClient.update).not.toHaveBeenCalled();
    expect(unitSoClient.delete).not.toHaveBeenCalled();
    expect(unitConfigHooks.publish).not.toHaveBeenCalled();
    expect(invalidateApiKeysAsInternalUser).not.toHaveBeenCalled();
  };

  return {
    call,
    unitConfigHooks,
    logger,
    aborted$,
    expectNothingWritten,
  };
};

const jsonBody = (body: unknown) => Buffer.from(JSON.stringify(body));

const bodyOptionsOf = (options: unknown) =>
  options && typeof options === 'object' && 'body' in options ? options.body : undefined;

describe('POST /internal/streams/unit/{id}/_validate', () => {
  it('needs the privilege of the PUT and takes its body the same way', () => {
    const putOptions = 'options' in putRoute ? putRoute.options : undefined;
    const validateOptions = 'options' in validateRoute ? validateRoute.options : undefined;

    expect(validateRoute.security).toEqual({
      authz: { requiredPrivileges: ['manage_streams_v2'] },
    });
    expect(validateRoute.security).toEqual(putRoute.security);
    expect(validateOptions).toMatchObject({ access: 'internal' });
    expect(bodyOptionsOf(validateOptions)).toBe(bodyOptionsOf(putOptions));
    expect(bodyOptionsOf(validateOptions)).toMatchObject({ parse: false, maxBytes: 1_048_576 });
  });

  it('validates the unit with its sealed secrets and answers the verdict without writing', async () => {
    const { call, unitConfigHooks, expectNothingWritten } = setup({
      validate: jest.fn().mockResolvedValue({ compiled_config: 'receivers: {}' }),
    });

    await expect(call(jsonBody({ unit, secrets: { 'es-out': SECRET } }))).resolves.toEqual({
      valid: true,
      diagnostics: [],
    });
    expect(unitConfigHooks.validate).toHaveBeenCalledWith({
      unit,
      credentials: [{ name: 'es-out', ciphertext: 'sealed:es-out' }],
      signal: expect.any(AbortSignal),
    });
    expectNothingWritten();
  });

  it('answers 400 like the PUT for a body that is not JSON or YAML', async () => {
    const { call, unitConfigHooks } = setup();

    await expect(call(Buffer.from('{ not: [valid'))).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('Invalid Streams unit'),
    });
    expect(unitConfigHooks.validate).not.toHaveBeenCalled();
  });

  it('answers 404 without validating when the canvas is disabled', async () => {
    const { call, unitConfigHooks } = setup({ canvasEnabled: false });

    await expect(call(jsonBody({ unit, secrets: { 'es-out': SECRET } }))).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(unitConfigHooks.validate).not.toHaveBeenCalled();
  });

  it('answers 403 like the PUT when the user may not create a key the save would create', async () => {
    const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    scopedClusterClient.asCurrentUser.security.hasPrivileges.mockResolvedValue({
      username: 'viewer',
      has_all_requested: false,
      cluster: { manage_own_api_key: false },
      index: {},
      application: {},
    });
    const { call, unitConfigHooks, expectNothingWritten } = setup({ scopedClusterClient });
    const localUnit: StreamsUnit.Configuration = {
      ...unit,
      destinations: [
        {
          id: 'es-local',
          type: 'elasticsearch',
          supported_telemetry: ['logs'],
          config: [{ name: 'api_key', value: { credential: 'es-local-api-key' } }],
        },
      ],
      pipelines: [
        {
          id: 'main',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['app'] },
            { name: 'destinations', value: ['es-local'] },
          ],
        },
      ],
    };

    await expect(call(jsonBody({ unit: localUnit }))).rejects.toMatchObject({ statusCode: 403 });
    expect(scopedClusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalled();
    expect(unitConfigHooks.validate).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it('aborts the validation when the browser request is aborted', async () => {
    const { call, unitConfigHooks, aborted$ } = setup();

    await call(jsonBody({ unit, secrets: { 'es-out': SECRET } }));
    const [[{ signal }]] = unitConfigHooks.validate.mock.calls;

    expect(signal?.aborted).toBe(false);
    aborted$.next();
    expect(signal?.aborted).toBe(true);
  });

  it('never logs the body or a secret', async () => {
    const { call, logger } = setup({
      validate: jest.fn().mockRejectedValue(unitValidationError([warning])),
    });

    await call(jsonBody({ unit, secrets: { 'es-out': SECRET } }));

    expect(JSON.stringify(loggerMock.collect(logger))).not.toContain(SECRET);
  });
});

describe('PUT and GET /internal/streams/unit/{id}', () => {
  /** Both routes on one in-memory store, so a PUT is read back by the GET. */
  const setupStore = () => {
    let configuration: { attributes: unknown; version: string } | undefined;
    let version = 0;
    const unitSoClient = savedObjectsClientMock.create();
    unitSoClient.getCurrentNamespace.mockReturnValue('default');
    unitSoClient.get.mockImplementation(async (type: string, id: string) => {
      if (type !== 'streams-configuration' || !configuration) {
        throw notFoundError;
      }
      return { id, type, references: [], ...configuration };
    });
    unitSoClient.create.mockImplementation(async (type: string, attributes) => {
      if (type === 'streams-configuration') {
        configuration = { attributes, version: `v${++version}` };
      }
      return { id: 'default', type, references: [], attributes };
    });
    const encryptedSavedObjectsClient = {
      getDecryptedAsInternalUser: jest.fn(async (type: string, id: string) =>
        unitSoClient.get(type, id)
      ),
    };
    const unitConfigHooks = {
      validate: jest.fn().mockResolvedValue({}),
      publish: jest.fn(),
      prepareCredentials: jest.fn(async ({ secrets }: { secrets: StreamsUnit.Secrets }) => ({
        credentials: Object.keys(secrets).map((name) => ({ name, ciphertext: `sealed:${name}` })),
        sealed: [],
      })),
      probeRemoteDestination: jest.fn(),
    };
    const context = {
      params: { path: { id: 'default' } },
      request: { headers: { 'content-type': 'application/json' } },
      logger: loggerMock.create(),
      telemetry: {
        startTrackingEndpointLatency: jest.fn().mockReturnValue(jest.fn()),
        reportStreamsStateError: jest.fn(),
      },
      getScopedClients: jest.fn().mockResolvedValue({
        unitSoClient,
        uiSettingsClient: { get: jest.fn().mockResolvedValue(true) },
        encryptedSavedObjectsClient,
        canEncrypt: true,
        invalidateApiKeysAsInternalUser: jest.fn(),
      }),
      unitConfigHooks,
    };
    return {
      put: (body: unknown) =>
        putRoute.handler({
          ...context,
          params: { ...context.params, body: jsonBody(body) },
        } as never),
      get: () => getRoute.handler(context as never),
    };
  };

  it('acknowledges the PUT and leaves the stored metadata out of the GET', async () => {
    const { put, get } = setupStore();

    const created = await put({ unit, ui_metadata: {}, secrets: { 'es-out': SECRET } });
    const loaded = await get();

    expect(created).toMatchObject({ acknowledged: true });
    expect(loaded).not.toHaveProperty('metadata');
  });
});
