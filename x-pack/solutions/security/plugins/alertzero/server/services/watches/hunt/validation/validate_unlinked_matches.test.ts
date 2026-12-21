/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setImmediate as setImmediatePromise } from 'timers/promises';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { HuntMatchInput, HuntMatchValidation } from './validate_hunt_match';
import { validateMatchesWithinBudget } from './validate_unlinked_matches';
import type { CheckedMatch, MatchToValidate, ValidateMatch } from './validate_unlinked_matches';

// Node's own timer, which fake timers leave alone, so Node runs its unhandled-rejection check.
const afterRejectionCheck = () => setImmediatePromise();

const REASON = 'synthetic reason';

const match = (
  techniqueId: string,
  {
    rows = 2,
    rowsMatched = rows,
    rowLimitReached = false,
  }: { rows?: number; rowsMatched?: number; rowLimitReached?: boolean } = {}
): MatchToValidate => ({
  techniqueId,
  rowsMatched,
  input: {
    attack_story: 'synthetic report',
    technique: { id: techniqueId, name: 'Synthetic technique' },
    esql: 'FROM logs-* | WHERE process.name == "tool.exe"',
    rows: Array.from({ length: rows }, (_, i) => ({
      id: String(i + 1),
      fields: { '@timestamp': `2026-12-01T00:00:0${i % 10}.000Z` },
    })),
    row_limit_reached: rowLimitReached,
  },
});

const matches = (count: number): MatchToValidate[] =>
  Array.from({ length: count }, (_, i) => match(`T${1000 + i}`));

const answer = (over: Partial<HuntMatchValidation> = {}): HuntMatchValidation => ({
  verdict: 'needs_more_work',
  severity: 'high',
  reason: REASON,
  row_ids: [],
  ...over,
});

/** A model call that answers after `ms`, or rejects as soon as its signal aborts. */
const slowCalls = (ms: number) => {
  const state = { inFlight: 0, maxInFlight: 0, calls: 0 };
  const validate: ValidateMatch = (_input, signal) =>
    new Promise((resolve, reject) => {
      state.calls += 1;
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      const timer = setTimeout(() => {
        state.inFlight -= 1;
        resolve(answer());
      }, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        state.inFlight -= 1;
        reject(new Error('aborted'));
      });
    });
  return { state, validate };
};

const countBy = (settled: Map<string, CheckedMatch>) =>
  [...settled.values()].reduce<Record<string, number>>(
    (counts, { validation: { reason_code: code } }) => ({
      ...counts,
      [code]: (counts[code] ?? 0) + 1,
    }),
    {}
  );

