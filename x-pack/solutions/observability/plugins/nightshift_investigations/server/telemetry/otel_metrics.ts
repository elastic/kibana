/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  metrics,
  ValueType,
  type Attributes,
  type Counter,
  type Histogram,
  type Meter,
} from '@opentelemetry/api';
import type { InvestigationEndedEvent } from './investigation_ended_event';
import type { InvestigationStartedEvent } from './investigation_started_event';
import type { OnlineEvalErrorCode, OnlineEvalScoreEvent } from './online_eval_score_event';
import type { OnlineEvalsStep, OnlineEvalsStepFailureCode } from './online_evals_step_failed_event';
import type { InvestigationRoundKind } from '../investigation_round';

export const NIGHTSHIFT_METER_NAME = 'kibana.nightshift';

export const INVESTIGATION_RUN_STARTED_METRIC = 'kibana.nightshift.investigation.run.started';
export const INVESTIGATION_RUN_DURATION_METRIC = 'kibana.nightshift.investigation.run.duration';
export const INVESTIGATION_TOKEN_USAGE_METRIC = 'kibana.nightshift.investigation.token.usage';
export const ONLINE_EVALS_ROUND_REQUESTED_METRIC = 'kibana.nightshift.online_evals.round.requested';
export const ONLINE_EVALS_STEP_RUNS_METRIC = 'kibana.nightshift.online_evals.step.runs';
export const ONLINE_EVALS_EVALUATOR_RUNS_METRIC = 'kibana.nightshift.online_evals.evaluator.runs';
export const ONLINE_EVALS_EVALUATOR_SCORE_METRIC = 'kibana.nightshift.online_evals.evaluator.score';

/**
 * Bucket boundaries, in seconds, for investigation run durations. They include the latency SLO
 * thresholds (3 and 10 minutes), so a range over the histogram counts runs under a threshold
 * exactly.
 */
export const INVESTIGATION_RUN_DURATION_BUCKETS_S = [
  15, 30, 60, 90, 120, 180, 240, 300, 450, 600, 900, 1200, 1800, 2700, 3600,
];

/** Bucket boundaries for tokens per investigation run. */
export const INVESTIGATION_TOKEN_USAGE_BUCKETS = [
  1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000,
  10_000_000,
];

/** Bucket boundaries for evaluator scores, which range from 0 to 1. */
export const ONLINE_EVALS_SCORE_BUCKETS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

type EvaluatorOutcome = 'scored' | 'skipped' | 'failed';

const SKIPPED_ERROR_CODES: ReadonlySet<OnlineEvalErrorCode> = new Set([
  'evidence_unmet',
  'not_applicable',
]);

/**
 * OTel metrics behind the Nightshift SLOs. They mirror the EBT events, so the SLOs can be computed
 * on the overview cluster. Attributes are fixed vocabularies only: no investigation, round or
 * space ids.
 */
export class NightshiftMetrics {
  private readonly runStarted: Counter<Attributes>;
  private readonly runDuration: Histogram<Attributes>;
  private readonly tokenUsage: Histogram<Attributes>;
  private readonly roundRequested: Counter<Attributes>;
  private readonly stepRuns: Counter<Attributes>;
  private readonly evaluatorRuns: Counter<Attributes>;
  private readonly evaluatorScore: Histogram<Attributes>;

