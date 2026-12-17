/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { setupNightshiftTelemetry } from '.';
import {
  NIGHTSHIFT_SEMANTIC_MEMORY_MATERIALIZED_EVENT,
  NIGHTSHIFT_SEMANTIC_MEMORY_OPTIMIZED_EVENT,
} from './events';
import { NIGHTSHIFT_ONLINE_EVAL_SCORE_EVENT } from './online_eval_score_event';
import { NIGHTSHIFT_ALERT_ENTERED_PIPELINE_EVENT } from './alert_entered_pipeline_event';
import { NIGHTSHIFT_DECISION_TREE_CAUSAL_CHECK_EVENT } from './decision_tree_causal_check_event';
import { NIGHTSHIFT_INVESTIGATION_ENDED_EVENT } from './investigation_ended_event';
import { NightshiftTelemetryClient } from './client';
import type { NightshiftMetrics } from './otel_metrics';

describe('NightshiftTelemetryClient', () => {
  const logger = loggerMock.create();
  const analytics = {
    registerEventType: jest.fn(),
    reportEvent: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers and reports the two aggregate Semantic Memory events', () => {
    const client = setupNightshiftTelemetry({ analytics: analytics as never, logger });

    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: NIGHTSHIFT_SEMANTIC_MEMORY_MATERIALIZED_EVENT })
    );
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: NIGHTSHIFT_SEMANTIC_MEMORY_OPTIMIZED_EVENT })
    );

    client.reportSemanticMemoryMaterialized({
      agent_id: 'agent-1',
      conversation_id: 'conv-1',
      workflow_execution_id: 'exec-1',
      outcome: 'success',
      recalled_count: 2,
    });
    client.reportSemanticMemoryOptimized({
      agent_id: 'agent-1',
      conversation_id: 'conv-1',
      round_id: 'round-1',
      workflow_execution_id: 'exec-2',
      outcome: 'success',
      useful_count: 1,
    });

    expect(analytics.reportEvent).toHaveBeenNthCalledWith(
      1,
      NIGHTSHIFT_SEMANTIC_MEMORY_MATERIALIZED_EVENT,
      expect.objectContaining({ recalled_count: 2 })
    );
    expect(analytics.reportEvent).toHaveBeenNthCalledWith(
      2,
      NIGHTSHIFT_SEMANTIC_MEMORY_OPTIMIZED_EVENT,
      expect.objectContaining({ useful_count: 1 })
    );
  });

  it('registers and reports the online eval score event', () => {
    const client = setupNightshiftTelemetry({ analytics: analytics as never, logger });

    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: NIGHTSHIFT_ONLINE_EVAL_SCORE_EVENT })
    );

    const event = {
      investigation_id: 'conv-1',
      round_id: 'round-1',
      workflow_execution_id: 'exec-1',
      space_id: 'default',
      evaluator_set: 'reference_free',
      round_kind: 'initial' as const,
      graded_report: 'first_round' as const,
      scores: [{ evaluator_name: 'rca_quality', evaluator_version: '1.0.0', name: 'q', value: 1 }],
      evaluator_count: 1,
      failed_count: 0,
      skipped_count: 0,
      errors: [],
      explanations_included: false,
      investigation_started_at: '2026-10-28T10:00:00.000Z',
      scoring_duration_ms: 1200,
    };
    client.reportOnlineEvalScore(event);

    expect(analytics.reportEvent).toHaveBeenCalledWith(NIGHTSHIFT_ONLINE_EVAL_SCORE_EVENT, event);
  });

  it('registers the alert entered pipeline event', () => {
    setupNightshiftTelemetry({ analytics: analytics as never, logger });

    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: NIGHTSHIFT_ALERT_ENTERED_PIPELINE_EVENT })
    );
  });

  it('registers and reports the decision-tree causal check event', () => {
    const client = setupNightshiftTelemetry({ analytics: analytics as never, logger });

    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: NIGHTSHIFT_DECISION_TREE_CAUSAL_CHECK_EVENT })
    );

    const event = {
      agent_id: 'nightshift.investigation',
      conversation_id: 'conv-1',
      round_id: 'round-2',
      workflow_execution_id: 'exec-1',
      outcome: 'confirmed' as const,
      is_feedback: true,
      causal_confirmed: true,
      has_learning: true,
      tree_count: 1,
      opened_tree_count: 1,
      recorder_outcome: 'found' as const,
      recorder_has_confirmed_cause: true,
      duration_ms: 1450,
    };
    client.reportDecisionTreeCausalCheck(event);

    expect(analytics.reportEvent).toHaveBeenCalledWith(
      NIGHTSHIFT_DECISION_TREE_CAUSAL_CHECK_EVENT,
      event
    );
  });

  it('never fails the product operation when analytics reporting throws', () => {
    analytics.reportEvent.mockImplementation(() => {
      throw new Error('telemetry unavailable');
    });
    const client = setupNightshiftTelemetry({ analytics: analytics as never, logger });

    expect(() =>
      client.reportSemanticMemoryMaterialized({
        agent_id: 'agent-1',
        workflow_execution_id: 'exec-1',
        outcome: 'failure',
      })
    ).not.toThrow();
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('Failed to report'),
      expect.objectContaining({ error: expect.any(Error) })
    );
  });

  describe('OTel metrics', () => {
    beforeEach(() => {
      analytics.reportEvent.mockReset();
    });

    const endedEvent = {
      investigation_id: 'conv-1',
      workflow_execution_id: 'exec-1',
      outcome: 'completed' as const,
      duration_ms: 60_000,
    };

    const createMetrics = () =>
      ({
        recordInvestigationStarted: jest.fn(),
        recordInvestigationEnded: jest.fn(),
        recordOnlineEvalsRoundClassified: jest.fn(),
        recordOnlineEvalsStepFailed: jest.fn(),
        recordOnlineEvalScore: jest.fn(),
      }) as unknown as jest.Mocked<NightshiftMetrics>;

    it('records the metrics alongside the EBT event', () => {
      const metrics = createMetrics();
      const client = new NightshiftTelemetryClient(analytics as never, logger, metrics);

      client.reportInvestigationEnded(endedEvent);
      client.reportOnlineEvalsRoundClassified({ shouldScore: true, roundKind: 'initial' });

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        NIGHTSHIFT_INVESTIGATION_ENDED_EVENT,
        endedEvent
      );
      expect(metrics.recordInvestigationEnded).toHaveBeenCalledWith(endedEvent);
      expect(metrics.recordOnlineEvalsRoundClassified).toHaveBeenCalledWith({
        shouldScore: true,
        roundKind: 'initial',
      });
    });

    it('still reports the EBT event when recording metrics throws', () => {
      const metrics = createMetrics();
      metrics.recordInvestigationEnded.mockImplementation(() => {
        throw new Error('meter unavailable');
      });
      const client = new NightshiftTelemetryClient(analytics as never, logger, metrics);

      expect(() => client.reportInvestigationEnded(endedEvent)).not.toThrow();
      expect(analytics.reportEvent).toHaveBeenCalledWith(
        NIGHTSHIFT_INVESTIGATION_ENDED_EVENT,
        endedEvent
      );
      expect(logger.debug).toHaveBeenCalledWith(
        'Failed to record Nightshift metrics',
        expect.objectContaining({ error: expect.any(Error) })
      );
    });
  });
});
