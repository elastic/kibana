/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import { ALERT_EVENTS_MAPPINGS } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { MAD_SCALE } from '../../../../utils/stats_utils';
import { ManagedRuleReader } from '../../../rules/managed_rule_reader';
import { KNOWN_FAILURES_SETTINGS, RULE_RUN_SOURCE } from '../constants';
import { measureStoredSeries } from '../series_statistics';
import { compileStoredSeriesCommands, decodeStoredSeries } from '../stored_series';
import { MINUTE_MS } from '../../../../../common/time';

const SERIES = 'series-under-test';
/** The tick's window ends here, so the stored series covers the six hours before it. */
const END = Date.UTC(2026, 11, 14, 12, 0);
const START = END - KNOWN_FAILURES_SETTINGS.window_minutes * MINUTE_MS;
const WINDOW_FROM = END - KNOWN_FAILURES_SETTINGS.rule_every_minutes * MINUTE_MS;
const REFERENCE_INDEX = 'known-failures-reference-counts';

/**
 * A noisy count for each minute of the window, oldest first: a level of about 30, a step to about
 * 70 two hours before the end, and a spike inside the hour the normal level comes from, so the
 * spike-free mean differs from the plain one.
 */
const COUNTS = Array.from({ length: KNOWN_FAILURES_SETTINGS.window_minutes }, (_, index) => {
  const wobble = ((index * 37) % 23) - 11;
  if (index === 320) {
    return 400;
  }
  return (index >= 240 ? 70 : 30) + wobble;
});
const minuteOf = (index: number) => START + index * MINUTE_MS;

/**
 * The documents rule runs every five minutes would store: seven minutes each, so neighbouring runs
 * share two. One copy of a shared minute holds one match less, as a run that read it before its
 * last documents arrived; which copy is the newer one alternates, so the merge cannot rely on the
 * order of writes.
 */
function createRunDocuments() {
  const { newest_minutes: newest, rule_every_minutes: every } = KNOWN_FAILURES_SETTINGS;
  return Array.from({ length: COUNTS.length / every }, (_, run) => {
    const last = (run + 1) * every - 1;
    const indexes = Array.from(
      { length: newest },
      (__, offset) => last - newest + 1 + offset
    ).filter((index) => index >= 0);
    const isShared = (index: number) => index > last - newest + every || index <= last - every;
    const undercount = run % 2 === 0;
    return {
      '@timestamp': new Date(minuteOf(last) + 2 * MINUTE_MS).toISOString(),
      scheduled_timestamp: new Date(minuteOf(last) + 2 * MINUTE_MS).toISOString(),
      type: 'signal',
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      source: RULE_RUN_SOURCE,
      data: {
        series: SERIES,
        newest_minute_counts: indexes.map((index) => {
          const recount = isShared(index) && undercount ? COUNTS[index] - 1 : COUNTS[index];
          return `${new Date(minuteOf(index)).toISOString()}=${recount}`;
        }),
      },
    };
  });
}

