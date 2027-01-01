/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { ConversationRound } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { EvaluateEvidence, EvaluateFn } from '@kbn/evals-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { buildOnlineEvalsEvidence } from '../online_evals/build_evidence';
import { buildOnlineEvalScoreEvent, type EvaluateResult } from '../online_evals/build_score_event';
import { withNightshiftBackgroundSpan } from '../tracing';
import { OnlineEvalsStepError, reportOnlineEvalsStepFailure } from '../online_evals/step_failure';
import type { NightshiftTelemetryClient } from '../telemetry';
import {
  scoreOnlineEvalsRoundStepCommonDefinition,
  scoreOnlineEvalsRoundStepInputSchema,
  type scoreOnlineEvalsRoundStepSkipReasonSchema,
} from '../../common/workflows/steps/score_online_evals_round';

type ScoreInput = z.infer<typeof scoreOnlineEvalsRoundStepInputSchema>;

type SkipReason = z.infer<typeof scoreOnlineEvalsRoundStepSkipReasonSchema>;

const skip = (skipReason: SkipReason) => ({
  output: { scored: false, skip_reason: skipReason },
});

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Wider than a workflow execution id (a UUID), and every character is safe in a header value. */
const EXECUTION_ID_PATTERN = /^[\w.:-]+$/;

/**
 * The interaction id judge calls send. The investigation's main agent calls carry its run as
 * theirs, so judge charges join them directly in metering. A run started without a usable one
 * falls back to this scoring run, which its score event maps to the investigation; a value that
 * can't go in a header would fail every judge call rather than only lose the join.
 */
const getJudgeInteractionId = (
  investigationExecutionId: string | undefined,
  scoringExecutionId: string
): string =>
  investigationExecutionId && EXECUTION_ID_PATTERN.test(investigationExecutionId)
    ? investigationExecutionId
    : scoringExecutionId;

/**
 * The round the judges grade. `first_round` is the investigation's first round, whatever round is
 * being scored, and a recovery round graded that way is the ground truth, never graded itself;
 * `current` is the round being scored, which for a recovery is graded on its own analysis.
 */
const getGradedRound = (
  input: ScoreInput,
  rounds: ConversationRound[],
  round: ConversationRound
): ConversationRound => {
  if (input.graded_report === 'first_round') {
    // A recovery that is the first round, or read before it was saved, would grade itself.
    if (input.round_kind === 'alert_recovery' && rounds[0].id === round.id) {
      throw new OnlineEvalsStepError(
        'invalid_input',
        'Cannot grade an alert recovery against itself: it is the first round'
      );
    }
    return rounds[0];
  }
  // The round itself is graded. An alert recovery is the ground truth for first-round judges, but
  // judges of the recovery round's own analysis grade it too.
  if (input.graded_report === 'current') {
    return round;
  }
  throw new OnlineEvalsStepError(
    'invalid_input',
    `Cannot grade the ${input.graded_report} report of a ${input.round_kind} round`
  );
};

/**
 * Reads the round to score and the round the judges grade. Throws a coded error, reported as a
 * step failure, when it can't.
 */
const readRound = async ({
  input,
  getAgentBuilder,
  request,
}: {
  input: ScoreInput;
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  request: KibanaRequest;
}): Promise<{
  agentId: string;
  round: ConversationRound;
  gradedRound: ConversationRound;
  earlierRounds: ConversationRound[];
}> => {
  const agentBuilder = getAgentBuilder();
  if (!agentBuilder) {
    throw new OnlineEvalsStepError(
      'agent_builder_unavailable',
      'Agent Builder is not available, so the investigation cannot be read'
    );
  }
  const conversation = await agentBuilder.conversations
    .getScopedClient({ request })
    .then((conversations) => conversations.get(input.investigation_id))
    .catch((error) => {
      throw new OnlineEvalsStepError('investigation_unavailable', getErrorMessage(error));
    });
  const round = conversation.rounds.find(({ id }) => id === input.round_id);
  if (!round) {
    throw new OnlineEvalsStepError(
      'round_not_found',
      `Round "${input.round_id}" not found in the investigation`
    );
  }
  return {
    agentId: conversation.agent_id,
    round,
    gradedRound: getGradedRound(input, conversation.rounds, round),
    // The conversation already holds the earlier rounds, so judges that revisit them get them here.
    earlierRounds: conversation.rounds.slice(
      0,
      conversation.rounds.findIndex(({ id }) => id === round.id)
    ),
  };
};

/** Resolves the judge model. Throws a coded error, reported as a step failure, when it can't. */
const resolveJudge = async (
  resolveJudgeConnectorId: (request: KibanaRequest) => Promise<string>,
  request: KibanaRequest
): Promise<string> => {
  try {
    return await resolveJudgeConnectorId(request);
  } catch (error) {
    throw new OnlineEvalsStepError('judge_model_unavailable', getErrorMessage(error));
  }
};

/**
 * Runs the judges on the evidence. An `evaluate()` that throws is reported in the score event as
 * every evaluator failing, rather than as a failed step.
 */
