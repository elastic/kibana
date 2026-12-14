/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { QueryLink } from '@kbn/significant-events-schema';
import { MAX_ROWS } from '../../rules/managed_rule_reader';
import { getSeriesKey } from '../series_key';
import type { DetectionSignalReading, GeneratorContext } from '../types';
import { getKnownFailureSeriesKey } from './compile_known_failure_query';
import { getKnownFailureRuleId } from './known_failure_rule';
import { KnownFailuresGenerator } from './known_failures_generator';

const MINUTE_MS = 60_000;
const WINDOW = { from: Date.UTC(2026, 10, 20, 10, 0), to: Date.UTC(2026, 10, 20, 10, 5) };
/** Where the stored series read starts: six hours before the window ends. */
const START = WINDOW.to - 360 * MINUTE_MS;

const createQuery = (
  id: string,
  esql: string,
  { severityScore = 70, isRuleBacked = false } = {}
): QueryLink => ({
  query: {
    id,
    title: id,
    description: id,
    esql: { query: esql },
    type: 'match',
    features: [{ id: 'checkout' }],
    severity_score: severityScore,
  },
  source_id: 'source-1',
  rule_backed: isRuleBacked,
  rule_id: `rule-${id}`,
});

const WATCHED = createQuery('watched', 'FROM logs | WHERE message : "timeout"');
const SERIES = getKnownFailureSeriesKey({ esql: WATCHED.query.esql.query, cpsEnabled: false });
const CREATED_AT = new Date(WINDOW.from - 60 * MINUTE_MS).toISOString();
const RULE_ID = getKnownFailureRuleId({ spaceId: 'default', query: WATCHED, cpsEnabled: false });

/**
 * The row the stored series read returns for the watched indicator: `countAt` gives each minute's
 * count by its start in minutes from the window start, `undefined` for a minute no document counted.
 * The series runs from `from` to `end`, both in minutes from the window start.
 */
const createSeries = ({
  countAt = () => 2,
  from = (START - WINDOW.from) / MINUTE_MS,
  end = 5,
  changes = [],
}: {
  countAt?: (minute: number) => number | undefined;
  from?: number;
  end?: number;
  changes?: number[];
} = {}): Record<string, unknown> => ({
  series: SERIES,
  minute_counts: Array.from({ length: end - from }, (_, index) => from + index).flatMap(
    (minute) => {
      const count = countAt(minute);
      const offset = (WINDOW.from + minute * MINUTE_MS - START) / MINUTE_MS;
      return count === undefined ? [] : [`${offset}=${count}`];
    }
  ),
  level_changes: changes.map(
    (minute) => `${(WINDOW.from + minute * MINUTE_MS - START) / MINUTE_MS}=step_change=1.0E-20`
  ),
});

/** About 5 a minute until an hour before the window, about 10 from then on: a lasting rise. */
const STEP_AT = -60;
const stepUp = (minute: number) => (minute < STEP_AT ? 5 : 10);

/** The source's data has begun long before the window unless a test says otherwise. */
const LONG_AGO = new Date(WINDOW.from - 24 * 60 * MINUTE_MS).toISOString();

const createContext = ({
  series,
  history = [],
  readDataStart = async () => ({ values: [[LONG_AGO]] }),
}: {
  series: Array<Record<string, unknown>>;
  history?: DetectionSignalReading[];
  /** Answers the query for the first line of the indicator's index. */
  readDataStart?: () => Promise<{ values: unknown[][] }>;
}): GeneratorContext =>
  ({
    spaceId: 'default',
    window: WINDOW,
    sources: [{ id: 'source-1', title: 'Checkout logs', enabled: true }],
    cpsEnabled: false,
    logger: loggingSystemMock.createLogger(),
    abortSignal: new AbortController().signal,
    esClient: { esql: { query: readDataStart } },
    knowledge: {
      listQueries: async () => [WATCHED],
      listFeatures: async () => [
        {
          id: 'checkout',
          source_id: 'source-1',
          type: 'entity',
          subtype: 'service',
          properties: { name: 'checkout-service' },
        },
      ],
    },
    rules: {
      listManaged: async () => [{ id: RULE_ID, enabled: true, created_at: CREATED_AT }],
      queryRuleEvents: async () => series,
    },
    // Filtered by series and time like the store, so a test sees what a too-narrow lookback would
    // miss. A reading without a fingerprint belongs to the unusual minutes' series.
    history: {
      readHistory: async ({
        series: historySeries,
        from,
        to,
      }: {
        series: Array<{ fingerprint: string; source_id: string }>;
        from: number;
        to: number;
      }) =>
        new Map(
          historySeries.map((one) => [
            getSeriesKey(one),
            history.filter(
              ({ fingerprint = 'known_failures:watched', bucket_start: bucketStart }) =>
                fingerprint === one.fingerprint && bucketStart >= from && bucketStart < to
            ),
          ])
        ),
    },
  }) as unknown as GeneratorContext;