// Runs against the real `.rule-events` mapping, where `data` is `flattened`.
describe('stored Known failures series', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: jest.setTimeout,
      // CHANGE_POINT needs a platinum license; the trial includes it.
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.putIndexTemplate({
      name: ALERT_EVENTS_DATA_STREAM,
      index_patterns: [ALERT_EVENTS_DATA_STREAM],
      data_stream: { hidden: true },
      template: { mappings: ALERT_EVENTS_MAPPINGS },
    });
    await esClient.indices.createDataStream({ name: ALERT_EVENTS_DATA_STREAM });

    const runs = createRunDocuments();
    // Another series and another space, which the read must keep apart.
    const others = [
      { ...runs[runs.length - 1], data: { ...runs[runs.length - 1].data, series: 'other' } },
      { ...runs[runs.length - 1], space_id: 'other-space' },
    ];
    await esClient.bulk({
      operations: [...runs, ...others].flatMap((doc) => [
        { create: { _index: ALERT_EVENTS_DATA_STREAM } },
        doc,
      ]),
      refresh: true,
    });
    await esClient.bulk({
      operations: COUNTS.flatMap((count, index) => [
        { index: { _index: REFERENCE_INDEX } },
        { minute: minuteOf(index), count },
      ]),
      refresh: true,
    });
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  const readSeries = async () => {
    const reader = new ManagedRuleReader(
      {} as Pick<RulesClientApi, 'findRules'>,
      esClient,
      loggingSystemMock.createLogger(),
      'default'
    );
    const rows = await reader.queryRuleEvents({
      writers: [{ source: RULE_RUN_SOURCE, ruleIds: ['rule-1'] }],
      writtenFrom: START,
      commands: compileStoredSeriesCommands({ start: START, end: END }),
    });
    return rows.flatMap((row) => decodeStoredSeries({ row, start: START }) ?? []);
  };

  it('rebuilds each minute once, with its largest count, whatever the order runs stored it in', async () => {
    const series = await readSeries();

    expect(series.map(({ series: key }) => key).sort()).toEqual(['other', SERIES]);
    const stored = series.find(({ series: key }) => key === SERIES);
    expect([...(stored?.counts ?? [])].sort(([left], [right]) => left - right)).toEqual(
      COUNTS.map((count, index) => [minuteOf(index), count])
    );
    // The step two hours before the end, as `CHANGE_POINT` sees it in the rebuilt series.
    expect(stored?.levelChanges).toEqual([
      expect.objectContaining({ at: minuteOf(240), type: 'step_change' }),
    ]);
  });

  // The baseline and rise thresholds were tuned on Elasticsearch's own statistics; the generator's
  // must give the same numbers on the same counts.
  it('measures the levels Elasticsearch measures on the same counts', async () => {
    const stored = (await readSeries()).find(({ series: key }) => key === SERIES);
    const measured = stored && measureStoredSeries({ stored, windowFrom: WINDOW_FROM });
    const changeAt = measured?.change?.at ?? Number.NaN;

    const {
      newest_minutes: newest,
      rule_every_minutes: every,
      baseline_minutes: baselineMinutes,
      recent_minutes: recent,
      earlier_minutes: earlier,
      baseline: { mad_k: madK, min_delta: minDelta, trim_factor: trimFactor },
      confirmation: { within_minutes: confirmation },
    } = KNOWN_FAILURES_SETTINGS;
    const newestStart =
      Math.min(END - newest * MINUTE_MS, WINDOW_FROM - every * MINUTE_MS) -
      (confirmation - 1) * MINUTE_MS;
    const inBaseline = `minute >= ${newestStart - baselineMinutes * MINUTE_MS} AND minute < ${newestStart}`;
    const { columns, values } = await esClient.esql.query({
      query: [
        `FROM ${REFERENCE_INDEX}`,
        'EVAL minute = TO_LONG(minute)',
        `INLINE STATS baseline_median = MEDIAN(count) WHERE ${inBaseline}, baseline_mad = MEDIAN_ABSOLUTE_DEVIATION(count) WHERE ${inBaseline}`,
        `EVAL is_spike = count > baseline_median + ${trimFactor} * GREATEST(${madK} * ${MAD_SCALE} * baseline_mad, ${minDelta})`,
        [
          'STATS baseline_median = MAX(baseline_median)',
          'baseline_mad = MAX(baseline_mad)',
          `baseline_mean = AVG(count) WHERE ${inBaseline} AND NOT is_spike`,
          `baseline_std_dev = STD_DEV(count) WHERE ${inBaseline} AND NOT is_spike`,
          `before_median = MEDIAN(count) WHERE minute < ${changeAt}`,
          `before_minutes = COUNT(*) WHERE minute < ${changeAt}`,
          `after_median = MEDIAN(count) WHERE minute >= ${changeAt}`,
          `recent_median = MEDIAN(count) WHERE minute >= ${END - recent * MINUTE_MS}`,
          `earlier_median = MEDIAN(count) WHERE minute < ${START + earlier * MINUTE_MS}`,
        ].join(', '),
      ].join('\n| '),
    });
    const reference = Object.fromEntries(
      columns.map(({ name }, index) => [name, values[0][index]])
    );

    expect(measured).toEqual({
      minutes: COUNTS.slice(-(END - newestStart) / MINUTE_MS).map((count, index) => ({
        minute: newestStart + index * MINUTE_MS,
        count,
      })),
      baseline: {
        median: reference.baseline_median,
        mad: reference.baseline_mad,
        mean: expect.closeTo(reference.baseline_mean as number, 9),
        std_dev: expect.closeTo(reference.baseline_std_dev as number, 9),
      },
      change: {
        at: minuteOf(240),
        type: 'step_change',
        pvalue: expect.any(Number),
        before_median: reference.before_median,
        before_minutes: reference.before_minutes,
        after_median: reference.after_median,
      },
      recent_median: reference.recent_median,
      earlier_median: reference.earlier_median,
    });
  });
});
