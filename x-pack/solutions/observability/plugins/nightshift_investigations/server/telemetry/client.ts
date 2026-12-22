/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, Logger } from '@kbn/core/server';
import {
  NIGHTSHIFT_SEMANTIC_MEMORY_MATERIALIZED_EVENT,
  NIGHTSHIFT_SEMANTIC_MEMORY_OPTIMIZED_EVENT,
  type SemanticMemoryMaterializedEvent,
  type SemanticMemoryOptimizedEvent,
} from './events';
import {
  NIGHTSHIFT_ONLINE_EVAL_SCORE_EVENT,
  type OnlineEvalScoreEvent,
} from './online_eval_score_event';
import {
  NIGHTSHIFT_ONLINE_EVALS_STEP_FAILED_EVENT,
  type OnlineEvalsStepFailedEvent,
} from './online_evals_step_failed_event';
import {
  NIGHTSHIFT_INVESTIGATION_SKIPPED_EVENT,
  type InvestigationSkippedEvent,
} from './investigation_skipped_event';
import {
  NIGHTSHIFT_ALERT_ENTERED_PIPELINE_EVENT,
  type AlertEnteredPipelineEvent,
} from './alert_entered_pipeline_event';
import {
  NIGHTSHIFT_INVESTIGATION_STARTED_EVENT,
  type InvestigationStartedEvent,
} from './investigation_started_event';
import {
  NIGHTSHIFT_INVESTIGATION_ENDED_EVENT,
  type InvestigationEndedEvent,
} from './investigation_ended_event';
import {
  NIGHTSHIFT_BACKGROUND_ACTIVITY_EVENT,
  type BackgroundActivityEvent,
} from './background_activity_event';
import {
  NIGHTSHIFT_DECISION_TREE_CAUSAL_CHECK_EVENT,
  type DecisionTreeCausalCheckEvent,
} from './decision_tree_causal_check_event';
import {
  NIGHTSHIFT_ALERT_OUTCOME_CHECKS_EVENT,
  NIGHTSHIFT_ALERT_OUTCOME_EVENT,
  type AlertOutcomeChecksEvent,
  type AlertOutcomeEvent,
} from './alert_outcome_events';
import { NightshiftMetrics } from './otel_metrics';
import type { InvestigationRoundKind } from '../investigation_round';

export class NightshiftTelemetryClient {
  constructor(
    private readonly analytics: AnalyticsServiceSetup,
    private readonly logger: Logger,
    private readonly metrics: NightshiftMetrics = new NightshiftMetrics()
  ) {}

  reportSemanticMemoryMaterialized(event: SemanticMemoryMaterializedEvent): void {
    this.report(NIGHTSHIFT_SEMANTIC_MEMORY_MATERIALIZED_EVENT, event);
  }

  reportSemanticMemoryOptimized(event: SemanticMemoryOptimizedEvent): void {
    this.report(NIGHTSHIFT_SEMANTIC_MEMORY_OPTIMIZED_EVENT, event);
  }

  reportOnlineEvalScore(event: OnlineEvalScoreEvent): void {
    this.report(NIGHTSHIFT_ONLINE_EVAL_SCORE_EVENT, event);
    this.record(() => this.metrics.recordOnlineEvalScore(event));
  }

  reportOnlineEvalsStepFailed(event: OnlineEvalsStepFailedEvent): void {
    this.report(NIGHTSHIFT_ONLINE_EVALS_STEP_FAILED_EVENT, event);
    this.record(() => this.metrics.recordOnlineEvalsStepFailed(event));
  }

  /** Metrics only: the classify step's decision has no EBT event of its own. */
  reportOnlineEvalsRoundClassified(classification: {
    shouldScore: boolean;
    roundKind: InvestigationRoundKind;
  }): void {
    this.record(() => this.metrics.recordOnlineEvalsRoundClassified(classification));
  }

  reportInvestigationSkipped(event: InvestigationSkippedEvent): void {
    this.report(NIGHTSHIFT_INVESTIGATION_SKIPPED_EVENT, event);
  }

  reportAlertEnteredPipeline(event: AlertEnteredPipelineEvent): void {
    this.report(NIGHTSHIFT_ALERT_ENTERED_PIPELINE_EVENT, event);
  }

  reportInvestigationStarted(event: InvestigationStartedEvent): void {
    this.report(NIGHTSHIFT_INVESTIGATION_STARTED_EVENT, event);
    this.record(() => this.metrics.recordInvestigationStarted(event));
  }

  reportInvestigationEnded(event: InvestigationEndedEvent): void {
    this.report(NIGHTSHIFT_INVESTIGATION_ENDED_EVENT, event);
    this.record(() => this.metrics.recordInvestigationEnded(event));
  }

  reportBackgroundActivity(event: BackgroundActivityEvent): void {
    this.report(NIGHTSHIFT_BACKGROUND_ACTIVITY_EVENT, event);
  }

  reportDecisionTreeCausalCheck(event: DecisionTreeCausalCheckEvent): void {
    this.report(NIGHTSHIFT_DECISION_TREE_CAUSAL_CHECK_EVENT, event);
  }

  reportAlertOutcome(event: AlertOutcomeEvent): void {
    this.report(NIGHTSHIFT_ALERT_OUTCOME_EVENT, event);
  }

  reportAlertOutcomeChecks(event: AlertOutcomeChecksEvent): void {
    this.report(NIGHTSHIFT_ALERT_OUTCOME_CHECKS_EVENT, event);
  }

  private report(eventType: string, event: object): void {
    try {
      this.analytics.reportEvent(eventType, event);
    } catch (error) {
      this.logger.debug(`Failed to report ${eventType} telemetry`, { error });
    }
  }

  private record(recordMetrics: () => void): void {
    try {
      recordMetrics();
    } catch (error) {
      this.logger.debug('Failed to record Nightshift metrics', { error });
    }
  }
}
