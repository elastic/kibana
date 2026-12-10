/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  UnitPreviewRecord,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
} from '@kbn/streams-plugin/common';
import { getDocViewerDiffStrings } from '../../components/stream_management/data_management/shared/doc_viewer_diff';
import { LOG_RECORDS, SPAN_RECORDS } from '../unit_preview_client/fixture_otlp_records';
import {
  FIXTURE_REDACTED_VALUE,
  createSimulateFixtureResponse,
  type SimulateFixtureScenario,
} from '../unit_preview_client/fixture_simulate';
import { flattenSampledRecord, type FlatRecord } from './flatten_otlp';
import { diffFlatRecords, toRecordDiff, toSortedJson } from './record_diff';
import { RECORD_AFTER, pairRecords, type RecordPair } from './simulate_results';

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

const pairsOf = (
  scenario: SimulateFixtureScenario,
  request: Partial<UnitPreviewSimulateRequest> = {}
): RecordPair[] => pairRecords(request.records ?? RECORDS, simulate(scenario, request));

/** The path of the first attribute of a log record, which the first step of the fixture changes. */
const firstAttributePath = (record: UnitPreviewRecord): string => {
  const path = Object.keys(flattenSampledRecord(record, 'logs')).find((column) =>
    column.startsWith('log.attributes[')
  );
  if (!path) {
    throw new Error('The record has no attribute');
  }
  return path;
};

describe('toSortedJson', () => {
  it('writes the paths in order, one per line, whatever order the row has them in', () => {
    const row: FlatRecord = { 'log.body': 'GET /', 'log.attributes["b"]': 2 };
    const sameRow: FlatRecord = { 'log.attributes["b"]': 2, 'log.body': 'GET /' };

    expect(toSortedJson(row)).toBe(
      ['{', '  "log.attributes[\\"b\\"]": 2,', '  "log.body": "GET /"', '}'].join('\n')
    );
    expect(toSortedJson(sameRow)).toBe(toSortedJson(row));
  });

  it('orders the keys of a map inside an array and keeps the order of the array', () => {
    const row: FlatRecord = { 'log.body': [{ b: 1, a: 2 }, 'second', 'first'] };

    expect(JSON.parse(toSortedJson(row))).toEqual(row);
    expect(toSortedJson(row).replace(/\s/g, '')).toBe(
      '{"log.body":[{"a":2,"b":1},"second","first"]}'
    );
  });

  it('does not change the row', () => {
    const row: FlatRecord = { b: [{ d: 1, c: 2 }], a: {} };
    toSortedJson(row);

    expect(Object.keys(row)).toEqual(['b', 'a']);
    expect(row).toEqual({ b: [{ d: 1, c: 2 }], a: {} });
  });
});

describe('diffFlatRecords', () => {
  it('finds nothing between a row and itself', () => {
    const row = flattenSampledRecord(RECORDS[0], 'logs');

    expect(diffFlatRecords(row, { ...row })).toEqual({ added: [], changed: [], removed: [] });
  });

  it('tells the fields that were added, changed and removed apart, each in order', () => {
    const before: FlatRecord = { stays: 1, 'gone.b': true, 'gone.a': 'x', changes: 'old' };
    const after: FlatRecord = { 'new.b': null, changes: 'new', stays: 1, 'new.a': 0 };

    expect(diffFlatRecords(before, after)).toEqual({
      added: ['new.a', 'new.b'],
      changed: ['changes'],
      removed: ['gone.a', 'gone.b'],
    });
  });

  it('compares values by what they hold, and a number is not its string', () => {
    const before: FlatRecord = { list: [1, { a: 1, b: 2 }], empty: {}, count: 1, code: '200' };
    const after: FlatRecord = { list: [1, { b: 2, a: 1 }], empty: {}, count: 1, code: 200 };

    expect(diffFlatRecords(before, after)).toEqual({ added: [], changed: ['code'], removed: [] });
  });

  it('sees a changed order of an array and a null that was a missing field', () => {
    expect(diffFlatRecords({ list: [1, 2] }, { list: [2, 1], body: null })).toEqual({
      added: ['body'],
      changed: ['list'],
      removed: [],
    });
  });

  it('is not misled by a path that is the name of a property of every object', () => {
    expect(diffFlatRecords({}, { toString: 'x' })).toEqual({
      added: ['toString'],
      changed: [],
      removed: [],
    });
  });
});

