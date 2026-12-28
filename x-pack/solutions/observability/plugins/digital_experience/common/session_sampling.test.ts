/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import {
  extrapolatedCount,
  SESSION_SAMPLING_RATE,
  sessionRateEval,
  sessionWeightEval,
} from './session_sampling';

describe('sessionRateEval', () => {
  it('reads the rate a document reports, and 1 for none or one out of range', () => {
    const evalExpression = sessionRateEval();

    expect(evalExpression).toContain('attributes.session.sampling_rate');
    expect(evalExpression).toMatch(/^session_rate = CASE\(.* > 0 AND .* <= 1, .*, 1\.0\)$/);
  });

  it('is valid ES|QL', () => {
    const { errors } = Parser.parse(`FROM logs-*.otel-*\n| EVAL ${sessionRateEval()}`);
    expect(errors).toEqual([]);
  });
});

describe('sessionWeightEval', () => {
  it('computes 1 / rate for valid rates on both raw events and session summaries', () => {
    const rawEval = sessionWeightEval();
    const summaryEval = sessionWeightEval(SESSION_SAMPLING_RATE);

    expect(rawEval).toContain('attributes.session.sampling_rate');
    expect(summaryEval).toContain('session.sampling_rate');
    expect(summaryEval).not.toContain('attributes.session.sampling_rate');
    expect(Parser.parse(`FROM logs-*.otel-*\n| EVAL ${rawEval}`).errors).toEqual([]);
    expect(Parser.parse(`FROM browser-sessions\n| EVAL ${summaryEval}`).errors).toEqual([]);
  });
});

describe('extrapolatedCount', () => {
  it('counts every session that each sampled one stands for', () => {
    expect(
      extrapolatedCount(
        [
          { session_rate: 0.1, sessions: 40 },
          { session_rate: 0.5, sessions: 10 },
          { session_rate: 1, sessions: 5 },
        ],
        ({ sessions }) => sessions
      )
    ).toBe(40 / 0.1 + 10 / 0.5 + 5);
  });

  it('counts a row without a rate once, and a missing count as none', () => {
    expect(
      extrapolatedCount(
        [{ sessions: 7 }, { session_rate: 0.25, sessions: undefined }],
        ({ sessions }) => sessions
      )
    ).toBe(7);
  });

  it('rounds to whole sessions', () => {
    expect(
      extrapolatedCount([{ session_rate: 0.3, sessions: 1 }], ({ sessions }) => sessions)
    ).toBe(3);
  });

  it('is zero without rows', () => {
    expect(extrapolatedCount([], () => 1)).toBe(0);
  });
});
