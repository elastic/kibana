/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import type { StreamsUnit } from '@kbn/streams-schema';
import {
  createDefaultUnit,
  createUnitRepository,
  getRemoteClusterUncheckedText,
} from './unit_repository';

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

  it('puts the unit as the request body', async () => {
    const fetch = jest.fn().mockResolvedValue({ acknowledged: true });
    const repository = createRepository(fetch);

    await expect(repository.persist(storedUnit)).resolves.toEqual(storedUnit);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('PUT /internal/streams/unit/{id}', {
      params: {
        path: { id: STREAMS_DEFAULT_UNIT_ID },
        body: storedUnit,
      },
      signal: null,
    });
  });

  it('publishes a component save without the routing rule a user left unhooked', async () => {
    const fetch = jest.fn().mockResolvedValue({ acknowledged: true });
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
    expect(fetch).toHaveBeenCalledWith('PUT /internal/streams/unit/{id}', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID }, body: published },
      signal: null,
    });
  });

  it('narrows a routing pipeline to the signals its routes deliver', async () => {
    const fetch = jest.fn().mockResolvedValue({ acknowledged: true });
    const repository = createRepository(fetch);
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
    expect(fetch).toHaveBeenCalledWith('PUT /internal/streams/unit/{id}', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID }, body: saved },
      signal: null,
    });
  });

  it('warns when API keys for removed components may still be active', async () => {
    const addWarning = jest.fn();
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ acknowledged: true })
      .mockResolvedValueOnce({ acknowledged: true, api_keys_may_remain: true });
    const repository = createRepository(fetch, { toasts: { addWarning } as never });

    await repository.persist(storedUnit);
    expect(addWarning).not.toHaveBeenCalled();

    await repository.persist(storedUnit);
    expect(addWarning).toHaveBeenCalledTimes(1);
  });

  it('warns once per unverified remote destination', async () => {
    const addWarning = jest.fn();
    const fetch = jest.fn().mockResolvedValue({
      acknowledged: true,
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
    const repository = createRepository(fetch, { toasts: { addWarning } as never });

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

  it('validates the published unit with its secrets and returns the verdict, without toasts', async () => {
    const verdict: StreamsUnit.ValidateResponse = {
      valid: true,
      diagnostics: [{ severity: 'warning', code: 'W1', message: 'Check this' }],
    };
    const addWarning = jest.fn();
    const fetch = jest.fn().mockResolvedValue(verdict);
    const repository = createRepository(fetch, { toasts: { addWarning } as never });
    const secrets = { 'es-prod-api-key': 'plaintext' };
    const { signal } = new AbortController();

    await expect(repository.validate(storedUnit, secrets, signal)).resolves.toBe(verdict);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('POST /internal/streams/unit/{id}/_validate', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID }, body: { ...storedUnit, secrets } },
      signal,
    });
    expect(addWarning).not.toHaveBeenCalled();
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

  it('describes an unverified remote destination before Save without saying it was saved', () => {
    expect(
      getRemoteClusterUncheckedText({
        destination_id: 'r1',
        host: 'abc.elastic.cloud',
        reason: 'unreachable',
      })
    ).toBe(
      'abc.elastic.cloud could not be reached. Check that the cluster is reachable and the API key can write.'
    );
  });

  it('sends secrets in the PUT envelope when given', async () => {
    const fetch = jest.fn().mockResolvedValue({ acknowledged: true });
    const repository = createRepository(fetch);
    const secrets = { 'es-prod-api-key': 'plaintext' };

    await expect(repository.persist(storedUnit, secrets)).resolves.toEqual(storedUnit);
    expect(fetch).toHaveBeenCalledWith('PUT /internal/streams/unit/{id}', {
      params: { path: { id: STREAMS_DEFAULT_UNIT_ID }, body: { ...storedUnit, secrets } },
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