describe('toRecordDiff', () => {
  it('has the sampled record before and what the steps made of it after', () => {
    const [pair] = pairsOf('changed');
    const { before, after, changes } = toRecordDiff(pair, 'logs');
    const changed = firstAttributePath(RECORDS[0]);

    expect(before).toBe(toSortedJson(flattenSampledRecord(RECORDS[0], 'logs')));
    expect(changes).toEqual({
      added: ['log.attributes["preview.step_1"]', 'log.attributes["preview.step_2"]'],
      changed: [changed],
      removed: [],
    });
    expect(JSON.parse(after ?? '')).toEqual({
      ...JSON.parse(before),
      [changed]: FIXTURE_REDACTED_VALUE,
      'log.attributes["preview.step_1"]': 'parse',
      'log.attributes["preview.step_2"]': 'tag',
    });
  });

  it('says which field a step removed', () => {
    const [pair] = pairsOf('removedField');

    expect(toRecordDiff(pair, 'logs').changes).toEqual({
      added: ['log.attributes["preview.step_1"]', 'log.attributes["preview.step_2"]'],
      changed: [],
      removed: [firstAttributePath(RECORDS[0])],
    });
  });

  it('is the output of the step that was asked for', () => {
    const [pair] = pairsOf('changed', { output_at: { step: 0 } });

    expect(toRecordDiff(pair, 'logs').changes?.added).toEqual(['log.attributes["preview.step_1"]']);
  });

  it('has no status column and no other column that is not a field of the record', () => {
    const [pair] = pairsOf('changed');
    const { before, after } = toRecordDiff(pair, 'logs');

    for (const path of [
      ...Object.keys(JSON.parse(before)),
      ...Object.keys(JSON.parse(after ?? '')),
    ]) {
      expect(path).toMatch(/^(log|resource|instrumentation_scope)\./);
    }
  });

  it('diffs a span by the paths of a span', () => {
    const records = SPAN_RECORDS.slice(0, 2);
    const [pair] = pairsOf('changed', { signal: 'traces', records });

    expect(toRecordDiff(pair, 'traces').changes?.added).toEqual([
      'span.attributes["preview.step_1"]',
      'span.attributes["preview.step_2"]',
    ]);
  });

  it.each<[string, SimulateFixtureScenario, number, RecordPair['after']['kind']]>([
    ['was dropped', 'dropped', 0, RECORD_AFTER.dropped],
    ['has an output that was cut', 'truncated', RECORDS.length - 1, RECORD_AFTER.cut],
  ])(
    'has no after for a record that %s, and does not say it lost fields',
    (_, scenario, index, kind) => {
      const pair = pairsOf(scenario)[index];
      const diff = toRecordDiff(pair, 'logs');

      expect(pair.after.kind).toBe(kind);
      expect(diff).toEqual({ before: toSortedJson(flattenSampledRecord(RECORDS[index], 'logs')) });
    }
  );

  it('has no after for a record the answer has nothing for', () => {
    const response = simulate('changed', { records: RECORDS.slice(0, 1) });
    const pair = pairRecords(RECORDS, response)[1];

    expect(pair.after.kind).toBe(RECORD_AFTER.notProcessed);
    expect(toRecordDiff(pair, 'logs')).toEqual({
      before: toSortedJson(flattenSampledRecord(RECORDS[1], 'logs')),
    });
  });
});

describe('why the diff does not use getDocViewerDiffStrings of the processing tab', () => {
  // It flattens the original again and not the other side. That fits the tab, whose original is
  // a nested document. Here both sides are rows already, and an empty map is a value of a row.
  const row: FlatRecord = { 'log.body': {}, 'log.severity_text': 'INFO' };

  it('shows an empty map that did not change as added', () => {
    const { originalValue, newValue } = getDocViewerDiffStrings({
      originalSample: row,
      flattenedHit: row,
    });

    expect(JSON.parse(originalValue)).toEqual({ 'log.severity_text': 'INFO' });
    expect(JSON.parse(newValue)).toEqual(row);
  });

  it('while ours writes both sides the same', () => {
    expect(JSON.parse(toSortedJson(row))).toEqual(row);
    expect(diffFlatRecords(row, { ...row })).toEqual({ added: [], changed: [], removed: [] });
  });
});
