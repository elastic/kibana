/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttributeValuesResponse,
  DetailsResponse,
  ListResponse,
} from '@kbn/entity-inventory-plugin/common';
import {
  PROBES_FIXTURE,
  QUERIES_FIXTURE,
  TIMINGS_FIXTURE,
} from '../application/performance_overlay/__fixtures__/list_diagnostics';
import { createPerformanceRecorder } from '../application/performance_overlay/performance_recorder';
import { TYPES_RESPONSE_FIXTURE } from '../__fixtures__/inventory_data';
import type { EntityInventoryApiClient } from './client';
import { withPerformanceRecording } from './with_performance_recording';

const LIST_RESPONSE: ListResponse = {
  columns: [{ name: 'entity.id', kind: 'id' }],
  rows: [{ 'entity.id': 'host:a' }, { 'entity.id': 'host:b' }],
  provenance: {},
  truncated: true,
  queries: QUERIES_FIXTURE,
  probes: PROBES_FIXTURE,
  timings: TIMINGS_FIXTURE,
  unavailableColumns: [{ column: 'os', indexPattern: 'logs-*', field: 'host.os.name' }],
  unsupportedMetrics: [],
};

const VALUES_RESPONSE: AttributeValuesResponse = {
  values: ['aws', 'gcp'],
  invalidSelections: [],
  truncated: false,
  errors: [],
  timings: TIMINGS_FIXTURE,
};

const VALUES_BODY = {
  attribute: 'cloud.provider',
  types: ['host'],
  filters: {},
  selected: [],
  from: '2026-11-19T10:00:00.000Z',
  to: '2026-11-19T10:15:00.000Z',
  limit: 100,
};

const DETAILS_RESPONSE: DetailsResponse = {
  timeseries: { 'host:a': { cpu: [{ x: '2026-11-19T10:00:00.000Z', y: 0.5 }] } },
  truncated: false,
  queries: QUERIES_FIXTURE,
  probes: PROBES_FIXTURE,
  timings: TIMINGS_FIXTURE,
  unsupportedMetrics: [],
};

const REQUEST = { from: '2026-11-19T10:00:00.000Z', to: '2026-11-19T10:15:00.000Z' };

const DETAILS_REQUEST = { ...REQUEST, entities: [{ 'host.name': 'a' }] };

const setup = (recording: { enabled: boolean }) => {
  const client: jest.Mocked<EntityInventoryApiClient> = {
    getTypes: jest.fn().mockResolvedValue(TYPES_RESPONSE_FIXTURE),
    getEntities: jest.fn().mockResolvedValue(LIST_RESPONSE),
    getFilterValues: jest.fn().mockResolvedValue(VALUES_RESPONSE),
    getEntityDetails: jest.fn().mockResolvedValue(DETAILS_RESPONSE),
  };
  const recorder = createPerformanceRecorder();
  const instrumented = withPerformanceRecording(client, recorder, () => recording.enabled);
  return { client, recorder, instrumented };
};