const runJudges = async ({
  input,
  evidence,
  judgeConnectorId,
  evaluate,
  request,
  spaceId,
  interactionId,
  logger,
}: {
  input: ScoreInput;
  evidence: EvaluateEvidence;
  judgeConnectorId: string;
  evaluate: EvaluateFn;
  request: KibanaRequest;
  spaceId: string;
  /** Sent on every judge call, so its EIS charge can be attributed. */
  interactionId: string;
  logger: { warn(message: string): void };
}): Promise<{ results: EvaluateResult[]; failedEvaluators: ScoreInput['evaluators'] }> => {
  try {
    const results = await evaluate({
      request,
      spaceId,
      evidence,
      evaluators: input.evaluators.map((evaluator) => ({
        ...evaluator,
        connector_id: judgeConnectorId,
      })),
      interactionId,
    });
    return { results, failedEvaluators: [] };
  } catch (error) {
    logger.warn(
      `Online evals could not score round "${input.round_id}" of investigation "${
        input.investigation_id
      }": ${getErrorMessage(error)}`
    );
    return { results: [], failedEvaluators: input.evaluators };
  }
};

export const scoreOnlineEvalsRoundStepDefinition = ({
  getAgentBuilder,
  getEvaluate,
  resolveJudgeConnectorId,
  isPaused,
  shouldIncludeExplanations,
  telemetry,
  getSavedObjects,
  getUiSettings,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  /** The evals plugin's `evaluate()`; absent when the evals plugin isn't loaded. */
  getEvaluate: () => EvaluateFn | undefined;
  /** The connector every judge calls, resolved through Nightshift's model config. */
  resolveJudgeConnectorId: (request: KibanaRequest) => Promise<string>;
  /** The `nightshift.onlineEvals.paused` kill switch. */
  isPaused: () => boolean;
  /** The `nightshift.onlineEvals.includeExplanations` flag. */
  shouldIncludeExplanations: () => boolean;
  telemetry: NightshiftTelemetryClient;
  getSavedObjects?: () => CoreStart['savedObjects'] | undefined;
  getUiSettings?: () => CoreStart['uiSettings'] | undefined;
}) =>
  createServerStepDefinition({
    ...scoreOnlineEvalsRoundStepCommonDefinition,
    handler: async (context) => {
      const evaluate = getEvaluate();
      if (!evaluate) {
        return skip('evals_unavailable');
      }
      if (isPaused()) {
        return skip('paused');
      }

      try {
        const input = scoreOnlineEvalsRoundStepInputSchema.parse(context.input);
        const scoringStartedAt = Date.now();
        const { workflow, execution } = context.contextManager.getContext();

        const request = context.contextManager.getFakeRequest();

        const { agentId, round, gradedRound, earlierRounds } = await readRound({
          input,
          getAgentBuilder,
          request,
        });
        // A round resumed after human-in-the-loop has one trace per execution; the latest is the
        // one whose response the user sees.
        const roundTraceId = Array.isArray(round.trace_id) ? round.trace_id.at(-1) : round.trace_id;
        const judgeConnectorId = await resolveJudge(resolveJudgeConnectorId, request);
        // Joins the round's trace so the judges show up in the conversation trace flyout.
        const { results, failedEvaluators } = await withNightshiftBackgroundSpan(
          {
            name: 'nightshift.onlineEvals.score',
            traceId: execution.id,
            foregroundTraceId: roundTraceId,
            roundId: input.round_id,
            conversationId: input.investigation_id,
            spaceId: workflow.spaceId,
            workflowExecutionId: execution.id,
            request,
            getSavedObjects,
            getUiSettings,
            logger: context.logger,
            attributes: {
              'nightshift.evaluator_set': input.evaluator_set,
              'nightshift.round_kind': input.round_kind,
            },
          },
          () =>
            runJudges({
              input,
              evidence: buildOnlineEvalsEvidence({
                round: gradedRound,
                // Only first-round judges read the recovery as ground truth.
                alertOutcome:
                  input.round_kind === 'alert_recovery' && input.graded_report === 'first_round'
                    ? round.response.message
                    : undefined,
                // A recovery round's own analysis is judged against what the rounds before it said.
                earlierRounds:
                  input.round_kind === 'alert_recovery' && input.graded_report === 'current'
                    ? earlierRounds
                    : undefined,
              }),
              judgeConnectorId,
              evaluate,
              request,
              spaceId: workflow.spaceId,
              interactionId: getJudgeInteractionId(input.investigation_execution_id, execution.id),
              logger: context.logger,
            })
        );

        const event = buildOnlineEvalScoreEvent({
          metadata: {
            investigation_id: input.investigation_id,
            round_id: input.round_id,
            ...(roundTraceId ? { round_trace_id: roundTraceId } : {}),
            workflow_execution_id: execution.id,
            ...(input.investigation_execution_id
              ? { investigation_execution_id: input.investigation_execution_id }
              : {}),
            space_id: workflow.spaceId,
            agent_id: agentId,
            evaluator_set: input.evaluator_set,
            round_kind: input.round_kind,
            graded_report: input.graded_report,
            ...(input.entry_point ? { entry_point: input.entry_point } : {}),
            ...(input.alert_rule_type ? { alert_rule_type: input.alert_rule_type } : {}),
            judge_connector_id: judgeConnectorId,
            investigation_started_at: input.investigation_started_at,
            ...(input.investigation_ended_at
              ? { investigation_ended_at: input.investigation_ended_at }
              : {}),
            scoring_duration_ms: Date.now() - scoringStartedAt,
          },
          results,
          failedEvaluators,
          includeExplanations: shouldIncludeExplanations(),
        });
        telemetry.reportOnlineEvalScore(event);

        return {
          output: {
            scored: true,
            evaluator_count: event.evaluator_count,
            failed_count: event.failed_count,
            skipped_count: event.skipped_count,
          },
        };
      } catch (error) {
        reportOnlineEvalsStepFailure({ step: 'score', error, context, telemetry });
        return skip('scoring_failed');
      }
    },
  });
