/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  STREAMS_DEFAULT_UNIT_ID,
  UNIT_CHANGED_CODE,
  UNIT_REJECTED_BEFORE_WRITE_CODE,
} from '@kbn/streams-plugin/common';
import type { StreamsUnit } from '@kbn/streams-schema';
import {
  createDefaultUnit,
  createUnitRepository,
  getUnitConflict,
  isKibanaErrorResponse,
  type UnitRepository,
} from './unit_repository';

const R1 = '1'.repeat(64);
const R2 = '2'.repeat(64);
const R3 = '3'.repeat(64);
const MALFORMED_REVISION = 'A'.repeat(64);

const PUT = 'PUT /internal/streams/unit/{id}';
const VALIDATE = 'POST /internal/streams/unit/{id}/_validate';
const CHANGED_MESSAGE = 'The saved Map has changed. Reload the page and try again.';
const UNKNOWN_REVISION_MESSAGE =
  'Kibana could not confirm which version of the Map is saved. Reload the page and try again.';
const VALID_VERDICT: StreamsUnit.ValidateResponse = { valid: true, diagnostics: [] };

const httpError = (statusCode: number, data?: object, message = 'Unavailable') =>
  Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: {},
    body: { statusCode, error: 'Error', message, attributes: { data } },
  });

const unitChangedError = (currentRevision: unknown) =>
  httpError(409, { code: UNIT_CHANGED_CODE, current_revision: currentRevision }, CHANGED_MESSAGE);

const abortError = (): Error => Object.assign(new Error('Aborted'), { name: 'AbortError' });

const createNotFoundError = (): Error =>
  Object.assign(new Error('Streams unit [default] not found.'), {
    request: {},
    body: { statusCode: 404, message: 'Streams unit [default] not found.', error: 'Not Found' },
  });

const createRepository = (
  fetch: jest.Mock,
  overrides: Partial<Parameters<typeof createUnitRepository>[0]> = {}
) =>
  createUnitRepository({
    streamsRepositoryClient: { fetch } as never,
    unitId: STREAMS_DEFAULT_UNIT_ID,
    ...overrides,
  });

const storedUnit: StreamsUnit.GetResponse = {
  unit: {
    sources: [
      {
        id: 'otlp-input',
        name: 'Production OTLP',
        type: 'otlp',
        supported_telemetry: ['logs', 'traces'],
      },
      {
        id: 'file-drop',
        type: 'file',
        supported_telemetry: ['logs'],
      },
    ],
    processors: [{ id: 'add-env', type: 'add_fields', supported_telemetry: ['logs'] }],
    destinations: [{ id: 'es-prod', type: 'debug', supported_telemetry: ['logs'] }],
    pipelines: [
      {
        id: 'main',
        supported_telemetry: ['logs', 'traces'],
        config: [
          { name: 'sources', value: ['otlp-input'] },
          { name: 'processors', value: ['add-env'] },
          { name: 'destinations', value: ['es-prod'] },
        ],
      },
    ],
  },
  ui_metadata: { nodes: { 'add-env': { x: 1, y: 2 } } },
};

const storedResponse = (revision: unknown) => ({ ...storedUnit, revision });
const savedResponse = (revision: unknown, response: object = {}) => ({
  acknowledged: true,
  revision,
  ...response,
});

const queue = (fetch: jest.Mock, ...results: unknown[]): jest.Mock => {
  for (const result of results) {
    fetch.mockImplementationOnce(async () => {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    });
  }
  return fetch;
};

/** The expected_revision of each PUT and _validate request, so failures never print a body. */
const sentRevisions = (fetch: jest.Mock): unknown[] =>
  fetch.mock.calls
    .filter(([endpoint]: [string]) => endpoint === PUT || endpoint === VALIDATE)
    .map(([, { params }]) =>
      'expected_revision' in params.body ? params.body.expected_revision : 'omitted'
    );

const countPuts = (fetch: jest.Mock): number =>
  fetch.mock.calls.filter(([endpoint]: [string]) => endpoint === PUT).length;

