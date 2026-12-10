/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  UnitPreviewSampleRequest,
  UnitPreviewSimulateRequest,
} from '@kbn/streams-plugin/common';
import {
  unitPreviewSampleRequestSchema,
  unitPreviewSimulateRequestSchema,
} from '@kbn/streams-plugin/common/unit_preview';
import { canSampleUnit } from './can_sample';
import { createFixtureUnitPreviewClient } from './fixture_unit_preview_client';
import { toPreviewFailure } from './preview_failure';
import { createUnitPreviewClient } from './unit_preview_client';

const REQUEST: UnitPreviewSampleRequest = {
  unit: { sources: [], destinations: [], pipelines: [] },
  node: { pipeline: 'main', route: 1 },
  signal: 'logs',
};

describe('createUnitPreviewClient', () => {
  it('posts the request to the sample route of the unit, with the abort signal and no limit', async () => {
    const response = { records: [], scanned: 0, elsewhere: [], problems: [], reason: 'no_data' };
    const fetch = jest.fn().mockResolvedValue(response);
    const client = createUnitPreviewClient({
      streamsRepositoryClient: { fetch } as never,
      unitId: 'unit-under-test',
    });
    const { signal } = new AbortController();

    await expect(client.sample(REQUEST, { signal })).resolves.toBe(response);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('POST /internal/streams/unit/{id}/_sample', {
      params: { path: { id: 'unit-under-test' }, body: REQUEST },
      signal,
    });
    expect(unitPreviewSampleRequestSchema.safeParse(REQUEST).success).toBe(true);
  });

  it('posts the request to the simulate route of the unit, with the records as given', async () => {
    const response = {
      problems: [],
      steps: [],
      detected_fields: [],
      records: [],
      truncated: false,
    };
    const fetch = jest.fn().mockResolvedValue(response);
    const client = createUnitPreviewClient({
      streamsRepositoryClient: { fetch } as never,
      unitId: 'unit-under-test',
    });
    const { signal } = new AbortController();
    const request: UnitPreviewSimulateRequest = {
      ...REQUEST,
      records: [{ id: '0-1-0', otlp: { resourceLogs: [] }, kept: 'as it came' }],
      output_at: { step: 1 },
    };

    await expect(client.simulate(request, { signal })).resolves.toBe(response);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('POST /internal/streams/unit/{id}/_simulate', {
      params: { path: { id: 'unit-under-test' }, body: request },
      signal,
    });
    expect(fetch.mock.calls[0][1].params.body.records).toBe(request.records);
    expect(unitPreviewSimulateRequestSchema.safeParse(request).success).toBe(true);
  });

  it.each(['sample', 'simulate'] as const)(
    'rejects %s with the error of the route',
    async (call) => {
      const error = new Error('Bad Gateway');
      const client = createUnitPreviewClient({
        streamsRepositoryClient: { fetch: jest.fn().mockRejectedValue(error) } as never,
        unitId: 'unit-under-test',
      });
      const { signal } = new AbortController();

      await expect(
        call === 'sample'
          ? client.sample(REQUEST, { signal })
          : client.simulate({ ...REQUEST, records: [] }, { signal })
      ).rejects.toBe(error);
    }
  );
});

describe('createFixtureUnitPreviewClient', () => {
  const sample = (
    client: ReturnType<typeof createFixtureUnitPreviewClient>,
    signal: UnitPreviewSampleRequest['signal'] = 'logs',
    abortSignal = new AbortController().signal
  ) => client.sample({ ...REQUEST, signal }, { signal: abortSignal });

  it('answers each signal with records of that signal', async () => {
    const client = createFixtureUnitPreviewClient({ scenario: 'records' });

    const logs = await sample(client, 'logs');
    const docs = await sample(client, 'docs');
    const traces = await sample(client, 'traces');

    expect(logs.records).toHaveLength(100);
    expect(logs.reason).toBe('limit');
    expect(Object.keys(logs.records[0].otlp)).toEqual(['resourceLogs']);
    expect(Object.keys(docs.records[0].otlp)).toEqual(['resourceLogs']);
    expect(Object.keys(traces.records[0].otlp)).toEqual(['resourceSpans']);
  });

  it('takes a scenario per signal, and answers records for a signal that is left out', async () => {
    const client = createFixtureUnitPreviewClient({ scenario: { traces: 'noData' } });

    expect((await sample(client, 'traces')).reason).toBe('no_data');
    expect((await sample(client, 'logs')).reason).toBe('limit');
  });

  it('raises errors that toPreviewFailure reads as the failure of the scenario', async () => {
    const failureOf = async (scenario: Parameters<typeof createFixtureUnitPreviewClient>[0]) =>
      sample(createFixtureUnitPreviewClient(scenario)).then(
        () => undefined,
        (error) => toPreviewFailure(error).kind
      );

    await expect(failureOf({ scenario: 'rejectedDraftInNode' })).resolves.toBe('rejectedDraft');
    await expect(failureOf({ scenario: 'rejectedDraftElsewhere' })).resolves.toBe('rejectedDraft');
    await expect(failureOf({ scenario: 'refused' })).resolves.toBe('refused');
    await expect(failureOf({ scenario: 'forbidden' })).resolves.toBe('forbidden');
    await expect(failureOf({ scenario: 'notFound' })).resolves.toBe('notFound');
    await expect(failureOf({ scenario: 'tooLarge' })).resolves.toBe('tooLarge');
    await expect(failureOf({ scenario: 'notAvailable' })).resolves.toBe('notAvailable');
    await expect(failureOf({ scenario: 'notConfigured' })).resolves.toBe('notConfigured');
    await expect(failureOf({ scenario: 'failed' })).resolves.toBe('failed');
  });

  it('is busy on the first call for a signal only', async () => {
    const client = createFixtureUnitPreviewClient({ scenario: 'busy' });

    await expect(sample(client).catch((error) => toPreviewFailure(error).kind)).resolves.toBe(
      'busy'
    );
    expect((await sample(client)).reason).toBe('limit');
  });

  it('rejects a delayed call when its signal aborts', async () => {
    const controller = new AbortController();
    const client = createFixtureUnitPreviewClient({ scenario: 'records', delayMs: 60000 });

    const pending = sample(client, 'logs', controller.signal);
    controller.abort();

    await expect(pending.catch((error) => toPreviewFailure(error).kind)).resolves.toBe('aborted');
  });
});

describe('canSampleUnit', () => {
  it('needs a user who can manage the unit', () => {
    expect(canSampleUnit({ readOnly: false })).toBe(true);
    expect(canSampleUnit({ readOnly: true })).toBe(false);
  });
});
