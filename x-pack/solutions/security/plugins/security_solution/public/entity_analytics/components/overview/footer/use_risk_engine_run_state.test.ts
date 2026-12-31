/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getRiskEngineRunState } from './use_risk_engine_run_state';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const started = {
  taskStatus: 'started' as const,
  interval: '1h',
  lastSuccessTimestamp: null,
  lastErrorTimestamp: null,
};

describe('getRiskEngineRunState', () => {
  it('reports an engine that was never installed or is stopped as not running', () => {
    expect(getRiskEngineRunState(undefined, NOW)).toEqual({ status: 'not_running' });
    expect(getRiskEngineRunState({ ...started, taskStatus: 'stopped' }, NOW)).toEqual({
      status: 'not_running',
    });
    expect(getRiskEngineRunState({ ...started, taskStatus: 'never_started' }, NOW)).toEqual({
      status: 'not_running',
    });
  });

  it('reports a run that finished with errors', () => {
    const at = minutesAgo(3);
    expect(
      getRiskEngineRunState(
        {
          ...started,
          lastSuccessTimestamp: at,
          lastErrorTimestamp: at,
          lastRunFailure: { kind: 'partial' as const, failures: ['host'] },
        },
        NOW
      )
    ).toEqual({ status: 'partial', at });
  });

  it('reports a started engine without any run yet', () => {
    expect(getRiskEngineRunState(started, NOW)).toEqual({ status: 'never_ran' });
  });

  it('reports the last success while it is within two intervals', () => {
    const lastSuccessTimestamp = minutesAgo(119);
    expect(getRiskEngineRunState({ ...started, lastSuccessTimestamp }, NOW)).toEqual({
      status: 'ok',
      at: lastSuccessTimestamp,
    });
  });

  it('reports a stale engine once two intervals passed without a success', () => {
    const lastSuccessTimestamp = minutesAgo(121);
    expect(getRiskEngineRunState({ ...started, lastSuccessTimestamp }, NOW)).toEqual({
      status: 'stale',
      at: lastSuccessTimestamp,
    });
  });

  it('judges staleness by the maintainer interval, so a short interval goes stale sooner', () => {
    const lastSuccessTimestamp = minutesAgo(60);
    expect(
      getRiskEngineRunState({ ...started, interval: '5m', lastSuccessTimestamp }, NOW).status
    ).toBe('stale');
  });

  it('does not call a run stale when the interval cannot be read', () => {
    const lastSuccessTimestamp = minutesAgo(60 * 24 * 30);
    expect(
      getRiskEngineRunState({ ...started, interval: '1h30m', lastSuccessTimestamp }, NOW)
    ).toEqual({ status: 'ok', at: lastSuccessTimestamp });
  });

  it('reports a failure only while it is newer than the last success', () => {
    const lastSuccessTimestamp = minutesAgo(30);
    expect(
      getRiskEngineRunState(
        { ...started, lastSuccessTimestamp, lastErrorTimestamp: minutesAgo(10) },
        NOW
      )
    ).toEqual({ status: 'failed', at: minutesAgo(10) });
    expect(
      getRiskEngineRunState(
        { ...started, lastSuccessTimestamp: minutesAgo(5), lastErrorTimestamp: minutesAgo(10) },
        NOW
      ).status
    ).toBe('ok');
    expect(
      getRiskEngineRunState({ ...started, lastErrorTimestamp: minutesAgo(10) }, NOW).status
    ).toBe('failed');
  });
});