const loadRepository = async (
  fetch: jest.Mock,
  overrides: Partial<Parameters<typeof createUnitRepository>[0]> = {}
): Promise<UnitRepository> => {
  fetch.mockResolvedValueOnce(storedResponse(R1));
  const repository = createRepository(fetch, overrides);
  await repository.load();
  return repository;
};

const createDeferred = () => {
  let settle: (value: unknown) => void = () => {};
  const promise = new Promise((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value: unknown) => settle(value) };
};

describe('unit repository', () => {
  it('loads a default unit when none is stored', async () => {
    const fetch = jest.fn().mockRejectedValue(createNotFoundError());
    const repository = createRepository(fetch);

    await expect(repository.load()).resolves.toEqual(createDefaultUnit());
    expect(fetch).toHaveBeenCalledWith('GET /internal/streams/unit/{id}', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID } },
      signal: null,
    });
  });

  it('surfaces a 404 for a unit other than default', async () => {
    const notFound = createNotFoundError();
    const fetch = jest.fn().mockRejectedValue(notFound);
    const repository = createRepository(fetch, { unitId: 'edge' });

    await expect(repository.load()).rejects.toBe(notFound);
    expect(fetch).toHaveBeenCalledWith('GET /internal/streams/unit/{id}', {
      params: { path: { id: 'edge' } },
      signal: null,
    });
  });

  it('loads the stored unit without its revision', async () => {
    const fetch = jest.fn().mockResolvedValue(storedResponse(R1));
    const repository = createRepository(fetch);

    const loaded = await repository.load();

    expect(loaded).toEqual(storedUnit);
    expect(loaded).not.toHaveProperty('revision');
  });

  it('puts the unit as the request body', async () => {
    const fetch = jest.fn().mockResolvedValue(savedResponse(R2));
    const repository = await loadRepository(fetch);

    await expect(repository.persist(storedUnit)).resolves.toEqual(storedUnit);

    expect(countPuts(fetch)).toBe(1);
    expect(fetch).toHaveBeenLastCalledWith(PUT, {
      params: {
        path: { id: STREAMS_DEFAULT_UNIT_ID },
        body: { ...storedUnit, expected_revision: R1 },
      },
      signal: null,
    });
  });

  it('publishes a component save without the routing rule a user left unhooked', async () => {
    const fetch = jest.fn().mockResolvedValue(savedResponse(R2));
    const repository = await loadRepository(fetch);
    const routedUnit: StreamsUnit.GetResponse = {
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['otlp-input'] },
              {
                name: 'routes',
                value: [{ when: 'true', destinations: [] }, { destinations: ['es-prod'] }],
              },
            ],
          },
        ],
      },
    };

    const published: StreamsUnit.GetResponse = {
      ...routedUnit,
      unit: {
        ...routedUnit.unit,
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['otlp-input'] },
              { name: 'routes', value: [{ destinations: ['es-prod'] }] },
            ],
          },
        ],
      },
    };

    await expect(repository.persist(routedUnit)).resolves.toEqual(published);
    expect(fetch).toHaveBeenCalledWith(PUT, {
      params: {
        path: { id: STREAMS_DEFAULT_UNIT_ID },
        body: { ...published, expected_revision: R1 },
      },
      signal: null,
    });
  });

  it('narrows a routing pipeline to the signals its routes deliver', async () => {
    const fetch = jest.fn().mockResolvedValue(savedResponse(R2));
    const repository = await loadRepository(fetch);
    const routedUnit: StreamsUnit.GetResponse = {
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs', 'traces'],
            config: [
              { name: 'sources', value: ['otlp-input'] },
              { name: 'routes', value: [{ telemetry: ['logs'], destinations: ['es-prod'] }] },
            ],
          },
        ],
      },
    };

    const saved = await repository.persist(routedUnit);

    expect(saved.unit.pipelines).toEqual([
      {
        id: 'main',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['otlp-input'] },
          { name: 'routes', value: [{ telemetry: ['logs'], destinations: ['es-prod'] }] },
        ],
      },
    ]);
    expect(fetch).toHaveBeenCalledWith(PUT, {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID }, body: { ...saved, expected_revision: R1 } },
      signal: null,
    });
  });

  it('warns when API keys for removed components may still be active', async () => {
    const addWarning = jest.fn();
    const fetch = jest.fn();
    const repository = await loadRepository(fetch, { toasts: { addWarning } as never });
    queue(fetch, savedResponse(R2), savedResponse(R3, { api_keys_may_remain: true }));

    await repository.persist(storedUnit);
    expect(addWarning).not.toHaveBeenCalled();

    await repository.persist(storedUnit);
    expect(addWarning).toHaveBeenCalledTimes(1);
  });

  it('warns once per unverified remote destination', async () => {
    const addWarning = jest.fn();
    const fetch = jest.fn().mockResolvedValue({
      acknowledged: true,
      revision: R2,
      remote_destinations_unverified: [
        {
          destination_id: 'r1',
          host: 'abc.elastic.cloud',
          reason: 'unexpected_status',
          status: 503,
        },
        { destination_id: 'r2', host: 'def.elastic.cloud', reason: 'timeout' },
      ],
    });
    const repository = await loadRepository(fetch, { toasts: { addWarning } as never });

    await repository.persist(storedUnit);

    expect(addWarning.mock.calls).toEqual([
      [
        {
          title: 'Could not verify the remote cluster',
          text: 'The destination was saved, but abc.elastic.cloud answered with HTTP 503. Check that the cluster is reachable and the API key can write.',
        },
      ],
      [
        {
          title: 'Could not verify the remote cluster',
          text: 'The destination was saved, but def.elastic.cloud did not answer in time. Check that the cluster is reachable and the API key can write.',
        },
      ],
    ]);
  });

  it('validates the unit as it would be published', async () => {
    const fetch = jest.fn().mockResolvedValue({ valid: true, diagnostics: [] });
    const repository = createRepository(fetch);
    const routedUnit: StreamsUnit.GetResponse = {
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['otlp-input'] },
              {
                name: 'routes',
                value: [{ when: 'true', destinations: [] }, { destinations: ['es-prod'] }],
              },
            ],
          },
        ],
      },
    };

    await repository.validate(routedUnit, {}, new AbortController().signal);

    const [[, { params }]] = fetch.mock.calls;
    expect(params.body.unit.pipelines[0].config[1]).toEqual({
      name: 'routes',
      value: [{ destinations: ['es-prod'] }],
    });
    expect(params.body.secrets).toEqual({});
  });

  it('sends secrets in the PUT envelope when given', async () => {
    const fetch = jest.fn().mockResolvedValue(savedResponse(R2));
    const repository = await loadRepository(fetch);
    const secrets = { 'es-prod-api-key': 'plaintext' };

    await expect(repository.persist(storedUnit, secrets)).resolves.toEqual(storedUnit);
    expect(fetch).toHaveBeenCalledWith(PUT, {
      params: {
        path: { id: STREAMS_DEFAULT_UNIT_ID },
        body: { ...storedUnit, secrets, expected_revision: R1 },
      },
      signal: null,
    });
  });

  it('wires a source, destination, and pipeline in the temporary default unit', () => {
    expect(createDefaultUnit()).toEqual({
      unit: {
        sources: [
          {
            id: 'nop-input',
            name: 'Nop',
            type: 'nop',
            supported_telemetry: ['logs', 'metrics', 'traces'],
          },
        ],
        destinations: [
          {
            id: 'debug-out',
            name: 'Debug',
            type: 'debug',
            supported_telemetry: ['logs', 'metrics', 'traces'],
          },
        ],
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs', 'metrics', 'traces'],
            config: [
              { name: 'sources', value: ['nop-input'] },
              { name: 'destinations', value: ['debug-out'] },
            ],
          },
        ],
      },
      ui_metadata: {},
    });
  });
});

