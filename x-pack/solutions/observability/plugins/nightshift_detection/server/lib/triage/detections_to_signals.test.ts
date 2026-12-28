/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature, QueryLink } from '@kbn/significant-events-schema';
import type { CaseDetection } from '../../../common/detection_case';
import { detectionsToSignals } from './detections_to_signals';

const CHANGE_POINT_AT = '2026-11-13T10:00:00.000Z';
const BUCKET_START = Date.parse(CHANGE_POINT_AT);
const MINUTE = 60_000;

const knowledgeIndicator = ({
  severityScore,
  esql = 'FROM $.nightshift.sources.default.shop | WHERE service.name == "checkout"',
  ruleBacked = true,
}: {
  severityScore?: number;
  esql?: string;
  ruleBacked?: boolean;
} = {}): QueryLink =>
  ({
    source_id: 'source-1',
    rule_backed: ruleBacked,
    rule_id: 'rule-1',
    query: {
      id: 'checkout-errors',
      title: 'Checkout errors',
      description: 'Checkout logged an error',
      type: 'match',
      severity_score: severityScore,
      features: [{ id: 'checkout' }],
      esql: { query: esql },
    },
  }) as unknown as QueryLink;

const CHECKOUT_SERVICE = {
  id: 'checkout',
  source_id: 'source-1',
  type: 'entity',
  subtype: 'service',
  title: 'Checkout',
  properties: { name: 'checkout' },
} as unknown as Feature;

const detection = (overrides: Partial<CaseDetection> = {}): CaseDetection => ({
  '@timestamp': '2026-11-13T10:05:00.000Z',
  detection_id: 'detection-1',
  rule_uuid: 'rule-1',
  rule_name: 'Checkout errors',
  source_id: 'source-1',
  change_point_type: 'spike',
  p_value: 0.001,
  change_point_at: CHANGE_POINT_AT,
  ...overrides,
});

const map = ({
  detections = [detection()],
  knowledgeIndicators = [knowledgeIndicator()],
  features = [CHECKOUT_SERVICE],
  asOf = BUCKET_START + 5 * MINUTE,
}: {
  detections?: CaseDetection[];
  knowledgeIndicators?: QueryLink[];
  features?: Feature[];
  asOf?: number;
} = {}) =>
  detectionsToSignals({
    detections,
    knowledgeIndicators,
    features,
    spaceId: 'default',
    cpsEnabled: false,
    asOf,
  });