describe('withPerformanceRecording', () => {
  it('returns the client promise itself and records nothing while not recording', () => {
    const { client, recorder, instrumented } = setup({ enabled: false });

    const types = instrumented.getTypes({});
    const list = instrumented.getEntities('host', REQUEST, {});
    const values = instrumented.getFilterValues(VALUES_BODY, {});
    const details = instrumented.getEntityDetails('host', DETAILS_REQUEST, {});

    expect(types).toBe(client.getTypes.mock.results[0].value);
    expect(list).toBe(client.getEntities.mock.results[0].value);
    expect(values).toBe(client.getFilterValues.mock.results[0].value);
    expect(details).toBe(client.getEntityDetails.mock.results[0].value);
    expect(recorder.getCalls()).toEqual([]);
  });

  it('records a _list call with its server diagnostics and without its rows', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const options = { signal: new AbortController().signal };

    await expect(instrumented.getEntities('host', REQUEST, options)).resolves.toBe(LIST_RESPONSE);

    expect(client.getEntities).toHaveBeenCalledWith('host', REQUEST, options);
    const [recorded] = recorder.getCalls();
    expect(recorded).toEqual(
      expect.objectContaining({
        route: 'host/_list',
        status: 'ok',
        serverMs: TIMINGS_FIXTURE.totalMs,
        errorMessage: null,
        list: {
          queries: QUERIES_FIXTURE,
          probes: PROBES_FIXTURE,
          timings: TIMINGS_FIXTURE,
          truncated: true,
          unavailableColumns: LIST_RESPONSE.unavailableColumns,
          alertCountsQuery: null,
          alertCountsV2Query: null,
          rowCount: 2,
        },
      })
    );
    expect(recorded.browserMs).toBeGreaterThanOrEqual(0);
  });

  it('records the alert count query of each alert system of a _list call', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const [classicQuery, v2Query] = QUERIES_FIXTURE;
    const counts = { byEntityId: {}, inMaintenanceByEntityId: {}, errors: [] };
    client.getEntities.mockResolvedValueOnce({
      ...LIST_RESPONSE,
      alertCounts: { ...counts, query: null },
      alertCountsBySystem: {
        classic: { ...counts, query: classicQuery },
        v2: { ...counts, query: v2Query },
      },
    });

    await instrumented.getEntities('host', REQUEST, {});

    const [{ list }] = recorder.getCalls();
    expect(list?.alertCountsQuery).toBe(classicQuery);
    expect(list?.alertCountsV2Query).toBe(v2Query);
  });

  it('records a details call that loaded a series with its failed probe and query, without its series', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const options = { signal: new AbortController().signal };

    await expect(instrumented.getEntityDetails('host', DETAILS_REQUEST, options)).resolves.toBe(
      DETAILS_RESPONSE
    );

    expect(client.getEntityDetails).toHaveBeenCalledWith('host', DETAILS_REQUEST, options);
    const [recorded] = recorder.getCalls();
    expect(recorded).toEqual(
      expect.objectContaining({
        route: 'host/_details',
        status: 'ok',
        serverMs: TIMINGS_FIXTURE.totalMs,
        errorMessage: null,
        list: {
          queries: QUERIES_FIXTURE,
          probes: PROBES_FIXTURE,
          timings: TIMINGS_FIXTURE,
          truncated: false,
        },
      })
    );
    const failed = [...(recorded.list?.probes ?? []), ...(recorded.list?.queries ?? [])].filter(
      ({ error }) => error !== null
    );
    expect(failed.map(({ error }) => error?.status)).toEqual([403, 400]);
  });

  it('records a failed details call as an error and rethrows it', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const error = new Error('Bad request');
    client.getEntityDetails.mockRejectedValue(error);

    await expect(instrumented.getEntityDetails('host', DETAILS_REQUEST, {})).rejects.toBe(error);

    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({
        route: 'host/_details',
        status: 'error',
        serverMs: null,
        errorMessage: 'Bad request',
        list: null,
      }),
    ]);
  });

  it('records a types call with browser time only', async () => {
    const { recorder, instrumented } = setup({ enabled: true });

    await instrumented.getTypes({});

    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({ route: 'types', status: 'ok', serverMs: null, list: null }),
    ]);
  });

  it('records a filter values call under its attribute, with the server total', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const options = { signal: new AbortController().signal };

    await expect(instrumented.getFilterValues(VALUES_BODY, options)).resolves.toBe(VALUES_RESPONSE);

    expect(client.getFilterValues).toHaveBeenCalledWith(VALUES_BODY, options);
    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({
        route: 'cloud.provider/_values',
        status: 'ok',
        serverMs: TIMINGS_FIXTURE.totalMs,
        errorMessage: null,
        errorCount: 0,
        list: null,
      }),
    ]);
  });

  it('counts the failed and partial sources of a values call, not the routine ones', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    client.getFilterValues.mockResolvedValue({
      ...VALUES_RESPONSE,
      errors: [
        { indexPattern: 'a-*', kind: 'failed', status: 503, reason: 'timed out' },
        { indexPattern: 'b-*', kind: 'partial', status: null, reason: 'some shards failed' },
        { indexPattern: 'c-*', kind: 'noReadableIndex', status: null, reason: 'no index' },
      ],
    });

    await instrumented.getFilterValues(VALUES_BODY, {});

    expect(recorder.getCalls()).toEqual([expect.objectContaining({ errorCount: 2 })]);
  });

  it('records a filter values call rejected after its signal aborted as aborted', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const controller = new AbortController();
    client.getFilterValues.mockImplementation(async () => {
      controller.abort();
      throw new Error('The request was aborted');
    });

    await expect(
      instrumented.getFilterValues(VALUES_BODY, { signal: controller.signal })
    ).rejects.toThrow('The request was aborted');

    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({ route: 'cloud.provider/_values', status: 'aborted' }),
    ]);
  });

  it('records a failed filter values call as an error and rethrows it', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const error = new Error('Bad request');
    client.getFilterValues.mockRejectedValue(error);

    await expect(instrumented.getFilterValues(VALUES_BODY, {})).rejects.toBe(error);

    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({
        route: 'cloud.provider/_values',
        status: 'error',
        errorMessage: 'Bad request',
        serverMs: null,
        list: null,
      }),
    ]);
  });

  it('records a failed call as an error and rethrows it', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const error = new Error('Bad request');
    client.getEntities.mockRejectedValue(error);

    await expect(instrumented.getEntities('host', REQUEST, {})).rejects.toBe(error);

    expect(recorder.getCalls()).toEqual([
      expect.objectContaining({ status: 'error', errorMessage: 'Bad request', list: null }),
    ]);
  });

  it('records a call rejected after its signal aborted as aborted', async () => {
    const { client, recorder, instrumented } = setup({ enabled: true });
    const controller = new AbortController();
    client.getEntities.mockImplementation(async () => {
      controller.abort();
      throw new Error('The request was aborted');
    });

    await expect(
      instrumented.getEntities('host', REQUEST, { signal: controller.signal })
    ).rejects.toThrow('The request was aborted');

    expect(recorder.getCalls()).toEqual([expect.objectContaining({ status: 'aborted' })]);
  });

  it('follows the recording switch from one call to the next', async () => {
    const recording = { enabled: false };
    const { recorder, instrumented } = setup(recording);

    await instrumented.getTypes({});
    recording.enabled = true;
    await instrumented.getTypes({});
    recording.enabled = false;
    await instrumented.getTypes({});

    expect(recorder.getCalls()).toHaveLength(1);
  });
});