/** A minute of 40 among minutes of 2. */
const spikeAt = (spikeMinute: number) => (minute: number) => (minute === spikeMinute ? 40 : 2);

describe('KnownFailuresGenerator', () => {
  // A wrong series key reads another indicator's counts, or none.
  it('measures the enabled rules that watch a current knowledge indicator, and notes the silent ones', async () => {
    const offRule = createQuery('off', 'FROM logs | WHERE message : "refused"');
    // Scored down since the last reconcile: its rule is still on until the next one deletes it.
    const downgraded = createQuery('downgraded', 'FROM logs | WHERE message : "reset"', {
      severityScore: 40,
    });
    // Promoted by hand in significant events, whatever its score.
    const promoted = createQuery('promoted', 'FROM logs | WHERE message : "denied"', {
      severityScore: 40,
      isRuleBacked: true,
    });
    const getId = (query: QueryLink) =>
      getKnownFailureRuleId({ spaceId: 'default', query, cpsEnabled: false });
    const queryRuleEvents = jest.fn().mockResolvedValue([createSeries({ countAt: spikeAt(2) })]);

    const result = await new KnownFailuresGenerator().generate({
      ...createContext({ series: [] }),
      knowledge: {
        ...createContext({ series: [] }).knowledge,
        listQueries: async () => [WATCHED, offRule, downgraded, promoted],
      },
      rules: {
        listManaged: async () => [
          { id: getId(WATCHED), enabled: true, created_at: CREATED_AT },
          { id: getId(offRule), enabled: false, created_at: CREATED_AT },
          { id: getId(downgraded), enabled: true, created_at: CREATED_AT },
          { id: getId(promoted), enabled: true, created_at: CREATED_AT },
          // The rule of a knowledge indicator deleted since: nothing to describe its counts.
          { id: 'orphan', enabled: true, created_at: CREATED_AT },
        ],
        queryRuleEvents,
      },
    } as unknown as GeneratorContext);

    // One read for the whole space, from where the oldest window minute can have been written.
    expect(queryRuleEvents).toHaveBeenCalledTimes(1);
    expect(queryRuleEvents).toHaveBeenCalledWith(
      expect.objectContaining({ sources: ['internal'], writtenFrom: START })
    );
    expect(result.readings).toEqual([
      expect.objectContaining({ rule_id: RULE_ID, bucket_start: WINDOW.from + 2 * MINUTE_MS }),
    ]);
    // A rule that stored nothing did not run, and a disabled rule watches nothing: silence must not
    // read as a quiet indicator.
    expect(result.notes).toEqual([
      expect.stringMatching(/\[off\] has a disabled Known failures rule/),
      expect.stringMatching(/of knowledge indicator \[promoted\] stored no count/),
    ]);
  });

  // The rule may have failed to be created, as it did live for lack of an API key grant.
  it('notes a countable knowledge indicator that has no rule', async () => {
    const result = await new KnownFailuresGenerator().generate({
      ...createContext({ series: [] }),
      rules: { listManaged: async () => [], queryRuleEvents: async () => [] },
    } as unknown as GeneratorContext);

    expect(result.notes).toEqual([
      expect.stringMatching(/\[watched\] has no Known failures rule, so it is not watched/),
    ]);
  });

  it('reports a spike and a lasting rise once each, about the service the indicator watches', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [
          createSeries({
            countAt: (minute) => (minute === 4 ? 40 : stepUp(minute)),
            changes: [STEP_AT],
          }),
        ],
      })
    );

    expect(result.readings).toEqual([
      expect.objectContaining({
        fingerprint: 'known_failures:watched',
        rule_id: RULE_ID,
        entity: { type: 'service', name: 'checkout-service' },
        bucket_start: WINDOW.from + 4 * MINUTE_MS,
        value: 40,
        details: expect.objectContaining({ check: 'unusual_minute' }),
      }),
      expect.objectContaining({
        fingerprint: 'known_failures_rise:watched',
        bucket_start: WINDOW.from + 4 * MINUTE_MS,
        value: 10,
        details: expect.objectContaining({
          check: 'lasting_rise',
          rise: 5,
          source_title: 'Checkout logs',
        }),
      }),
    ]);
    expect(result.notes).toEqual([]);
  });

  // The entity has the source as a fallback, so a feature read problem must not block the space.
  it('reports the source as entity and notes it when the entity features cannot be read', async () => {
    const context = createContext({ series: [createSeries({ countAt: spikeAt(2) })] });
    const listFeatures = jest.fn().mockRejectedValue(new Error('features index unavailable'));

    const result = await new KnownFailuresGenerator().generate({
      ...context,
      knowledge: { ...context.knowledge, listFeatures },
    });

    expect(result.readings).toEqual([
      expect.objectContaining({ value: 40, entity: { type: 'source', name: 'source-1' } }),
    ]);
    expect(result.notes).toEqual([expect.stringMatching(/could not read the entity features/)]);
    // Notes reach readers without Elasticsearch privileges, so the raw error stays in the log.
    expect(result.notes.join()).not.toMatch(/features index unavailable/);
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('features index unavailable')
    );
  });

  it('fails the window when the entity features cannot be read because the tick was cancelled', async () => {
    const context = createContext({ series: [createSeries({ countAt: spikeAt(2) })] });
    const listFeatures = jest.fn().mockRejectedValue(new Error('aborted'));

    await expect(
      new KnownFailuresGenerator().generate({
        ...context,
        abortSignal: AbortSignal.abort(),
        knowledge: { ...context.knowledge, listFeatures },
      } as unknown as GeneratorContext)
    ).rejects.toThrow('aborted');
  });

  // One series per check: the store keeps one reading per series and minute, so in one series the
  // second reading on a minute would replace the first.
  it('reports a spike and a rise on the same minute, each in its own series', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [
          createSeries({
            countAt: (minute) => (minute === 4 ? 40 : stepUp(minute)),
            changes: [STEP_AT],
          }),
        ],
      })
    );

    expect(result.readings).toEqual([
      expect.objectContaining({
        fingerprint: 'known_failures:watched',
        bucket_start: WINDOW.from + 4 * MINUTE_MS,
      }),
      expect.objectContaining({
        fingerprint: 'known_failures_rise:watched',
        bucket_start: WINDOW.from + 4 * MINUTE_MS,
      }),
    ]);
  });

  // The series is read once a tick: a tick that comes late must judge every minute stored since
  // the previous one, not only the newest seven.
  it('judges every minute of a wider window', async () => {
    const result = await new KnownFailuresGenerator().generate({
      ...createContext({ series: [createSeries({ countAt: spikeAt(-10) })] }),
      window: { from: WINDOW.from - 15 * MINUTE_MS, to: WINDOW.to },
    } as unknown as GeneratorContext);

    expect(result.readings).toEqual([
      expect.objectContaining({ bucket_start: WINDOW.from - 10 * MINUTE_MS, value: 40 }),
    ]);
  });

  // Minutes the rule missed are absent from the series, not zero: zeros in the normal hour would
  // drag its level down and make the usual count look unusual.
  it('measures a series with a gap on the minutes it stored', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [
          createSeries({ countAt: (minute) => (minute >= -50 && minute < -20 ? undefined : 10) }),
        ],
      })
    );

    expect(result.readings).toEqual([]);
    expect(result.notes).toEqual([]);
  });

  // A series that begins inside its window has no normal level or change point yet.
  it('notes a series that does not reach back to its window start, and judges nothing of it', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({ series: [createSeries({ countAt: spikeAt(2), from: -90 })] })
    );

    expect(result.readings).toEqual([]);
    expect(result.notes).toEqual([
      expect.stringMatching(/1 knowledge indicator\(s\) warming up.*watched/),
    ]);
  });

  it('notes a series whose rule stopped storing counts, and judges nothing of it', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({ series: [createSeries({ countAt: spikeAt(-20), end: -15 })] })
    );

    expect(result.readings).toEqual([]);
    expect(result.notes).toEqual([
      expect.stringMatching(/of knowledge indicator \[watched\] stored no count since/),
    ]);
  });

  // Minutes before the source's data count as zero matches: its first data would read as a failure.
  it('reports nothing measured against minutes from before the source’s data', async () => {
    const readDataStart = jest
      .fn()
      .mockResolvedValue({ values: [[new Date(WINDOW.from - 30 * MINUTE_MS).toISOString()]] });

    const result = await new KnownFailuresGenerator().generate(
      createContext({ series: [createSeries({ countAt: spikeAt(2) })], readDataStart })
    );

    expect(result.readings).toEqual([]);
    // A source back from a long silence reads the same as a new one, so the drop must show.
    expect(result.notes).toEqual([
      expect.stringMatching(/dropped 1 finding\(s\) of knowledge indicator \[watched\]/),
    ]);
    // An hour before the series' six-hour window, which ends after its newest minute: a sparse
    // index with no line in the window's first minute still had data when the window began.
    const lookupFrom = new Date(WINDOW.to - (360 + 60) * MINUTE_MS).toISOString();
    expect(readDataStart).toHaveBeenCalledWith(
      {
        query: `FROM logs\n| WHERE @timestamp >= "${lookupFrom}"\n| SORT @timestamp\n| LIMIT 1\n| KEEP @timestamp`,
        allow_partial_results: false,
      },
      expect.anything()
    );
  });

  // Fail open: a missed failure costs more than a source warming up reported once.
  it('reports what it found, with a note, when it cannot tell when the source’s data begins', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [createSeries({ countAt: spikeAt(2) })],
        readDataStart: async () => {
          throw new Error('index_not_found_exception');
        },
      })
    );

    expect(result.readings).toEqual([expect.objectContaining({ value: 40 })]);
    expect(result.notes).toEqual([expect.stringMatching(/could not tell when the data .* begins/)]);
    expect(result.notes.join()).not.toContain('index_not_found_exception');
  });

  // Indicators with one filter share a series and the lookup's rejected promise: one failure, one
  // warning, and both are judged.
  it('judges indicators that share a filter on their one series, and logs a failed lookup once', async () => {
    const twin = createQuery('twin', WATCHED.query.esql.query);
    const twinRuleId = getKnownFailureRuleId({
      spaceId: 'default',
      query: twin,
      cpsEnabled: false,
    });
    // A multiline error, as ES|QL answers with a root causes block.
    const readDataStart = jest
      .fn()
      .mockRejectedValue(new Error('index_not_found_exception\nRoot causes:\n  logs-*'));
    const base = createContext({ series: [createSeries({ countAt: spikeAt(2) })], readDataStart });

    const result = await new KnownFailuresGenerator().generate({
      ...base,
      knowledge: { ...base.knowledge, listQueries: async () => [WATCHED, twin] },
      rules: {
        ...base.rules,
        listManaged: async () => [
          { id: RULE_ID, enabled: true, created_at: CREATED_AT },
          { id: twinRuleId, enabled: true, created_at: CREATED_AT },
        ],
      },
    } as unknown as GeneratorContext);

    expect(result.readings).toEqual([
      expect.objectContaining({ fingerprint: 'known_failures:watched', rule_id: RULE_ID }),
      expect.objectContaining({ fingerprint: 'known_failures:twin', rule_id: twinRuleId }),
    ]);
    expect(readDataStart).toHaveBeenCalledTimes(1);
    expect(base.logger.warn).toHaveBeenCalledTimes(1);
    expect(base.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('index_not_found_exception')
    );
    // One line, so a log collector doesn't split the query from the warning.
    expect(base.logger.warn).toHaveBeenCalledWith(expect.not.stringContaining('\n'));
    expect(result.notes).toEqual([
      expect.stringMatching(/\[watched\].*see the Kibana server log/),
      expect.stringMatching(/\[twin\].*see the Kibana server log/),
    ]);
    expect(result.notes.join()).not.toContain('index_not_found_exception');
  });

  it('does not log a data start lookup that failed because the tick was cancelled', async () => {
    const base = createContext({
      series: [createSeries({ countAt: spikeAt(2) })],
      readDataStart: async () => {
        throw new Error('aborted');
      },
    });

    await new KnownFailuresGenerator().generate({
      ...base,
      abortSignal: AbortSignal.abort(),
    } as unknown as GeneratorContext);

    expect(base.logger.warn).not.toHaveBeenCalled();
  });

  it('reports what it found, with a note, when the data start lookup finds no data', async () => {
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [createSeries({ countAt: spikeAt(2) })],
        readDataStart: async () => ({ values: [] }),
      })
    );

    expect(result.readings).toEqual([expect.objectContaining({ value: 40 })]);
    expect(result.notes).toEqual([expect.stringMatching(/could not tell when the data .* begins/)]);
  });

  it('reads when the source’s data begins only when a check found something', async () => {
    const readDataStart = jest.fn();

    await new KnownFailuresGenerator().generate(
      createContext({ series: [createSeries()], readDataStart })
    );

    expect(readDataStart).not.toHaveBeenCalled();
  });

  // The read stops at its cap, so a full page means some series were left out.
  it.each([
    [MAX_ROWS, true],
    [MAX_ROWS - 1, false],
  ])('with %i rows read, reports truncated as %s', async (rowCount, truncated) => {
    // Rows of other series fill the page; only their number matters.
    const filler = { series: 'other', minute_counts: '0=1' };

    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [createSeries(), ...Array.from({ length: rowCount - 1 }, () => filler)],
      })
    );

    expect(result.truncated).toBe(truncated);
  });

  // A rule reconciled during the window has had no chance to run.
  it('does not note a rule created during the window as not running', async () => {
    const result = await new KnownFailuresGenerator().generate({
      ...createContext({ series: [] }),
      rules: {
        listManaged: async () => [
          {
            id: RULE_ID,
            enabled: true,
            created_at: new Date(WINDOW.from + MINUTE_MS).toISOString(),
          },
        ],
        queryRuleEvents: async () => [],
      },
    } as unknown as GeneratorContext);

    expect(result.notes).toEqual([]);
  });

  // The newest minutes start before the window; a minute an earlier tick reported there must be
  // found, or it is reported twice.
  it('does not report again a minute an earlier tick reported just before the window', async () => {
    const reportedMinute = WINDOW.from - 2 * MINUTE_MS;
    const earlierReading = {
      status: 'breached',
      rule_id: RULE_ID,
      bucket_start: reportedMinute,
      details: { check: 'unusual_minute', threshold: 3 },
    } as unknown as DetectionSignalReading;

    const result = await new KnownFailuresGenerator().generate(
      createContext({ series: [createSeries({ countAt: spikeAt(-2) })], history: [earlierReading] })
    );

    expect(result.readings).toEqual([]);
  });

  it('does not report again a rise an earlier tick reported on the same minute', async () => {
    const earlierRise = {
      status: 'breached',
      fingerprint: 'known_failures_rise:watched',
      rule_id: RULE_ID,
      bucket_start: WINDOW.from + 4 * MINUTE_MS,
      details: { check: 'lasting_rise' },
    } as unknown as DetectionSignalReading;

    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [createSeries({ countAt: stepUp, changes: [STEP_AT] })],
        history: [earlierRise],
      })
    );

    expect(result.readings).toEqual([]);
  });

  // An edited query gets a new rule; the old rule's threshold describes another condition.
  it('ignores the event an edited indicator’s old rule left open', async () => {
    const minute = 9;
    const oldRuleReading = {
      status: 'breached',
      rule_id: 'old-rule',
      bucket_start: WINDOW.from,
      details: { check: 'unusual_minute', threshold: 3 },
    } as unknown as DetectionSignalReading;
    const series = [createSeries({ countAt: (at) => (at === 2 ? minute : 2) })];

    const withOldRule = await new KnownFailuresGenerator().generate(
      createContext({ series, history: [oldRuleReading] })
    );
    const withSameRule = await new KnownFailuresGenerator().generate(
      createContext({ series, history: [{ ...oldRuleReading, rule_id: RULE_ID }] })
    );

    expect(withOldRule.readings).toEqual([]);
    expect(withSameRule.readings).toEqual([expect.objectContaining({ value: minute })]);
  });

  // A late tick measures minutes from well before its window; the event they continue must still
  // be found.
  it('continues an open event from the oldest minute measured, not the window', async () => {
    const minute = 9;
    const lastReported = {
      status: 'breached',
      rule_id: RULE_ID,
      bucket_start: WINDOW.from - 21 * MINUTE_MS,
      details: { check: 'unusual_minute', threshold: 3 },
    } as unknown as DetectionSignalReading;

    const result = await new KnownFailuresGenerator().generate({
      ...createContext({
        series: [createSeries({ countAt: (at) => (at === -11 ? minute : 2) })],
        history: [lastReported],
      }),
      window: { from: WINDOW.from - 10 * MINUTE_MS, to: WINDOW.to },
    } as unknown as GeneratorContext);

    expect(result.readings).toEqual([
      expect.objectContaining({ bucket_start: WINDOW.from - 11 * MINUTE_MS, value: minute }),
    ]);
  });

  // `Number('')` is 0, so an empty count would read as a quiet minute.
  it.each([
    ['an empty count', '1='],
    ['a count too long to be a number', `1=${'9'.repeat(400)}`],
    ['a negative count', '1=-3'],
  ])('leaves out a series with %s instead of reading it as quiet', async (_label, packed) => {
    const series = createSeries({ countAt: spikeAt(2) });
    const result = await new KnownFailuresGenerator().generate(
      createContext({
        series: [{ ...series, minute_counts: [...(series.minute_counts as string[]), packed] }],
      })
    );

    expect(result.readings).toEqual([]);
    expect(result.notes).toEqual([expect.stringMatching(/\[watched\] stored no count/)]);
  });
});
