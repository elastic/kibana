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
import { ManagedRuleReader } from '../../../rules/managed_rule_reader';
import {
  compileEvidenceQuery,
  compileKnownFailureQuery,
  getKnownFailureSeriesKey,
} from '../compile_known_failure_query';
import type { GeneratorContext } from '../../types';
import { fillSeries, findMissingRange } from '../backfill_series';
import {
  KNOWN_FAILURES_COUNTS_SOURCE,
  KNOWN_FAILURES_SETTINGS,
  RULE_RUN_SOURCE,
} from '../constants';
import { measureStoredSeries } from '../series_statistics';
import { compileStoredSeriesCommands, decodeStoredSeries } from '../stored_series';
import { MINUTE_MS } from '../../../../../common/time';

/** Minutes of history seeded before now; more than the window, so the window starts full. */
const SEEDED_MINUTES = 400;
/** Minutes seeded after now, so a minute that closes while the test runs does not read as a dip. */
const FUTURE_MINUTES = 15;
const BASE = 'base';
const HIGH = 'high';

type Level = typeof BASE | typeof HIGH | number;

/**
 * Per-minute shape of each scenario, by how many minutes ago the minute starts: 1 is the last
 * closed minute, left out by the end margin, so 2 is the newest minute the rule counts. `base` is
 * about 2 matches a minute, `high` about 25.
 */
const SCENARIOS: Record<string, (minutesAgo: number) => Level> = {
  quiet: () => 0,
  // A minute with only non-matching lines just before the spike, so the evidence shows a true 0.
  spike: (minutesAgo) => {
    if (minutesAgo === 4) {
      return 0;
    }
    return minutesAgo === 3 ? 80 : BASE;
  },
  // A spike inside the hour the normal level is measured over, as an incident an hour ago leaves.
  spike_in_baseline: (minutesAgo) => (minutesAgo === 40 ? 48 : BASE),
  step_up: (minutesAgo) => (minutesAgo <= 20 ? HIGH : BASE),
  // The same step up, counted by the backfill instead of rule runs.
  step_up_filled: (minutesAgo) => (minutesAgo <= 20 ? HIGH : BASE),
  // A one-minute spike after a step up, so the spike is the newest change `CHANGE_POINT` marks.
  step_then_spike: (minutesAgo) => {
    if (minutesAgo === 6) {
      return 80;
    }
    return minutesAgo <= 60 ? HIGH : BASE;
  },
};

/** A deterministic wobble of one around the level, so medians are stable and the series is not flat. */
const toCount = ({ level, minutesAgo }: { level: Level; minutesAgo: number }): number => {
  const wobble = (((minutesAgo % 3) + 3) % 3) - 1;
  if (level === BASE) {
    return 2 + wobble;
  }
  if (level === HIGH) {
    return 25 + wobble;
  }
  return level;
};

const getIndex = (scenario: string) => `known-failures-${scenario.replace(/_/g, '-')}`;

async function seedScenario({
  esClient,
  scenario,
  shape,
  nowMinute,
}: {
  esClient: ElasticsearchClient;
  scenario: string;
  shape: (minutesAgo: number) => Level;
  nowMinute: number;
}): Promise<void> {
  const index = getIndex(scenario);
  await esClient.indices.create({
    index,
    mappings: {
      properties: {
        '@timestamp': { type: 'date' },
        message: { type: 'text' },
        'log.level': { type: 'keyword' },
      },
    },
  });

  const documents = Array.from({ length: SEEDED_MINUTES + FUTURE_MINUTES + 1 }, (_, offset) => {
    const minutesAgo = SEEDED_MINUTES - offset;
    const minuteStart = nowMinute - minutesAgo * MINUTE_MS;
    const count = toCount({ level: shape(minutesAgo), minutesAgo });
    const matches = Array.from({ length: count }, (__, position) => ({
      '@timestamp': new Date(minuteStart + Math.floor(((position + 0.5) / count) * MINUTE_MS)),
      message: `upstream request timeout after 30s (${position})`,
      'log.level': 'error',
    }));
    // Matches the text but not the level, so it proves the knowledge indicator's filter applies.
    const noise = {
      '@timestamp': new Date(minuteStart),
      message: 'timeout set',
      'log.level': 'info',
    };
    return [...matches, noise];
  }).flat();

  await esClient.bulk({
    refresh: 'wait_for',
    operations: documents.flatMap((document) => [{ index: { _index: index } }, document]),
  });
}

const getEsql = (scenario: string) =>
  `FROM ${getIndex(scenario)} | WHERE log.level == "error" AND message : "timeout"`;