describe('unit repository baseline', () => {
  it.each([
    ['the layout is stored', {}, []],
    [
      'the layout is not stored',
      { ui_metadata_not_persisted: true },
      ['Map layout could not be saved'],
    ],
  ])(
    'checks against the loaded revision, then the one a save returns, when %s',
    async (_, response, warningTitles) => {
      const fetch = queue(
        jest.fn(),
        storedResponse(R1),
        VALID_VERDICT,
        savedResponse(R2, response),
        savedResponse(R3)
      );
      const addWarning = jest.fn();
      const repository = createRepository(fetch, { toasts: { addWarning } as never });

      const loaded = await repository.load();
      await repository.validate(loaded, {}, new AbortController().signal);
      const firstSave = await repository.persist(loaded);
      const secondSave = await repository.persist(loaded);

      for (const unit of [loaded, firstSave, secondSave]) {
        expect(unit).not.toHaveProperty('revision');
      }
      expect(sentRevisions(fetch)).toEqual([R1, R1, R2]);
      expect(addWarning.mock.calls.map(([{ title }]) => title)).toEqual(warningTitles);
    }
  );

  it('expects no stored unit on review and save when the default unit is missing', async () => {
    const fetch = queue(jest.fn(), createNotFoundError(), VALID_VERDICT, savedResponse(R1));
    const repository = createRepository(fetch);

    const loaded = await repository.load();
    await repository.validate(loaded, {}, new AbortController().signal);
    await repository.persist(loaded);

    expect(loaded).toEqual(createDefaultUnit());
    expect(sentRevisions(fetch)).toEqual([null, null]);
  });

  it('saves nothing after another unit was not found', async () => {
    const notFound = createNotFoundError();
    const fetch = jest.fn().mockRejectedValue(notFound);
    const repository = createRepository(fetch, { unitId: 'edge' });

    await expect(repository.load()).rejects.toBe(notFound);
    await expect(repository.persist(createDefaultUnit())).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    expect(countPuts(fetch)).toBe(0);
  });

  it('keeps the loaded revision after a poll, a stale review verdict and a refused save', async () => {
    const staleVerdict = { ...VALID_VERDICT, unit_changed: true, current_revision: R2 };
    const fetch = queue(
      jest.fn(),
      storedResponse(R1),
      storedResponse(R2),
      staleVerdict,
      unitChangedError(R2),
      savedResponse(R3)
    );
    const repository = createRepository(fetch);
    const { signal } = new AbortController();

    const loaded = await repository.load();
    await expect(repository.getStoredUnitChange(signal)).resolves.toEqual({
      currentRevision: R2,
    });
    await expect(repository.validate(loaded, {}, signal)).resolves.toEqual(staleVerdict);
    await expect(repository.persist(loaded)).rejects.toThrow(CHANGED_MESSAGE);
    await repository.persist(loaded);

    expect(fetch).toHaveBeenNthCalledWith(2, 'GET /internal/streams/unit/{id}', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID } },
      signal,
    });
    expect(sentRevisions(fetch)).toEqual([R1, R1, R1]);
  });

  it.each([
    [
      'a revision is held and the default unit is missing',
      storedResponse(R1),
      createNotFoundError(),
      null,
    ],
    [
      'the default unit was missing and is now stored',
      createNotFoundError(),
      storedResponse(R2),
      R2,
    ],
    ['another revision is stored', storedResponse(R1), storedResponse(R2), R2],
  ])('reports a change when %s', async (_, loadResult, pollResult, currentRevision) => {
    const repository = createRepository(queue(jest.fn(), loadResult, pollResult));

    await repository.load();

    await expect(repository.getStoredUnitChange(new AbortController().signal)).resolves.toEqual({
      currentRevision,
    });
  });

  it.each([
    ['the loaded revision is still stored', storedResponse(R1), storedResponse(R1)],
    ['the default unit is still missing', createNotFoundError(), createNotFoundError()],
  ])('reports no change when %s', async (_, loadResult, pollResult) => {
    const repository = createRepository(queue(jest.fn(), loadResult, pollResult));

    await repository.load();

    await expect(
      repository.getStoredUnitChange(new AbortController().signal)
    ).resolves.toBeUndefined();
  });

  it.each([
    ['another unit is not found', { unitId: 'edge' }, createNotFoundError()],
    ['Kibana fails', {}, httpError(500)],
    ['the stored revision is malformed', {}, storedResponse(MALFORMED_REVISION)],
    ['the request is aborted', {}, abortError()],
  ])('rejects a poll when %s and keeps the loaded revision', async (_, overrides, pollResult) => {
    const fetch = queue(jest.fn(), storedResponse(R1), pollResult, savedResponse(R2));
    const repository = createRepository(fetch, overrides);

    const loaded = await repository.load();
    await expect(repository.getStoredUnitChange(new AbortController().signal)).rejects.toThrow();
    await repository.persist(loaded);

    expect(sentRevisions(fetch)).toEqual([R1]);
  });

  it('rejects a poll without a held revision and sends nothing', async () => {
    const fetch = jest.fn();

    await expect(
      createRepository(fetch).getStoredUnitChange(new AbortController().signal)
    ).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends a confirmed revision once and keeps the loaded one after a refusal', async () => {
    const fetch = queue(jest.fn(), storedResponse(R1), unitChangedError(R3), savedResponse(R2));
    const repository = createRepository(fetch);

    const loaded = await repository.load();
    await expect(repository.persist(loaded, undefined, { confirmedRevision: R2 })).rejects.toThrow(
      CHANGED_MESSAGE
    );
    await repository.persist(loaded);

    expect(sentRevisions(fetch)).toEqual([R2, R1]);
  });

  it.each([R2, null])(
    'adopts only the revision a save confirmed against %s returns',
    async (confirmedRevision) => {
      const fetch = queue(jest.fn(), storedResponse(R1), savedResponse(R3), savedResponse(R3));
      const repository = createRepository(fetch);

      const loaded = await repository.load();
      await repository.persist(loaded, undefined, { confirmedRevision });
      await repository.persist(loaded);

      expect(sentRevisions(fetch)).toEqual([confirmedRevision, R3]);
    }
  );

  it('keeps the loaded revision after a lost save response, a failed reload or an aborted poll', async () => {
    const fetch = queue(
      jest.fn(),
      storedResponse(R1),
      new TypeError('Failed to fetch'),
      httpError(500),
      abortError(),
      savedResponse(R2)
    );
    const repository = createRepository(fetch);
    const controller = new AbortController();
    controller.abort();

    const loaded = await repository.load();
    await expect(repository.persist(loaded)).rejects.toThrow('Failed to fetch');
    await expect(repository.load()).rejects.toThrow('Unavailable');
    await expect(repository.getStoredUnitChange(controller.signal)).rejects.toThrow('Aborted');
    await repository.persist(loaded);

    expect(sentRevisions(fetch)).toEqual([R1, R1]);
  });

  it('ignores a load that settles after a newer load', async () => {
    const lateLoad = createDeferred();
    const fetch = jest.fn().mockReturnValueOnce(lateLoad.promise);
    queue(fetch, storedResponse(R2), savedResponse(R3));
    const repository = createRepository(fetch);

    const olderLoad = repository.load();
    const loaded = await repository.load();
    lateLoad.resolve(storedResponse(R1));
    await olderLoad;
    await repository.persist(loaded);

    expect(sentRevisions(fetch)).toEqual([R2]);
  });

  it('ignores a load that settles after a newer save', async () => {
    const lateLoad = createDeferred();
    const fetch = queue(jest.fn(), storedResponse(R1));
    fetch.mockReturnValueOnce(lateLoad.promise);
    queue(fetch, savedResponse(R3), savedResponse(R3));
    const repository = createRepository(fetch);

    const loaded = await repository.load();
    const olderLoad = repository.load();
    await repository.persist(loaded);
    lateLoad.resolve(storedResponse(R2));
    await olderLoad;
    await repository.persist(loaded);

    expect(sentRevisions(fetch)).toEqual([R1, R3]);
  });

  it('refuses to save before a revision is loaded, even a confirmed save', async () => {
    const fetch = jest.fn();
    const repository = createRepository(fetch);

    await expect(repository.persist(storedUnit)).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    await expect(
      repository.persist(storedUnit, undefined, { confirmedRevision: R1 })
    ).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a confirmed save that names no revision', async () => {
    const fetch = queue(jest.fn(), storedResponse(R1), savedResponse(R2));
    const repository = createRepository(fetch);

    const loaded = await repository.load();
    await expect(
      repository.persist(loaded, undefined, { confirmedRevision: undefined } as never)
    ).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    expect(countPuts(fetch)).toBe(0);
  });

  it.each([
    ['without a revision', storedUnit],
    ['with a malformed revision', storedResponse(MALFORMED_REVISION)],
    ['with a short revision', storedResponse(R1.slice(1))],
    ['with a numeric revision', storedResponse(1)],
  ])('fails a load answered %s and saves nothing', async (_, response) => {
    const fetch = queue(jest.fn(), response);
    const repository = createRepository(fetch);

    await expect(repository.load()).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    await expect(repository.persist(storedUnit)).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
    expect(countPuts(fetch)).toBe(0);
  });

  it.each([
    ['without a revision', { acknowledged: true }],
    ['with a malformed revision', savedResponse(MALFORMED_REVISION)],
  ])(
    'acknowledges a save answered %s, then requires a reload before the next save',
    async (_, response) => {
      const fetch = queue(
        jest.fn(),
        storedResponse(R1),
        response,
        VALID_VERDICT,
        storedResponse(R3),
        savedResponse(R2)
      );
      const repository = createRepository(fetch);

      const loaded = await repository.load();
      await expect(repository.persist(loaded)).resolves.toEqual(loaded);
      await expect(repository.persist(loaded)).rejects.toThrow(UNKNOWN_REVISION_MESSAGE);
      await repository.validate(loaded, {}, new AbortController().signal);
      await repository.load();
      await repository.persist(loaded);

      expect(sentRevisions(fetch)).toEqual([R1, 'omitted', R3]);
    }
  );

  it('validates without a loaded revision, as the remote destination check does', async () => {
    const fetch = queue(jest.fn(), VALID_VERDICT);

    await createRepository(fetch).validate(storedUnit, {}, new AbortController().signal);

    expect(sentRevisions(fetch)).toEqual(['omitted']);
  });

  it('keeps a separate baseline in each repository', async () => {
    const fetch = queue(
      jest.fn(),
      storedResponse(R1),
      storedResponse(R1),
      storedResponse(R1),
      storedResponse(R2),
      savedResponse(R3),
      savedResponse(R3),
      savedResponse(R3)
    );
    const [map, sources, destinations] = [
      createRepository(fetch),
      createRepository(fetch),
      createRepository(fetch),
    ];

    for (const repository of [map, sources, destinations]) {
      await repository.load();
    }
    await map.load();
    await sources.persist(storedUnit);
    await destinations.persist(storedUnit);
    await map.persist(storedUnit);

    expect(sentRevisions(fetch)).toEqual([R1, R1, R2]);
  });
});