describe('validateMatchesWithinBudget', () => {
  const logger = loggingSystemMock.createLogger();

  const start = (list: MatchToValidate[], validate: ValidateMatch) => {
    const startedAt = Date.now();
    let settledAfterMs: number | undefined;
    const pending = validateMatchesWithinBudget({ matches: list, validate, logger }).then(
      (settled) => {
        settledAfterMs = Date.now() - startedAt;
        return settled;
      }
    );
    return { pending, settledAfterMs: () => settledAfterMs };
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-21T00:00:00.000Z') });
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('never has more than three calls in flight', async () => {
    const { state, validate } = slowCalls(3_000);

    const { pending } = start(matches(10), validate);
    await jest.advanceTimersByTimeAsync(60_000);
    const settled = await pending;

    expect({
      maxInFlight: state.maxInFlight,
      calls: state.calls,
      outcomes: countBy(settled),
    }).toEqual({ maxInFlight: 3, calls: 10, outcomes: { attack: 10 } });
  });

  it('finishes 20 slow matches within 60 seconds, leaving those it had no time for unchecked', async () => {
    const { state, validate } = slowCalls(9_500);

    const { pending, settledAfterMs } = start(matches(20), validate);
    await jest.advanceTimersByTimeAsync(61_000);
    const settled = await pending;

    expect({
      settledAfterMs: (settledAfterMs() ?? Infinity) <= 61_000,
      maxInFlight: state.maxInFlight,
      calls: state.calls,
      outcomes: countBy(settled),
    }).toEqual({
      settledAfterMs: true,
      maxInFlight: 3,
      calls: 18,
      outcomes: { attack: 18, not_validated: 2 },
    });
  });

  it('aborts a call still running at its 20 second deadline and records a failed check', async () => {
    const signals: AbortSignal[] = [];
    const { validate } = slowCalls(25_000);

    const { pending } = start([match('T1059')], (input, signal) => {
      signals.push(signal);
      return validate(input, signal);
    });
    await jest.advanceTimersByTimeAsync(19_999);
    const abortedEarly = signals[0].aborted;
    await jest.advanceTimersByTimeAsync(1);
    const settled = await pending;

    expect({
      abortedEarly,
      aborted: signals[0].aborted,
      validation: settled.get('T1059')?.validation,
    }).toEqual({
      abortedEarly: false,
      aborted: true,
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
    });
  });

  it('cuts the calls still running when the hunt runs out of time at the time left, and starts none after', async () => {
    const signals: AbortSignal[] = [];
    const { validate } = slowCalls(17_000);

    // Three rounds end at 51 s, so the fourth round starts with 9 s left and is cut at 60 s.
    const { pending, settledAfterMs } = start(matches(15), (input, signal) => {
      signals.push(signal);
      return validate(input, signal);
    });
    await jest.advanceTimersByTimeAsync(59_999);
    const abortedBeforeTheEnd = signals.slice(-3).map(({ aborted }) => aborted);
    await jest.advanceTimersByTimeAsync(1);
    const settled = await pending;

    expect({
      calls: signals.length,
      abortedBeforeTheEnd,
      abortedAtTheEnd: signals.slice(-3).map(({ aborted }) => aborted),
      settledAfterMs: settledAfterMs(),
      outcomes: countBy(settled),
      cut: [...settled].flatMap(([id, { validation }]) =>
        validation.reason_code === 'check_failed' ? [id] : []
      ),
      warned: logger.warn.mock.calls.map(([line]) => String(line)),
    }).toEqual({
      calls: 12,
      abortedBeforeTheEnd: [false, false, false],
      abortedAtTheEnd: [true, true, true],
      settledAfterMs: 60_000,
      outcomes: { attack: 9, check_failed: 3, not_validated: 3 },
      cut: ['T1009', 'T1010', 'T1011'],
      warned: ['T1009', 'T1010', 'T1011'].map(
        (id) =>
          `[hunt:validate] ${id}: the model call passed its 9.0s deadline; recorded check_failed.`
      ),
    });
  });

  it('ends the hunt when a call never settles and ignores its signal', async () => {
    const { pending } = start([match('T1059')], () => new Promise(() => {}));
    await jest.advanceTimersByTimeAsync(20_000);
    const settled = await pending;

    expect(settled.get('T1059')?.validation).toEqual({
      outcome: 'needs_review',
      severity: 'low',
      reason_code: 'check_failed',
    });
  });

  it('leaves no unhandled rejection when a call rejects after its deadline', async () => {
    let rejectedAfterMs: number | undefined;
    const startedAt = Date.now();
    const { pending } = start(
      [match('T1059')],
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            rejectedAfterMs = Date.now() - startedAt;
            reject(new Error('late failure'));
          }, 30_000);
        })
    );
    await jest.advanceTimersByTimeAsync(20_000);
    const settled = await pending;
    await jest.advanceTimersByTimeAsync(10_000);
    // Jest fails the test on its own if Node reports the late rejection as unhandled here.
    await afterRejectionCheck();

    expect({ rejectedAfterMs, validation: settled.get('T1059')?.validation }).toEqual({
      rejectedAfterMs: 30_000,
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
    });
  });

  it('starts no call with under five seconds left and records the match as unchecked', async () => {
    const { state, validate } = slowCalls(14_000);

    const { pending, settledAfterMs } = start(matches(13), validate);
    await jest.advanceTimersByTimeAsync(60_000);
    const settled = await pending;

    expect({
      calls: state.calls,
      settledAfterMs: settledAfterMs(),
      last: settled.get('T1012')?.validation,
    }).toEqual({
      calls: 12,
      settledAfterMs: 56_000,
      last: { outcome: 'needs_review', severity: 'low', reason_code: 'not_validated' },
    });
  });

  it('makes no call for a match at the row limit and records row_limit with no verdict', async () => {
    const validate = jest.fn<ReturnType<ValidateMatch>, Parameters<ValidateMatch>>(async () =>
      answer()
    );

    const settled = await validateMatchesWithinBudget({
      matches: [match('T1059', { rows: 25, rowLimitReached: true }), match('T1105')],
      validate,
      logger,
    });

    expect({
      checked: validate.mock.calls.map(
        ([input]: [HuntMatchInput, AbortSignal]) => input.technique.id
      ),
      atLimit: settled.get('T1059')?.validation,
    }).toEqual({
      checked: ['T1105'],
      atLimit: { outcome: 'needs_review', severity: 'low', reason_code: 'row_limit' },
    });
  });

  it.each([
    {
      name: 'an attack verdict becomes a Suspected hit at the model severity',
      given: answer({ verdict: 'needs_more_work', severity: 'critical' }),
      rows: 3,
      rowsMatched: 3,
      expected: {
        outcome: 'suspected',
        severity: 'critical',
        reason_code: 'attack',
        verdict: 'needs_more_work',
        reason: REASON,
      },
    },
    {
      name: 'a routine verdict stays Needs review at low',
      given: answer({ verdict: 'not_important', severity: 'medium' }),
      rows: 3,
      rowsMatched: 3,
      expected: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'read_as_routine',
        verdict: 'not_important',
        reason: REASON,
      },
    },
    {
      name: 'an attack verdict on fewer rows than matched stays Needs review at low',
      given: answer({ verdict: 'needs_more_work', severity: 'critical' }),
      rows: 25,
      rowsMatched: 30,
      expected: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'row_limit',
        verdict: 'needs_more_work',
        reason: REASON,
      },
    },
    {
      name: 'an answer with no reason stores none',
      given: answer({ verdict: 'inconclusive', severity: 'low', reason: '' }),
      rows: 3,
      rowsMatched: 3,
      expected: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'inconclusive',
        verdict: 'inconclusive',
      },
    },
  ])('$name', async ({ given, rows, rowsMatched, expected }) => {
    const settled = await validateMatchesWithinBudget({
      matches: [match('T1059', { rows, rowsMatched })],
      validate: async () => given,
      logger,
    });

    expect(settled.get('T1059')?.validation).toEqual(expected);
  });

  it('keeps the rows an answered call cited, and none for a match the model did not answer', async () => {
    const validate: ValidateMatch = async ({ technique }) => {
      if (technique.id === 'T1105') throw new Error('synthetic model failure');
      return answer({ row_ids: ['2', '1'] });
    };

    const settled = await validateMatchesWithinBudget({
      matches: [
        match('T1059'),
        match('T1105'),
        match('T1003', { rows: 25, rowLimitReached: true }),
        match('T1021', { rows: 25, rowsMatched: 30 }),
      ],
      validate,
      logger,
    });

    expect(
      Object.fromEntries([...settled].map(([id, { citedRowIds }]) => [id, citedRowIds]))
    ).toEqual({ T1059: ['2', '1'], T1105: [], T1003: [], T1021: ['2', '1'] });
  });

  it('keeps no cited row from an answer that came after the call deadline', async () => {
    const { pending } = start(
      [match('T1059')],
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(answer({ row_ids: ['1'] })), 25_000);
        })
    );
    await jest.advanceTimersByTimeAsync(20_000);
    const settled = await pending;
    await jest.advanceTimersByTimeAsync(5_000);

    expect(settled.get('T1059')).toEqual({
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
      citedRowIds: [],
    });
  });

  it('records a failed check when the call throws', async () => {
    const settled = await validateMatchesWithinBudget({
      matches: [match('T1059')],
      validate: async () => {
        throw new Error('synthetic model failure');
      },
      logger,
    });

    expect(settled.get('T1059')?.validation).toEqual({
      outcome: 'needs_review',
      severity: 'low',
      reason_code: 'check_failed',
    });
  });

  it('logs one warning per failed call with the technique and the error, cutting a long message', async () => {
    const settled = await validateMatchesWithinBudget({
      matches: [match('T1059'), match('T1105')],
      validate: async ({ technique }) => {
        if (technique.id === 'T1059') throw new TypeError('synthetic model failure');
        throw new Error(`long failure ${'x'.repeat(1_000)}`);
      },
      logger,
    });

    expect({
      outcomes: countBy(settled),
      warned: logger.warn.mock.calls.map(([line]) => String(line)),
    }).toEqual({
      outcomes: { check_failed: 2 },
      warned: [
        '[hunt:validate] T1059: the model call failed (TypeError: synthetic model failure); recorded check_failed.',
        `[hunt:validate] T1105: the model call failed (Error: long failure ${'x'.repeat(
          187
        )}...); recorded check_failed.`,
      ],
    });
  });

  it('logs a deadline warning, not an error, when a call runs past its 20 second deadline', async () => {
    const { pending } = start([match('T1059')], () => new Promise(() => {}));
    await jest.advanceTimersByTimeAsync(20_000);
    const settled = await pending;

    expect({
      validation: settled.get('T1059')?.validation,
      warned: logger.warn.mock.calls,
    }).toEqual({
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
      warned: [
        ['[hunt:validate] T1059: the model call passed its 20.0s deadline; recorded check_failed.'],
      ],
    });
  });

  it('logs only the deadline warning when a call rejects as its deadline aborts it', async () => {
    const { validate } = slowCalls(25_000);

    const { pending } = start([match('T1059')], validate);
    await jest.advanceTimersByTimeAsync(20_000);
    await pending;

    expect(logger.warn.mock.calls).toEqual([
      ['[hunt:validate] T1059: the model call passed its 20.0s deadline; recorded check_failed.'],
    ]);
  });

  it('logs no row value, report text or model reason', async () => {
    const { pending } = start([match('T1059'), match('T1105'), match('T1003')], ({ technique }) => {
      if (technique.id === 'T1059') return Promise.reject(new Error('synthetic model failure'));
      if (technique.id === 'T1105') return new Promise(() => {});
      return Promise.resolve(answer());
    });
    await jest.advanceTimersByTimeAsync(20_000);
    await pending;
    const logged = JSON.stringify([logger.warn.mock.calls, logger.info.mock.calls]);

    expect({
      warnings: logger.warn.mock.calls.length,
      rowValue: logged.includes('2026-12-01T00:00:0'),
      reportText: logged.includes('synthetic report'),
      reason: logged.includes(REASON),
    }).toEqual({ warnings: 2, rowValue: false, reportText: false, reason: false });
  });

  it('logs one line with the calls made, the wall time, the count per reason code and the matches at the row limit', async () => {
    const { validate } = slowCalls(2_000);

    const { pending } = start(
      [match('T1059'), match('T1105'), match('T1003', { rows: 25, rowLimitReached: true })],
      validate
    );
    await jest.advanceTimersByTimeAsync(2_000);
    await pending;

    expect(logger.info.mock.calls).toEqual([
      [
        '[hunt:validate] checked 3 match(es) with 2 model call(s) in 2.0s: attack=2, row_limit=1; 1 at the row limit sent no call.',
      ],
    ]);
  });

  it('logs nothing and calls nothing when there is no match', async () => {
    const validate = jest.fn<ReturnType<ValidateMatch>, Parameters<ValidateMatch>>();

    const settled = await validateMatchesWithinBudget({ matches: [], validate, logger });

    expect({
      settled: settled.size,
      calls: validate.mock.calls.length,
      logged: logger.info.mock.calls,
    }).toEqual({ settled: 0, calls: 0, logged: [] });
  });
});