/** The rule query of a scenario, run as of `at` (epoch milliseconds), or as of now. */
const runCompiledQuery = async (esClient: ElasticsearchClient, scenario: string, at?: number) => {
  const query = compileKnownFailureQuery({
    knowledgeIndicatorId: 'checkout-timeouts',
    esql: getEsql(scenario),
    cpsEnabled: false,
  });
  const { columns, values } = await esClient.esql.query({
    query:
      at === undefined
        ? query
        : query.replaceAll('NOW()', `TO_DATETIME("${new Date(at).toISOString()}")`),
  });

  return values.map((row) =>
    Object.fromEntries(columns.map(({ name }, index) => [name, row[index]]))
  );
};

/** The counts of `newest_minute_counts`, in the order the rule returned them. */
const getCounts = (newestMinuteCounts: unknown): number[] =>
  ([newestMinuteCounts].flat() as string[]).map((minute) => Number(minute.split('=')[1]));

const MINUTES = KNOWN_FAILURES_SETTINGS.window_minutes;
const EVERY = KNOWN_FAILURES_SETTINGS.rule_every_minutes;

/**
 * What the generator measures of a scenario after six hours of rule runs: each run's row is stored
 * in `.rule-events` as Alerting v2 stores it, then the engine read rebuilds the series and the
 * generator's statistics measure it, as of the last run.
 */
const measureAfterRuns = async ({
  esClient,
  scenario,
  end,
}: {
  esClient: ElasticsearchClient;
  scenario: string;
  /** The last run, on a minute boundary. */
  end: number;
}) => {
  const start = end - MINUTES * MINUTE_MS;
  const runEnds = Array.from(
    { length: MINUTES / EVERY + 1 },
    (_, index) => start + index * EVERY * MINUTE_MS
  );
  const rows = await Promise.all(
    runEnds.map(async (at) => ({ at, row: (await runCompiledQuery(esClient, scenario, at))[0] }))
  );
  await esClient.bulk({
    refresh: true,
    operations: rows.flatMap(({ at, row }) => [
      { create: { _index: ALERT_EVENTS_DATA_STREAM } },
      {
        '@timestamp': new Date(at).toISOString(),
        scheduled_timestamp: new Date(at).toISOString(),
        type: 'signal',
        space_id: 'default',
        rule: { id: `rule-${scenario}`, version: 1 },
        source: RULE_RUN_SOURCE,
        data: row,
      },
    ]),
  });

  return readMeasurement({ esClient, scenario, end });
};

/** What the generator measures of a scenario's stored series, as of `end`. */
const readMeasurement = async ({
  esClient,
  scenario,
  end,
}: {
  esClient: ElasticsearchClient;
  scenario: string;
  end: number;
}) => {
  const start = end - MINUTES * MINUTE_MS;
  const reader = new ManagedRuleReader(
    {} as Pick<RulesClientApi, 'findRules'>,
    esClient,
    loggingSystemMock.createLogger(),
    'default'
  );
  const series = getKnownFailureSeriesKey({ esql: getEsql(scenario), cpsEnabled: false });
  const stored = (
    await reader.queryRuleEvents({
      writers: [
        { source: RULE_RUN_SOURCE, ruleIds: [`rule-${scenario}`] },
        { source: KNOWN_FAILURES_COUNTS_SOURCE },
      ],
      writtenFrom: start,
      commands: compileStoredSeriesCommands({ start, end }),
    })
  )
    .flatMap((row) => decodeStoredSeries({ row, start }) ?? [])
    .find((one) => one.series === series);
  return stored && measureStoredSeries({ stored, windowFrom: end - EVERY * MINUTE_MS });
};