  constructor(meter: Meter = metrics.getMeter(NIGHTSHIFT_METER_NAME)) {
    this.runStarted = meter.createCounter(INVESTIGATION_RUN_STARTED_METRIC, {
      description: 'Number of investigation workflow runs started.',
      unit: '{run}',
      valueType: ValueType.INT,
    });
    this.runDuration = meter.createHistogram(INVESTIGATION_RUN_DURATION_METRIC, {
      description:
        'Duration of investigation workflow runs that completed or failed. Timed-out and cancelled runs are not recorded; compare with the started counter.',
      unit: 's',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: INVESTIGATION_RUN_DURATION_BUCKETS_S },
    });
    this.tokenUsage = meter.createHistogram(INVESTIGATION_TOKEN_USAGE_METRIC, {
      description: 'LLM tokens used by the agent round of one investigation run.',
      unit: '{token}',
      valueType: ValueType.INT,
      advice: { explicitBucketBoundaries: INVESTIGATION_TOKEN_USAGE_BUCKETS },
    });
    this.roundRequested = meter.createCounter(ONLINE_EVALS_ROUND_REQUESTED_METRIC, {
      description: 'Number of investigation rounds handed off to online evals for scoring.',
      unit: '{round}',
      valueType: ValueType.INT,
    });
    this.stepRuns = meter.createCounter(ONLINE_EVALS_STEP_RUNS_METRIC, {
      description: 'Number of online evals step runs, by step and outcome.',
      unit: '{run}',
      valueType: ValueType.INT,
    });
    this.evaluatorRuns = meter.createCounter(ONLINE_EVALS_EVALUATOR_RUNS_METRIC, {
      description: 'Number of online evals evaluator runs, by evaluator and outcome.',
      unit: '{run}',
      valueType: ValueType.INT,
    });
    this.evaluatorScore = meter.createHistogram(ONLINE_EVALS_EVALUATOR_SCORE_METRIC, {
      description: 'Scores given by online evals evaluators, from 0 to 1.',
      unit: '1',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: ONLINE_EVALS_SCORE_BUCKETS },
    });
  }

  recordInvestigationStarted({
    entry_point: entryPoint,
    trigger_type: triggerType,
    is_follow_up: isFollowUp,
  }: InvestigationStartedEvent): void {
    this.runStarted.add(1, {
      'nightshift.investigation.entry_point': entryPoint,
      'nightshift.investigation.trigger_type': triggerType,
      'nightshift.investigation.is_follow_up': isFollowUp,
    });
  }

  recordInvestigationEnded({
    outcome,
    entry_point: entryPoint,
    is_follow_up: isFollowUp,
    duration_ms: durationMs,
    model,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
  }: InvestigationEndedEvent): void {
    const runAttributes: Attributes = {
      'nightshift.investigation.outcome': outcome,
      ...(entryPoint ? { 'nightshift.investigation.entry_point': entryPoint } : {}),
      ...(isFollowUp !== undefined ? { 'nightshift.investigation.is_follow_up': isFollowUp } : {}),
    };
    if (durationMs !== undefined) {
      this.runDuration.record(durationMs / 1000, runAttributes);
    }

    const tokenAttributes: Attributes = {
      ...runAttributes,
      ...(model ? { 'gen_ai.response.model': model } : {}),
    };
    if (inputTokens !== undefined) {
      this.tokenUsage.record(inputTokens, { ...tokenAttributes, 'gen_ai.token.type': 'input' });
    }
    if (outputTokens !== undefined) {
      this.tokenUsage.record(outputTokens, { ...tokenAttributes, 'gen_ai.token.type': 'output' });
    }
  }

  recordOnlineEvalsRoundClassified({
    shouldScore,
    roundKind,
  }: {
    shouldScore: boolean;
    roundKind: InvestigationRoundKind;
  }): void {
    this.stepRuns.add(1, { 'nightshift.online_evals.step': 'classify_round', outcome: 'success' });
    if (shouldScore) {
      this.roundRequested.add(1, { 'nightshift.online_evals.round_kind': roundKind });
    }
  }

  recordOnlineEvalsStepFailed({
    step,
    code,
  }: {
    step: OnlineEvalsStep;
    code: OnlineEvalsStepFailureCode;
  }): void {
    this.stepRuns.add(1, {
      'nightshift.online_evals.step': step,
      outcome: 'failure',
      'error.type': code,
    });
  }

  recordOnlineEvalScore({
    evaluator_set: evaluatorSet,
    graded_report: gradedReport,
    round_kind: roundKind,
    scores,
    errors,
  }: OnlineEvalScoreEvent): void {
    const setAttributes: Attributes = {
      'nightshift.online_evals.evaluator_set': evaluatorSet,
      'nightshift.online_evals.graded_report': gradedReport,
      'nightshift.online_evals.round_kind': roundKind,
    };
    this.stepRuns.add(1, {
      'nightshift.online_evals.step': 'score',
      outcome: 'success',
      'nightshift.online_evals.evaluator_set': evaluatorSet,
    });

    // An evaluator can give several scores; it counts once.
    const outcomes = new Map<string, EvaluatorOutcome>();
    scores.forEach(({ evaluator_name: evaluatorName, name, value }) => {
      outcomes.set(evaluatorName, 'scored');
      if (value !== undefined) {
        this.evaluatorScore.record(value, {
          ...setAttributes,
          'nightshift.online_evals.evaluator_name': evaluatorName,
          'nightshift.online_evals.score_name': name,
        });
      }
    });
    errors.forEach(({ evaluator_name: evaluatorName, code }) => {
      if (!outcomes.has(evaluatorName)) {
        outcomes.set(evaluatorName, SKIPPED_ERROR_CODES.has(code) ? 'skipped' : 'failed');
      }
    });
    outcomes.forEach((outcome, evaluatorName) => {
      this.evaluatorRuns.add(1, {
        ...setAttributes,
        'nightshift.online_evals.evaluator_name': evaluatorName,
        outcome,
      });
    });
  }
}
