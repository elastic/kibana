/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  UnitPreviewRecordStepResult,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
  UnitPreviewStepResult,
} from '@kbn/streams-plugin/common';
import { LOG_RECORDS, SPAN_RECORDS } from '../unit_preview_client/fixture_otlp_records';
import {
  FIXTURE_REDACTED_VALUE,
  createSimulateFixtureResponse,
  type SimulateFixtureScenario,
} from '../unit_preview_client/fixture_simulate';
import { flattenSampledRecord } from './flatten_otlp';
import {
  RECORD_AFTER,
  RECORD_STATUS_COLUMN,
  countRecordStatuses,
  getRecordStatus,
  indexesOfStatus,
  pairRecords,
  simulatedColumnOrder,
  summarizeSteps,
  toSimulatedRows,
} from './simulate_results';

const steps = (...results: UnitPreviewStepResult[]): UnitPreviewRecordStepResult[] =>
  results.map((result) => ({ result }));

const UNIT: UnitPreviewSimulateRequest['unit'] = {
  sources: [{ id: 'otlp', type: 'otlp', supported_telemetry: ['logs', 'traces'] }],
  destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs', 'traces'] }],
  processors: [
    { id: 'parse', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
    { id: 'tag', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs', 'traces'],
      config: [
        { name: 'sources', value: ['otlp'] },
        { name: 'processors', value: ['parse', 'tag'] },
        { name: 'destinations', value: ['es'] },
      ],
    },
  ],
};

const STEP_IDS = ['parse', 'tag'];
const RECORDS = LOG_RECORDS.slice(0, 12);

const simulate = (
  scenario: SimulateFixtureScenario,
  request: Partial<UnitPreviewSimulateRequest> = {}
): UnitPreviewSimulateResponse =>
  createSimulateFixtureResponse(scenario, {
    unit: UNIT,
    node: { pipeline: 'main' },
    signal: 'logs',
    records: RECORDS,
    ...request,
  });

describe('getRecordStatus', () => {
  it.each([
    ['parsed', 'no step ran on the record', []],
    ['parsed', 'every step changed it or left it as it was', ['changed', 'unchanged']],
    ['parsed', 'a step was skipped and the others were successful', ['skipped', 'changed']],
    ['skipped', 'every step was skipped', ['skipped', 'skipped']],
    ['dropped', 'a step dropped it', ['changed', 'dropped', 'not_run']],
    ['dropped', 'a step dropped it after another failed', ['failed', 'dropped']],
    ['partially_parsed', 'a step failed and another was successful', ['failed', 'unchanged']],
    ['failed', 'a step failed and no other was successful', ['failed', 'skipped']],
    ['failed', 'a failed step aborted the batch', ['failed', 'not_run', 'not_run']],
    ['partially_parsed', 'the batch was aborted after a change', ['changed', 'failed', 'not_run']],
    ['parsed', 'the record reached no step', ['not_run', 'not_run']],
    ['parsed', 'the output of every step was too large to keep', ['too_large', 'too_large']],
    ['parsed', 'the output was too large after a change', ['changed', 'too_large']],
    ['skipped', 'the output was too large after a skipped step', ['skipped', 'too_large']],
    ['failed', 'the output was too large after a failed step', ['failed', 'too_large']],
  ] as const)('is %s when %s', (status, _name, results) => {
    expect(getRecordStatus(steps(...results))).toBe(status);
  });
});

describe('summarizeSteps', () => {
  it('counts the result of every record at every step', () => {
    const summaries = summarizeSteps(simulate('skipped'), STEP_IDS);

    expect(summaries).toHaveLength(2);
    expect(summaries?.[0].counts).toEqual({
      changed: 4,
      unchanged: 4,
      skipped: 4,
      dropped: 0,
      failed: 0,
      not_run: 0,
      too_large: 0,
    });
    expect(summaries?.[1].counts.changed).toBe(12);
    expect(summaries?.[0].total).toBe(12);
    expect(summaries?.[1].fields).toEqual(['log.attributes["preview.step_2"]']);
  });

  it('counts the records whose output was too large to keep, at every step after it too', () => {
    const summaries = summarizeSteps(simulate('outputTooLarge'), STEP_IDS);

    expect(summaries?.[0].counts).toMatchObject({ too_large: 3, changed: 9 });
    expect(summaries?.[1].counts).toMatchObject({ too_large: 3, changed: 9 });
  });

  it('counts the records that never reached a step', () => {
    const summaries = summarizeSteps(simulate('dropped'), STEP_IDS);

    expect(summaries?.[0].counts).toMatchObject({ dropped: 4, changed: 8 });
    expect(summaries?.[1].counts).toMatchObject({ not_run: 4, changed: 8 });
  });

  it('gives the errors of a step, the one most records hit first', () => {
    const response = simulate('stepFailed');

    const summaries = summarizeSteps(response, STEP_IDS);

    expect(summaries?.[0].counts.failed).toBe(3);
    expect(summaries?.[0].problems.map(({ count }) => count)).toEqual([2, 1]);
    expect(summaries?.[0].problems[0]).toEqual({
      message: expect.any(String),
      count: 2,
      effect: 'continued',
      operation: expect.any(Number),
    });
    expect(summaries?.[1].problems).toEqual([]);
  });

  it('reads the answer of a service that reports no processor and no operation', () => {
    const response = simulate('firstVersion');

    const summaries = summarizeSteps(response, STEP_IDS);

    expect(response.problems[0]).not.toHaveProperty('processor');
    expect(summaries?.[0].counts.failed).toBe(3);
    expect(summaries?.[0].problems[0]).not.toHaveProperty('operation');
  });

  it('counts steps by position when the answer does not name their processors', () => {
    const response = simulate('changed');
    const unnamed = {
      ...response,
      steps: response.steps.map(({ index, fields }) => ({ index, fields })),
    } as unknown as UnitPreviewSimulateResponse;

    expect(summarizeSteps(unnamed, STEP_IDS)?.[1].counts.changed).toBe(12);
  });

  it.each([
    ['fewer steps than processors', ['parse', 'tag', 'redact']],
    ['more steps than processors', ['parse']],
    ['another processor at a position', ['tag', 'parse']],
  ])('gives no counts when the answer has %s', (_name, stepIds) => {
    expect(summarizeSteps(simulate('changed'), stepIds)).toBeUndefined();
  });

  it('does not count a result it does not know, or a step past the last', () => {
    const response = simulate('changed', { records: RECORDS.slice(0, 1) });
    const odd = {
      ...response,
      records: [{ id: RECORDS[0].id, steps: steps('changed', 'changed', 'changed') }],
    };
    odd.records[0].steps[1] = { result: 'retried' as UnitPreviewStepResult };

    const summaries = summarizeSteps(odd, STEP_IDS);

    expect(summaries?.[0].counts.changed).toBe(1);
    expect(Object.values(summaries?.[1].counts ?? {})).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('reads an answer without its lists as an answer about no record', () => {
    const empty = { truncated: false } as unknown as UnitPreviewSimulateResponse;

    expect(summarizeSteps(empty, [])).toEqual([]);
    expect(summarizeSteps(empty, STEP_IDS)).toBeUndefined();
  });

  it('does not depend on the step whose output is asked for', () => {
    expect(summarizeSteps(simulate('stepFailed', { output_at: { step: 0 } }), STEP_IDS)).toEqual(
      summarizeSteps(simulate('stepFailed'), STEP_IDS)
    );
  });
});

describe('pairRecords', () => {
  it('pairs each sampled record with its output, in the order of the sample', () => {
    const response = simulate('changed');
    const shuffled = { ...response, records: [...response.records].reverse() };

    const pairs = pairRecords(RECORDS, shuffled);

    expect(pairs.map(({ record }) => record)).toEqual(RECORDS);
    expect(pairs.every(({ status }) => status === 'parsed')).toBe(true);
    expect(pairs[3].after).toEqual({
      kind: RECORD_AFTER.output,
      item: response.records[3].output?.[0],
      itemCount: 1,
    });
  });

  it('shows a record whose output was too large as such, and not as failed or cut', () => {
    const pairs = pairRecords(RECORDS, simulate('outputTooLarge'));

    expect(pairs[2]).toMatchObject({ status: 'parsed', after: { kind: RECORD_AFTER.tooLarge } });
    expect(pairs[0]).toMatchObject({ status: 'parsed', after: { kind: RECORD_AFTER.output } });
    expect(countRecordStatuses(pairs)).toMatchObject({ parsed: 12, failed: 0 });
  });

  it('tells a record that was dropped from one whose output was cut', () => {
    const dropped = pairRecords(RECORDS, simulate('dropped'));
    const cut = pairRecords(RECORDS, simulate('truncated'));

    expect(dropped[0]).toMatchObject({ status: 'dropped', after: { kind: RECORD_AFTER.dropped } });
    expect(dropped[0].droppedAt).toBe(
      simulate('dropped').records[0].steps.findIndex(({ result }) => result === 'dropped')
    );
    expect(dropped[1].droppedAt).toBeUndefined();
    expect(dropped[1].after.kind).toBe(RECORD_AFTER.output);
    expect(cut[0].after.kind).toBe(RECORD_AFTER.output);
    expect(cut[11]).toMatchObject({ status: 'parsed', after: { kind: RECORD_AFTER.cut } });
  });

  it('does not take a missing output for a cut one when no limit cut the answer', () => {
    const pairs = pairRecords(RECORDS, simulate('noOutput'));

    expect(pairs.every(({ after }) => after.kind === RECORD_AFTER.notReturned)).toBe(true);
    expect(countRecordStatuses(pairs)).toMatchObject({ parsed: 12 });
  });

  it('gives a record whose batch was aborted its failure, and no output', () => {
    const pairs = pairRecords(RECORDS, simulate('batchDropped'));

    expect(pairs[2]).toMatchObject({ status: 'failed', after: { kind: RECORD_AFTER.dropped } });
  });

  it('counts the items of a record that a step split, and keeps the first', () => {
    const response = simulate('changed', { records: RECORDS.slice(0, 1) });
    const [first] = response.records;
    const item = first.output?.[0] ?? {};
    const split = { ...response, records: [{ ...first, output: [item, { other: true }] }] };

    expect(pairRecords(RECORDS.slice(0, 1), split)[0].after).toEqual({
      kind: RECORD_AFTER.output,
      item,
      itemCount: 2,
    });
  });

  it('has no status for a record the answer does not hold', () => {
    const response = simulate('changed', { records: RECORDS.slice(0, 2) });

    const pairs = pairRecords(RECORDS.slice(0, 3), response);

    expect(pairs[2]).toEqual({
      record: RECORDS[2],
      after: { kind: RECORD_AFTER.notProcessed },
      failures: [],
    });
  });

  it('gives a record the steps that failed on it, with the errors they point at', () => {
    const response = simulate('batchDropped');
    const pairs = pairRecords(RECORDS, response);
    const failed = response.records[2].steps.findIndex(({ result }) => result === 'failed');
    const [problemIndex] = response.records[2].steps[failed].problems ?? [];
    const { message } = response.problems[problemIndex];

    expect(pairs[2].failures).toEqual([
      { step: failed, problems: [expect.objectContaining({ message, effect: 'batch_dropped' })] },
    ]);
    expect(pairs[0].failures).toEqual([]);
  });

  it('keeps a failed step whose error the answer does not hold, without one', () => {
    const response = simulate('batchDropped');
    const pairs = pairRecords(RECORDS, { ...response, problems: [] });

    expect(pairs[2].failures).toEqual([{ step: expect.any(Number), problems: [] }]);
  });
});

describe('countRecordStatuses and indexesOfStatus', () => {
  const pairs = pairRecords(RECORDS, simulate('dropped'));

  it('counts the records of each status, and none for a record without an answer', () => {
    const response = simulate('dropped');
    const [first, ...rest] = response.records;
    const withoutFirst = pairRecords(RECORDS, { ...response, records: rest });

    expect(countRecordStatuses(pairs)).toEqual({
      parsed: 8,
      partially_parsed: 0,
      skipped: 0,
      failed: 0,
      dropped: 4,
    });
    expect(first.id).toBe(RECORDS[0].id);
    expect(countRecordStatuses(withoutFirst).dropped).toBe(3);
  });

  it('finds the records of a status where they are in the sample', () => {
    expect(indexesOfStatus(pairs, 'dropped')).toEqual([0, 3, 6, 9]);
    expect(indexesOfStatus(pairs, 'failed')).toEqual([]);
    expect(indexesOfStatus(pairs, undefined)).toHaveLength(12);
  });
});

describe('toSimulatedRows', () => {
  it('shows each record as it leaves the step, with its status', () => {
    const rows = toSimulatedRows(pairRecords(RECORDS, simulate('changed')), 'logs');

    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({
      [RECORD_STATUS_COLUMN]: 'parsed',
      'log.attributes["preview.step_1"]': 'parse',
      'log.attributes["preview.step_2"]': 'tag',
    });
    expect(Object.values(rows[0])).toContain(FIXTURE_REDACTED_VALUE);
    expect(Object.values(flattenSampledRecord(RECORDS[0], 'logs'))).not.toContain(
      FIXTURE_REDACTED_VALUE
    );
  });

  it('shows the output of the step that is asked for', () => {
    const response = simulate('changed', { output_at: { step: 0 } });

    const [row] = toSimulatedRows(pairRecords(RECORDS, response), 'logs');

    expect(row).toHaveProperty(['log.attributes["preview.step_1"]'], 'parse');
    expect(row).not.toHaveProperty(['log.attributes["preview.step_2"]']);
  });

  it('keeps the sampled values of a record that is dropped, cut or not in the answer', () => {
    const sampledRow = flattenSampledRecord(RECORDS[0], 'logs');
    const lastRow = flattenSampledRecord(RECORDS[11], 'logs');

    const [dropped] = toSimulatedRows(pairRecords(RECORDS, simulate('dropped')), 'logs');
    const cut = toSimulatedRows(pairRecords(RECORDS, simulate('truncated')), 'logs')[11];
    const [notProcessed] = toSimulatedRows(
      pairRecords(RECORDS, simulate('changed', { records: RECORDS.slice(1) })),
      'logs'
    );

    expect(dropped).toEqual({ ...sampledRow, [RECORD_STATUS_COLUMN]: 'dropped' });
    expect(cut).toEqual({ ...lastRow, [RECORD_STATUS_COLUMN]: 'parsed' });
    expect(notProcessed).toEqual(sampledRow);
  });

  it('reads the spans of a trace', () => {
    const sampled = SPAN_RECORDS.slice(0, 4);
    const response = simulate('changed', { signal: 'traces', records: sampled });

    const rows = toSimulatedRows(pairRecords(sampled, response), 'traces');

    expect(rows[0]).toMatchObject({
      [RECORD_STATUS_COLUMN]: 'parsed',
      'span.attributes["preview.step_2"]': 'tag',
    });
  });
});

describe('simulatedColumnOrder', () => {
  it('starts with the status, then the fields the steps touched, then the columns of the signal', () => {
    const response = simulate('changed');
    const rows = toSimulatedRows(pairRecords(RECORDS, response), 'logs');

    const order = simulatedColumnOrder('logs', rows, response.detected_fields);

    expect(order[0]).toBe(RECORD_STATUS_COLUMN);
    expect(order.slice(1, 1 + response.detected_fields.length)).toEqual(response.detected_fields);
    expect(order).toContain('log.time_unix_nano');
    expect(new Set(order).size).toBe(order.length);
  });

  it('leaves out the status and the fields that no row has', () => {
    const rows = RECORDS.map((record) => flattenSampledRecord(record, 'logs'));

    const order = simulatedColumnOrder('logs', rows, ['log.attributes["gone"]']);

    expect(order).not.toContain(RECORD_STATUS_COLUMN);
    expect(order).not.toContain('log.attributes["gone"]');
  });
});