// The rule's counts are the measurement every Known failures signal is judged on, and the stored
// series is what the generator measures: a wrong count, a missing row or a level read over the
// wrong minutes misjudges every indicator. This runs both against real Elasticsearch. The
// assertions hold if a minute boundary passes while the test runs.
describe('compileKnownFailureQuery against Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let nowMinute: number;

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

    nowMinute = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
    await Promise.all(
      Object.entries(SCENARIOS).map(([scenario, shape]) =>
        seedScenario({ esClient, scenario, shape, nowMinute })
      )
    );
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  it('returns one row of zeros over the closed minutes, with the series key', async () => {
    const rows = await runCompiledQuery(esClient, 'quiet');

    expect(rows).toHaveLength(1);
    const [{ newest_minute_counts: counts, series }] = rows;
    expect(getCounts(counts)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(series).toBe(getKnownFailureSeriesKey({ esql: getEsql('quiet'), cpsEnabled: false }));
    // The minutes below the one still open, oldest first.
    const minutes = ([counts].flat() as string[]).map((minute) => Date.parse(minute.split('=')[0]));
    expect(minutes).toEqual(minutes.map((_, index) => minutes[0] + index * MINUTE_MS));
    expect(minutes[minutes.length - 1]).toBeGreaterThanOrEqual(nowMinute - MINUTE_MS);
  });

  it('counts a spike among the closed minutes', async () => {
    const [row] = await runCompiledQuery(esClient, 'spike', nowMinute);

    expect(getCounts(row.newest_minute_counts)).toEqual([1, 3, 0, 80, 3, 2]);
  });

  // A KEEP too long for a signal swaps the lines for counts; a breach whose evidence fails to run
  // or miscounts gives the judge nothing to read.
  it('counts the matches per minute when the indicator’s KEEP is too long for the evidence', async () => {
    const keep = `KEEP ${Array.from({ length: 2_000 }, (_, index) => `field_${index}`).join(', ')}`;
    const spikeMinute = nowMinute - 3 * MINUTE_MS;
    const query = compileEvidenceQuery({
      esql: `${getEsql('spike')} | ${keep}`,
      from: spikeMinute - MINUTE_MS,
      to: spikeMinute + 2 * MINUTE_MS,
      cpsEnabled: false,
    });

    const { columns, values } = await esClient.esql.query({ query });

    expect(columns.map(({ name }) => name)).toEqual(['matches', 'period']);
    // Newest minute first. The empty minute as 0, not left out; 3 is the base level's wobble two
    // minutes ago.
    expect(values).toEqual([
      [3, new Date(spikeMinute + MINUTE_MS).toISOString()],
      [80, new Date(spikeMinute).toISOString()],
      [0, new Date(spikeMinute - MINUTE_MS).toISOString()],
    ]);
  });

  it('measures a spike among the newest minutes against the hour before them, as no change', async () => {
    const measured = await measureAfterRuns({ esClient, scenario: 'spike', end: nowMinute });

    expect(measured?.minutes.map(({ count }) => count)).toContain(80);
    // The wobble of one around 2, over every minute of the hour, empty or not. A spike is the
    // baseline check's to judge, not a change of level.
    expect(measured).toEqual(
      expect.objectContaining({ baseline: expect.objectContaining({ median: 2, mad: 1 }) })
    );
    expect(measured?.change).toBeUndefined();
  });

  it('measures the latest change point with the levels before and after it', async () => {
    const measured = await measureAfterRuns({ esClient, scenario: 'step_up', end: nowMinute });

    expect(measured).toEqual(
      expect.objectContaining({
        change: expect.objectContaining({
          type: 'step_change',
          before_median: 2,
          after_median: 25,
        }),
        recent_median: 25,
        earlier_median: 2,
      })
    );
    expect(measured?.change?.before_minutes).toBeGreaterThan(300);
  });

  // Live, one minute of 48 against a normal of 2 raised the threshold from 7 to 21 for the hour
  // after it, and a burst of 11 went unreported.
  it('leaves a spike out of the mean and spread of the hour it measures the normal level over', async () => {
    const measured = await measureAfterRuns({
      esClient,
      scenario: 'spike_in_baseline',
      end: nowMinute,
    });

    // The wobble of one around 2, as if the spike were not there.
    expect(measured?.baseline.mean).toBeCloseTo(2, 0);
    expect(measured?.baseline.std_dev).toBeLessThan(1);
    expect(measured?.baseline).toEqual(expect.objectContaining({ median: 2, mad: 1 }));
  });

  // A new series is counted by the generator, not its rule: counts stored in a shape the engine
  // read does not rebuild would leave a new indicator warming up for good.
  it('measures a series the backfill counted as it measures one the rule runs counted', async () => {
    const scenario = 'step_up_filled';
    const esql = getEsql(scenario);
    const series = getKnownFailureSeriesKey({ esql, cpsEnabled: false });
    const range = findMissingRange({ start: nowMinute - MINUTES * MINUTE_MS, end: nowMinute });
    const notes: string[] = [];

    await fillSeries({
      context: {
        esClient,
        cpsEnabled: false,
        abortSignal: new AbortController().signal,
        logger: loggingSystemMock.createLogger(),
        // The document `createSignalEvent` stores.
        ruleEvents: {
          write: async ({ source, timestamp, data }: Record<string, unknown>) => {
            await esClient.index({
              index: ALERT_EVENTS_DATA_STREAM,
              op_type: 'create',
              refresh: true,
              document: {
                '@timestamp': timestamp,
                scheduled_timestamp: timestamp,
                group_hash: series,
                type: 'signal',
                status: 'breached',
                space_id: 'default',
                source,
                data,
              },
            });
          },
        },
      } as unknown as GeneratorContext,
      toFill: range ? [{ series, esql, ...range }] : [],
      notes,
    });

    expect(notes).toEqual([]);
    expect(await readMeasurement({ esClient, scenario, end: nowMinute })).toEqual(
      expect.objectContaining({
        change: expect.objectContaining({
          type: 'step_change',
          before_median: 2,
          after_median: 25,
        }),
        recent_median: 25,
        earlier_median: 2,
      })
    );
  });

  it('keeps measuring a step up after a later one-minute spike', async () => {
    const measured = await measureAfterRuns({
      esClient,
      scenario: 'step_then_spike',
      end: nowMinute,
    });

    expect(measured?.change).toEqual(
      expect.objectContaining({ type: 'step_change', before_median: 2, after_median: 25 })
    );
  });
});
