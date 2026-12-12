/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { UnitPreviewSimulateRequest } from '@kbn/streams-plugin/common';
import { unitPreviewSimulateRequestSchema } from '@kbn/streams-plugin/common/unit_preview';
import { cloneDeep, get } from 'lodash';
import { LOG_RECORDS, SPAN_RECORDS } from './fixture_otlp_records';
import {
  FIXTURE_REDACTED_VALUE,
  createSimulateFixtureResponse,
  readNodeProcessorIds,
  type SimulateFixtureScenario,
} from './fixture_simulate';
import { createFixtureUnitPreviewClient } from './fixture_unit_preview_client';
import { toPreviewFailure } from './preview_failure';

const UNIT: UnitPreviewSimulateRequest['unit'] = {
  sources: [{ id: 'otlp', type: 'otlp', supported_telemetry: ['logs', 'traces'] }],
  destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs', 'traces'] }],
  processors: [
    { id: 'unused', type: 'add_fields', supported_telemetry: ['logs'] },
    { id: 'parse', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
    { id: 'tag', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
    { id: 'redact', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs', 'traces'],
      config: [
        { name: 'sources', value: ['otlp'] },
        { name: 'processors', value: ['parse', 'tag'] },
        { name: 'routes', value: [{ destinations: ['es'], processors: ['redact'] }] },
      ],
    },
  ],
};

const RECORDS = LOG_RECORDS.slice(0, 12);

const REQUEST: UnitPreviewSimulateRequest = {
  unit: UNIT,
  node: { pipeline: 'main' },
  signal: 'logs',
  records: RECORDS,
};

const simulate = (
  scenario: SimulateFixtureScenario,
  request: Partial<UnitPreviewSimulateRequest> = {}
) => createSimulateFixtureResponse(scenario, { ...REQUEST, ...request });

const attributesOf = (otlp: unknown): Array<{ key: string; value: unknown }> =>
  get(otlp, 'resourceLogs[0].scopeLogs[0].logRecords[0].attributes') ??
  get(otlp, 'resourceSpans[0].scopeSpans[0].spans[0].attributes') ??
  [];

const resultsOf = (response: ReturnType<typeof simulate>, step: number) =>
  response.records.map(({ steps }) => steps[step].result);

describe('readNodeProcessorIds', () => {
  it('lists the processors of a pipeline, or of one of its routes', () => {
    expect(readNodeProcessorIds({ unit: UNIT, node: { pipeline: 'main' } })).toEqual([
      'parse',
      'tag',
    ]);
    expect(readNodeProcessorIds({ unit: UNIT, node: { pipeline: 'main', route: 0 } })).toEqual([
      'redact',
    ]);
    expect(readNodeProcessorIds({ unit: UNIT, node: { pipeline: 'other' } })).toEqual([]);
  });
});

describe('createSimulateFixtureResponse', () => {
  it('takes a request that the route accepts, and does not change its records', () => {
    const before = cloneDeep(RECORDS);

    simulate('changed');

    expect(unitPreviewSimulateRequestSchema.safeParse(REQUEST).success).toBe(true);
    expect(RECORDS).toEqual(before);
  });

  it('answers one step per processor of the node and one result per record, in order', () => {
    const response = simulate('changed');

    expect(response.steps).toEqual([
      {
        index: 0,
        processor: 'parse',
        fields: ['log.attributes["http.status"]', 'log.attributes["preview.step_1"]'],
      },
      { index: 1, processor: 'tag', fields: ['log.attributes["preview.step_2"]'] },
    ]);
    expect(response.records.map(({ id }) => id)).toEqual(RECORDS.map(({ id }) => id));
    expect(response.records.every(({ steps }) => steps.length === 2)).toBe(true);
    expect(response.problems).toEqual([]);
    expect(response.truncated).toBe(false);
  });

  it('returns each record as it leaves the last step', () => {
    const response = simulate('changed');
    const [output] = response.records[0].output ?? [];
    const attributes = attributesOf(output);

    expect(response.records[0].output).toHaveLength(1);
    expect(attributes[0]).toEqual({
      key: 'http.status',
      value: { stringValue: FIXTURE_REDACTED_VALUE },
    });
    expect(attributes.slice(-2)).toEqual([
      { key: 'preview.step_1', value: { stringValue: 'parse' } },
      { key: 'preview.step_2', value: { stringValue: 'tag' } },
    ]);
    expect(response.detected_fields).toEqual([
      'log.attributes["http.status"]',
      'log.attributes["preview.step_1"]',
      'log.attributes["preview.step_2"]',
    ]);
  });

  it('returns each record as it leaves the step that is asked for, with the same step results', () => {
    const atLast = simulate('stepFailed');
    const atFirst = simulate('stepFailed', { output_at: { step: 0 } });
    const [output] = atFirst.records[0].output ?? [];

    expect(attributesOf(output).map(({ key }) => key)).not.toContain('preview.step_2');
    expect(attributesOf(output).map(({ key }) => key)).toContain('preview.step_1');
    expect(atFirst.detected_fields).toEqual([
      'log.attributes["http.status"]',
      'log.attributes["preview.step_1"]',
    ]);
    expect(atFirst.records.map(({ steps }) => steps)).toEqual(
      atLast.records.map(({ steps }) => steps)
    );
    expect(atFirst.problems).toEqual(atLast.problems);
    expect(atFirst.steps).toEqual(atLast.steps);
  });

  it('answers the steps of a route, and spans by their own paths', () => {
    const response = simulate('changed', {
      node: { pipeline: 'main', route: 0 },
      signal: 'traces',
      records: SPAN_RECORDS.slice(0, 2),
    });

    expect(response.steps).toEqual([
      {
        index: 0,
        processor: 'redact',
        fields: ['span.attributes["http.method"]', 'span.attributes["preview.step_1"]'],
      },
    ]);
  });

  it('skips the first step for some records and leaves others unchanged', () => {
    const response = simulate('skipped');

    expect(resultsOf(response, 0).slice(0, 3)).toEqual(['skipped', 'unchanged', 'changed']);
    expect(resultsOf(response, 1).every((result) => result === 'changed')).toBe(true);
    expect(attributesOf(response.records[0].output?.[0])[0].key).toBe('http.status');
    expect(attributesOf(response.records[0].output?.[0])[0].value).not.toEqual({
      stringValue: FIXTURE_REDACTED_VALUE,
    });
  });

  it('fails the first step for some records, which continue, and groups the errors', () => {
    const response = simulate('stepFailed');

    expect(resultsOf(response, 0).filter((result) => result === 'failed')).toHaveLength(3);
    expect(response.records[1].steps).toEqual([
      { result: 'failed', problems: [0] },
      { result: 'changed' },
    ]);
    expect(response.records[1].output).toHaveLength(1);
    expect(response.problems).toEqual([
      {
        step: 0,
        processor: 'parse',
        operation: 0,
        effect: 'continued',
        message: expect.stringContaining('ParseJSON'),
        count: 2,
      },
      {
        step: 0,
        processor: 'parse',
        operation: 1,
        effect: 'continued',
        message: expect.stringContaining('Int('),
        count: 1,
      },
    ]);
  });

  it('answers as the first version of the service: no operation, no processor, no skipped', () => {
    const response = simulate('firstVersion');

    expect(response.problems.length).toBeGreaterThan(0);
    response.problems.forEach((problem) => {
      expect(problem).not.toHaveProperty('operation');
      expect(problem).not.toHaveProperty('processor');
    });
    expect(
      response.records.flatMap(({ steps }) => steps.map(({ result }) => result))
    ).not.toContain('skipped');
  });

  it('drops the batch of a record whose step fails, and does not run the steps after it', () => {
    const response = simulate('batchDropped');

    expect(response.records[2]).toEqual({
      id: RECORDS[2].id,
      steps: [{ result: 'failed', problems: [0] }, { result: 'not_run' }],
      output: [],
    });
    expect(response.problems).toEqual([expect.objectContaining({ effect: 'batch_dropped' })]);
  });

  it('drops some records, with an empty output', () => {
    const response = simulate('dropped');

    expect(response.records[0]).toEqual({
      id: RECORDS[0].id,
      steps: [{ result: 'dropped' }, { result: 'not_run' }],
      output: [],
    });
    expect(response.records[1].output).toHaveLength(1);
    expect(response.problems).toEqual([]);
  });

  it('removes the first attribute of each record, and does not report it as a field', () => {
    const response = simulate('removedField');

    expect(attributesOf(response.records[0].output?.[0]).map(({ key }) => key)).not.toContain(
      'http.status'
    );
    expect(response.steps[0].fields).toEqual(['log.attributes["preview.step_1"]']);
  });

  it('gives no output for a record that a step made too large, and no result after it', () => {
    const response = simulate('outputTooLarge');

    expect(response.truncated).toBe(true);
    expect(response.records[2]).toEqual({
      id: RECORDS[2].id,
      steps: [{ result: 'too_large' }, { result: 'too_large' }],
    });
    expect(response.records[0].output).toHaveLength(1);
    expect(response.problems).toEqual([]);
  });

  it('leaves the output out of the records it had no room for', () => {
    const response = simulate('truncated');

    expect(response.truncated).toBe(true);
    expect(response.records[0].output).toHaveLength(1);
    expect(response.records[11]).not.toHaveProperty('output');
    expect(response.records[11].steps).toHaveLength(2);
  });
});

describe('the fixture client, for simulate', () => {
  const call = (
    client: ReturnType<typeof createFixtureUnitPreviewClient>,
    abortSignal = new AbortController().signal
  ) => client.simulate(REQUEST, { signal: abortSignal });

  it('answers every record as changed when no scenario is given', async () => {
    const response = await call(createFixtureUnitPreviewClient({ scenario: 'records' }));

    expect(response.records).toHaveLength(RECORDS.length);
    expect(resultsOf(response, 0).every((result) => result === 'changed')).toBe(true);
  });

  it('raises errors that toPreviewFailure reads as the failure of the scenario', async () => {
    const failureOf = (simulateScenario: SimulateFixtureScenario) =>
      call(
        createFixtureUnitPreviewClient({ scenario: 'records', simulate: simulateScenario })
      ).then(
        () => undefined,
        (error) => toPreviewFailure(error)
      );

    await expect(failureOf('rejectedDraft')).resolves.toEqual({
      kind: 'rejectedDraft',
      // `parse` is the second processor of the unit as sent.
      diagnostics: [expect.objectContaining({ path: '/processors/1/config/0' })],
    });
    await expect(failureOf('refused')).resolves.toMatchObject({ kind: 'refused' });
    await expect(failureOf('tooLarge')).resolves.toEqual({ kind: 'tooLarge' });
    await expect(failureOf('alwaysBusy')).resolves.toEqual({ kind: 'busy' });
    await expect(failureOf('notAvailable')).resolves.toEqual({ kind: 'notAvailable' });
    await expect(failureOf('failed')).resolves.toMatchObject({ kind: 'failed' });
  });

  it('is busy on the first call only', async () => {
    const client = createFixtureUnitPreviewClient({ scenario: 'records', simulate: 'busy' });

    await expect(call(client).catch((error) => toPreviewFailure(error).kind)).resolves.toBe('busy');
    await expect(call(client)).resolves.toMatchObject({ truncated: false });
  });

  it('rejects a delayed call when its signal aborts', async () => {
    const controller = new AbortController();
    const client = createFixtureUnitPreviewClient({ scenario: 'records', simulate: 'slow' });

    const pending = call(client, controller.signal);
    controller.abort();

    await expect(pending.catch((error) => toPreviewFailure(error).kind)).resolves.toBe('aborted');
  });
});