describe('detectionsToSignals', () => {
  it('maps a detection to a breached signal on its rule, service and change-point bucket', () => {
    const { signals, unmapped } = map();

    expect(unmapped).toEqual([]);
    expect(signals).toHaveLength(1);
    const [{ status, space_id: spaceId, data }] = signals;
    expect(status).toBe('breached');
    expect(spaceId).toBe('default');
    expect(data).toEqual(
      expect.objectContaining({
        rule_id: 'rule-1',
        source_id: 'source-1',
        entity: { type: 'service', name: 'checkout' },
        bucket_start: BUCKET_START,
        title: 'Checkout errors',
        value: 0.001,
        details: expect.objectContaining({
          check: 'change_point',
          change_point_type: 'spike',
          detection_id: 'detection-1',
          ki_id: 'checkout-errors',
          linked_feature_ids: ['checkout'],
        }),
      })
    );
    // The evidence reads the query's own lines, bounded to the bucket.
    expect(data.evidence_esql).toContain('service.name == "checkout"');
    expect(data.evidence_esql).toContain(new Date(BUCKET_START).toISOString());
    // The series counts the same query per minute from the hour before the change point through
    // the bucket, so the judge reads the level before the change.
    expect(data.evidence_series_esql).toContain('service.name == "checkout"');
    expect(data.evidence_series_esql).toContain(
      `BUCKET(@timestamp, 1 minutes, "${new Date(BUCKET_START - 60 * MINUTE).toISOString()}", "${new Date(
        data.bucket_end
      ).toISOString()}"`
    );
  });

  it.each([
    ['before the window ends', BUCKET_START - 30 * MINUTE, 5],
    ['inside the hour after the window', BUCKET_START + 25 * MINUTE, 25],
    ['in the middle of a minute, leaving the open minute out', BUCKET_START + 25.5 * MINUTE, 25],
    ['a day after the window, as a replay', BUCKET_START + 24 * 60 * MINUTE, 65],
  ])('ends the series at asOf, within the window and an hour past it: %s', (_, asOf, minutes) => {
    const {
      signals: [{ data }],
    } = map({ asOf });

    expect(data.evidence_series_esql).toContain(
      `"${new Date(BUCKET_START + minutes * MINUTE).toISOString()}"`
    );
  });

  it('plans the history over whole hours, up to 7 days, ending where the change hour starts', () => {
    const {
      signals: [{ data }],
    } = map({ detections: [detection({ change_point_at: '2026-11-13T10:37:00.000Z' })] });

    const changeHour = Date.parse('2026-11-13T10:00:00.000Z');
    expect(data.evidence_history_esql).toContain('service.name == "checkout"');
    expect(data.evidence_history_esql).toContain(
      `BUCKET(@timestamp, 60 minutes, "${new Date(changeHour - 7 * 24 * 60 * MINUTE).toISOString()}", "${new Date(changeHour).toISOString()}"`
    );
    // The data start is read from an hour earlier, whatever the indicator matches, so a source that
    // was already running keeps the first hour.
    expect(data.evidence_history_start_esql).toContain(
      `WHERE @timestamp >= "${new Date(changeHour - (7 * 24 + 1) * 60 * MINUTE).toISOString()}" AND @timestamp < "${new Date(changeHour).toISOString()}"`
    );
    expect(data.evidence_history_start_esql).not.toContain('service.name');
  });

  it.each([
    ['a critical rule, per minute', 85, 1],
    ['any other rule, per five minutes', 60, 5],
    ['an unscored rule, per five minutes', undefined, 5],
  ])('sizes the bucket as the scan read it: %s', (_, severityScore, minutes) => {
    const {
      signals: [{ data }],
    } = map({ knowledgeIndicators: [knowledgeIndicator({ severityScore })] });

    expect(data.bucket_end - data.bucket_start).toBe(minutes * MINUTE);
  });

  it('takes the detection severity over the query severity', () => {
    const {
      signals: [{ data }],
    } = map({
      detections: [detection({ severity_score: 90 })],
      knowledgeIndicators: [knowledgeIndicator({ severityScore: 40 })],
    });

    expect(data.bucket_end - data.bucket_start).toBe(MINUTE);
    expect(data.importance).toBe(90);
  });

  it('falls back to the source when the query links no single service', () => {
    const {
      signals: [{ data }],
    } = map({ features: [] });

    expect(data.entity).toEqual({ type: 'source', name: 'source-1' });
  });

  it.each([
    [
      'no query has its rule id',
      { detections: [detection({ rule_uuid: 'rule-gone' })] },
      'rule_not_found',
    ],
    [
      'the query of its rule id is not rule-backed',
      { knowledgeIndicators: [knowledgeIndicator({ ruleBacked: false })] },
      'rule_not_found',
    ],
    [
      'the rule of another source has its rule id',
      { detections: [detection({ source_id: 'source-2' })] },
      'rule_not_found',
    ],
    [
      'its change point names no bucket',
      { detections: [detection({ change_point_type: 'stationary', change_point_at: undefined })] },
      'no_change_point',
    ],
    [
      'its query is not filter-only',
      {
        knowledgeIndicators: [
          knowledgeIndicator({ esql: 'FROM logs | STATS c = COUNT(*) BY service.name' }),
        ],
      },
      'query_not_countable',
    ],
  ])('leaves a detection unmapped when %s', (_, input, reason) => {
    const { signals, unmapped } = map(input);

    expect(signals).toEqual([]);
    expect(unmapped).toEqual([expect.objectContaining({ detection_id: 'detection-1', reason })]);
  });

  it('says why a query that is not filter-only was not compiled', () => {
    const { unmapped } = map({
      knowledgeIndicators: [
        knowledgeIndicator({ esql: 'FROM logs | STATS c = COUNT(*) BY service.name' }),
      ],
    });

    expect(unmapped).toEqual([
      expect.objectContaining({
        reason: 'query_not_countable',
        note: expect.stringContaining('Known failures cannot count this knowledge indicator'),
      }),
    ]);
  });

  it('maps a signal without a series, and reports it, when the count query outgrows a signal', () => {
    // The evidence fits a signal; the count query, which adds its buckets, does not.
    const filler = 'x'.repeat(9_800);
    const { signals, seriesOmitted } = map({
      knowledgeIndicators: [
        knowledgeIndicator({
          esql: `FROM $.nightshift.sources.default.shop | WHERE service.name == "${filler}"`,
        }),
      ],
    });

    expect(signals).toHaveLength(1);
    expect(signals[0].data.evidence_esql).toContain(filler);
    expect(signals[0].data).not.toHaveProperty('evidence_series_esql');
    expect(signals[0].data).not.toHaveProperty('evidence_history_esql');
    expect(signals[0].data).not.toHaveProperty('evidence_history_start_esql');
    expect(seriesOmitted).toEqual(['detection-1']);
  });

  it('reports no omitted series when every detection maps with one', () => {
    expect(map().seriesOmitted).toEqual([]);
  });

  it('keeps one series per query, whichever detection of it arrives', () => {
    const { signals } = map({
      detections: [
        detection(),
        detection({ detection_id: 'detection-2', change_point_at: '2026-11-13T10:30:00.000Z' }),
      ],
    });

    expect(signals.map(({ group_hash: groupHash }) => groupHash)).toEqual([
      signals[0].group_hash,
      signals[0].group_hash,
    ]);
  });
});
