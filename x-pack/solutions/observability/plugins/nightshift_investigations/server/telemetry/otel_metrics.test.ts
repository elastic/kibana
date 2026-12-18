/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meter } from '@opentelemetry/api';
import {
  INVESTIGATION_RUN_DURATION_BUCKETS_S,
  INVESTIGATION_RUN_DURATION_METRIC,
  INVESTIGATION_RUN_STARTED_METRIC,
  INVESTIGATION_TOKEN_USAGE_METRIC,
  NightshiftMetrics,
  ONLINE_EVALS_EVALUATOR_RUNS_METRIC,
  ONLINE_EVALS_EVALUATOR_SCORE_METRIC,
  ONLINE_EVALS_ROUND_REQUESTED_METRIC,
  ONLINE_EVALS_STEP_RUNS_METRIC,
} from './otel_metrics';
import type { OnlineEvalScoreEvent } from './online_eval_score_event';

const createMeter = () => {
  const instruments = new Map<string, { add: jest.Mock; record: jest.Mock }>();
  const instrument = (name: string) => {
    const created = { add: jest.fn(), record: jest.fn() };
    instruments.set(name, created);
    return created;
  };
  const meter = {
    createCounter: jest.fn(instrument),
    createHistogram: jest.fn(instrument),
  };
  const get = (name: string) => {
    const found = instruments.get(name);
    if (!found) {
      throw new Error(`No instrument named ${name}`);
    }
    return found;
  };
  return { meter: meter as unknown as Meter, createMeterMock: meter, get };
};

const scoreEvent = (overrides: Partial<OnlineEvalScoreEvent> = {}): OnlineEvalScoreEvent => ({
  investigation_id: 'conv-1',
  round_id: 'round-1',
  workflow_execution_id: 'exec-1',
  space_id: 'default',
  evaluator_set: 'reference_free',
  round_kind: 'initial',
  graded_report: 'first_round',
  scores: [],
  evaluator_count: 0,
  failed_count: 0,
  skipped_count: 0,
  errors: [],
  explanations_included: false,
  investigation_started_at: '2026-01-01T00:00:00.000Z',
  scoring_duration_ms: 1000,
  ...overrides,
});