describe('getUnitConflict', () => {
  it.each([R2, null])('reads the stored revision %s from a refused save', (currentRevision) => {
    expect(getUnitConflict(unitChangedError(currentRevision))).toEqual({ currentRevision });
  });

  it.each([
    ['another 409', httpError(409, { code: 'version_conflict', current_revision: R2 })],
    ['a 409 without data', httpError(409)],
    ['a refusal without the stored revision', httpError(409, { code: UNIT_CHANGED_CODE })],
    ['a malformed stored revision', unitChangedError(MALFORMED_REVISION)],
    ['a numeric stored revision', unitChangedError(2)],
    ['the code on a 503', httpError(503, { code: UNIT_CHANGED_CODE, current_revision: R2 })],
    ['a lost response', new TypeError('Failed to fetch')],
  ])('offers no replacement for %s', (_, error) => {
    expect(getUnitConflict(error)).toBeUndefined();
  });
});

describe('isKibanaErrorResponse', () => {
  it('counts a 503 Kibana sent before any write as its answer', () => {
    expect(isKibanaErrorResponse(httpError(503, { code: UNIT_REJECTED_BEFORE_WRITE_CODE }))).toBe(
      true
    );
  });

  it('does not count a 503 without that code, which a proxy may send', () => {
    expect(isKibanaErrorResponse(httpError(503))).toBe(false);
  });

  it('does not count a 502 with a Kibana body and no code, since a publish may have landed', () => {
    expect(isKibanaErrorResponse(httpError(502, { reason: 'publish_failed' }))).toBe(false);
  });

  it('counts other Kibana errors as its answer', () => {
    expect(isKibanaErrorResponse(httpError(400))).toBe(true);
  });

  it('counts a refusal of a changed unit as its answer', () => {
    expect(isKibanaErrorResponse(unitChangedError(R2))).toBe(true);
  });
});