describe('NightshiftMetrics', () => {
  it('creates fully-qualified instruments, with the latency SLO thresholds as bucket boundaries', () => {
    const { meter, createMeterMock } = createMeter();
    new NightshiftMetrics(meter);

    expect(createMeterMock.createHistogram).toHaveBeenCalledWith(
      INVESTIGATION_RUN_DURATION_METRIC,
      expect.objectContaining({
        unit: 's',
        advice: { explicitBucketBoundaries: INVESTIGATION_RUN_DURATION_BUCKETS_S },
      })
    );
    // The 3 and 10 minute latency targets must be bucket edges for exact range counts.
    expect(INVESTIGATION_RUN_DURATION_BUCKETS_S).toEqual(expect.arrayContaining([180, 600]));
    [...createMeterMock.createCounter.mock.calls, ...createMeterMock.createHistogram.mock.calls]
      .map(([name]) => name)
      .forEach((name) => expect(name).toMatch(/^kibana\.nightshift\./));
  });

  it('records a started run', () => {
    const { meter, get } = createMeter();
    new NightshiftMetrics(meter).recordInvestigationStarted({
      investigation_id: 'conv-1',
      workflow_execution_id: 'exec-1',
      trigger_type: 'automatic',
      entry_point: 'automation',
      subject_type: 'alert',
      is_follow_up: false,
    });

    expect(get(INVESTIGATION_RUN_STARTED_METRIC).add).toHaveBeenCalledWith(1, {
      'nightshift.investigation.entry_point': 'automation',
      'nightshift.investigation.trigger_type': 'automatic',
      'nightshift.investigation.is_follow_up': false,
    });
  });

  it('records the duration in seconds and the tokens of an ended run', () => {
    const { meter, get } = createMeter();
    new NightshiftMetrics(meter).recordInvestigationEnded({
      investigation_id: 'conv-1',
      workflow_execution_id: 'exec-1',
      outcome: 'completed',
      entry_point: 'automation',
      is_follow_up: false,
      duration_ms: 125_000,
      model: 'model-a',
      input_tokens: 1000,
      output_tokens: 200,
      cached_input_tokens: 500,
    });

    const runAttributes = {
      'nightshift.investigation.outcome': 'completed',
      'nightshift.investigation.entry_point': 'automation',
      'nightshift.investigation.is_follow_up': false,
    };
    expect(get(INVESTIGATION_RUN_DURATION_METRIC).record).toHaveBeenCalledWith(125, runAttributes);
    const { record } = get(INVESTIGATION_TOKEN_USAGE_METRIC);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledWith(1000, {
      ...runAttributes,
      'gen_ai.response.model': 'model-a',
      'gen_ai.token.type': 'input',
    });
    expect(record).toHaveBeenCalledWith(200, {
      ...runAttributes,
      'gen_ai.response.model': 'model-a',
      'gen_ai.token.type': 'output',
    });
  });

  it('records nothing it does not know: no duration, no tokens', () => {
    const { meter, get } = createMeter();
    new NightshiftMetrics(meter).recordInvestigationEnded({
      investigation_id: 'conv-1',
      workflow_execution_id: 'exec-1',
      outcome: 'failed',
    });

    expect(get(INVESTIGATION_RUN_DURATION_METRIC).record).not.toHaveBeenCalled();
    expect(get(INVESTIGATION_TOKEN_USAGE_METRIC).record).not.toHaveBeenCalled();
  });

  it('counts a classified round, and a requested one only when it is scored', () => {
    const { meter, get } = createMeter();
    const metrics = new NightshiftMetrics(meter);
    metrics.recordOnlineEvalsRoundClassified({ shouldScore: true, roundKind: 'initial' });
    metrics.recordOnlineEvalsRoundClassified({ shouldScore: false, roundKind: 'follow_up' });

    expect(get(ONLINE_EVALS_STEP_RUNS_METRIC).add).toHaveBeenCalledTimes(2);
    expect(get(ONLINE_EVALS_STEP_RUNS_METRIC).add).toHaveBeenCalledWith(1, {
      'nightshift.online_evals.step': 'classify_round',
      outcome: 'success',
    });
    expect(get(ONLINE_EVALS_ROUND_REQUESTED_METRIC).add).toHaveBeenCalledTimes(1);
    expect(get(ONLINE_EVALS_ROUND_REQUESTED_METRIC).add).toHaveBeenCalledWith(1, {
      'nightshift.online_evals.round_kind': 'initial',
    });
  });

  it('counts a failed step with its failure code', () => {
    const { meter, get } = createMeter();
    new NightshiftMetrics(meter).recordOnlineEvalsStepFailed({
      step: 'score',
      code: 'judge_model_unavailable',
    });

    expect(get(ONLINE_EVALS_STEP_RUNS_METRIC).add).toHaveBeenCalledWith(1, {
      'nightshift.online_evals.step': 'score',
      outcome: 'failure',
      'error.type': 'judge_model_unavailable',
    });
  });

  it('records scores and counts each evaluator once, by outcome', () => {
    const { meter, get } = createMeter();
    new NightshiftMetrics(meter).recordOnlineEvalScore(
      scoreEvent({
        scores: [
          { evaluator_name: 'rca', evaluator_version: '1', name: 'reward', value: 0.75 },
          { evaluator_name: 'rca', evaluator_version: '1', name: 'confidence', value: 0.5 },
          { evaluator_name: 'labels_only', evaluator_version: '1', name: 'label', label: 'ok' },
        ],
        errors: [
          { evaluator_name: 'missing_data', evaluator_version: '1', code: 'not_applicable' },
          { evaluator_name: 'tool_health', evaluator_version: '1', code: 'evaluator_error' },
        ],
      })
    );

    const setAttributes = {
      'nightshift.online_evals.evaluator_set': 'reference_free',
      'nightshift.online_evals.graded_report': 'first_round',
      'nightshift.online_evals.round_kind': 'initial',
    };
    expect(get(ONLINE_EVALS_STEP_RUNS_METRIC).add).toHaveBeenCalledWith(1, {
      'nightshift.online_evals.step': 'score',
      outcome: 'success',
      'nightshift.online_evals.evaluator_set': 'reference_free',
    });

    const { record } = get(ONLINE_EVALS_EVALUATOR_SCORE_METRIC);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledWith(0.75, {
      ...setAttributes,
      'nightshift.online_evals.evaluator_name': 'rca',
      'nightshift.online_evals.score_name': 'reward',
    });

    const { add } = get(ONLINE_EVALS_EVALUATOR_RUNS_METRIC);
    expect(add.mock.calls.map(([, attributes]) => attributes)).toEqual([
      { ...setAttributes, 'nightshift.online_evals.evaluator_name': 'rca', outcome: 'scored' },
      {
        ...setAttributes,
        'nightshift.online_evals.evaluator_name': 'labels_only',
        outcome: 'scored',
      },
      {
        ...setAttributes,
        'nightshift.online_evals.evaluator_name': 'missing_data',
        outcome: 'skipped',
      },
      {
        ...setAttributes,
        'nightshift.online_evals.evaluator_name': 'tool_health',
        outcome: 'failed',
      },
    ]);
  });
});
