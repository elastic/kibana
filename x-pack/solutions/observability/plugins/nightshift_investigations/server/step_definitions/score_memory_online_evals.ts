/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MEMORY_READ_JUDGE_VERSION,
  MEMORY_WRITE_JUDGE_VERSION,
  READ_JUDGE_EVALUATOR_NAME,
  WRITE_JUDGE_EVALUATOR_NAME,
} from '@kbn/nightshift-investigation-evaluators';
import { createHash } from 'crypto';
import { ConversationRoundStepType, type ConversationRound } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { EvaluateFn, EvidenceRound } from '@kbn/evals-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { z } from '@kbn/zod/v4';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import {
  extractWorkspaceReads,
  loadInvestigationRound,
  parseRoundAliasIndex,
  type AppliedWriteRecord,
  type InvestigationRoundKind,
} from '../investigation_round';
import { buildOnlineEvalScoreEvent, type EvaluateResult } from '../online_evals/build_score_event';
import type { NightshiftTelemetryClient } from '../telemetry';
import { toDeterministicTraceId, withNightshiftBackgroundSpan } from '../tracing';
import {
  scoreMemoryOnlineEvalsStepCommonDefinition,
  scoreMemoryOnlineEvalsStepInputSchema,
  type scoreMemoryOnlineEvalsStepSkipReasonSchema,
} from '../../common/workflows/steps/score_memory_online_evals';

export const MEMORY_EVALUATOR_SET = 'memory';
const MAX_EVIDENCE_TOOL_CALLS = 200;

type ScoreMemoryInput = z.infer<typeof scoreMemoryOnlineEvalsStepInputSchema>;

type SkipReason = z.infer<typeof scoreMemoryOnlineEvalsStepSkipReasonSchema>;

/**
 * Deterministic hash-based subsampling in `[0, 1]` so a round is consistently sampled or skipped
 * for a given `sampleRate`.
 */
export const shouldSampleRound = (seed: string, sampleRate: number): boolean => {
  if (sampleRate >= 1) return true;
  if (sampleRate <= 0) return false;
  const digest = createHash('sha256').update(seed, 'utf8').digest();
  const fraction = digest.readUInt32BE(0) / 0xffffffff;
  return fraction < sampleRate;
};

export const buildMemoryJudgeEvidenceRound = (round?: ConversationRound): EvidenceRound => {
  if (!round) {
    return {
      input: { message: '' },
      steps: [],
      response: { message: '' },
    };
  }

  const toolCalls = round.steps.flatMap((step) =>
    step.type === ConversationRoundStepType.toolCall
      ? [
          {
            tool_call_id: step.tool_call_id,
            tool_id: step.tool_id,
            arguments: step.params,
            result: step.results,
          },
        ]
      : []
  );

  return {
    input: { message: round.input?.message ?? '' },
    steps: toolCalls.slice(0, MAX_EVIDENCE_TOOL_CALLS),
    response: { message: round.response?.message ?? '' },
  };
};

export const scoreMemoryOnlineEvalsStepDefinition = ({
  getAgentBuilder,
  getEvaluate,
  getSavedObjects,
  getUiSettings,
  isPaused,
  shouldIncludeExplanations,
  telemetry,
  logger,
  isEnabled,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  /** The evals plugin's `evaluate()`; absent when the evals plugin is not loaded. */
  getEvaluate: () => EvaluateFn | undefined;
  getSavedObjects?: () => CoreStart['savedObjects'] | undefined;
  getUiSettings?: () => CoreStart['uiSettings'] | undefined;
  /** The `nightshift.onlineEvals.paused` kill switch. */
  isPaused: () => boolean;
  /** The `nightshift.onlineEvals.includeExplanations` flag. */
  shouldIncludeExplanations: () => boolean;
  telemetry: Pick<NightshiftTelemetryClient, 'reportOnlineEvalScore'>;
  logger: Logger;
  isEnabled?: () => boolean;
}) =>
  createServerStepDefinition({
    ...scoreMemoryOnlineEvalsStepCommonDefinition,
    handler: async (context) => {
      const input: ScoreMemoryInput = scoreMemoryOnlineEvalsStepInputSchema.parse(context.input);
      const skip = (skipReason: SkipReason) => ({
        output: { scored: false, skip_reason: skipReason },
      });

      if (isEnabled && !isEnabled()) {
        return skip('disabled');
      }
      const evaluate = getEvaluate();
      if (!evaluate) {
        return skip('evals_unavailable');
      }
      if (isPaused()) {
        return skip('paused');
      }

      const { workflow, execution } = context.contextManager.getContext();
      const request: KibanaRequest = context.contextManager.getFakeRequest();
      const conversationId = input.conversation_id?.trim() || undefined;
      const requestedRoundId = input.round_id?.trim() || undefined;
      let agentId = input.agent_id?.trim() || undefined;

      // Resolve the investigation round using the shared round loader so selectors ('first', '0',
      // 'last', UUIDs) match the optimizer steps and reads are derived even if an optimizer branch failed.
      const loadedRound = await loadInvestigationRound({
        agentBuilder: getAgentBuilder(),
        request,
        conversationId,
        roundId:
          requestedRoundId ??
          (conversationId && input.round_index === undefined ? 'last' : undefined),
        roundIndex: input.round_index,
        fallbackToolCalls: (input.tool_calls ?? []) as InvestigationToolCall[],
        fallbackToolResults: input.tool_results ?? [],
        logger: context.logger,
        signal: context.abortSignal,
        retryDelaysMs: [0],
      });
      const transcriptReads = extractWorkspaceReads(loadedRound.steps);

      let round: ConversationRound | undefined;
      const agentBuilder = getAgentBuilder();
      if (agentBuilder && conversationId && loadedRound.source === 'persisted_round') {
        try {
          const conversations = await agentBuilder.conversations.getScopedClient({ request });
          const conversation = await conversations.get(conversationId);
          agentId = agentId || conversation.agent_id;
          round =
            loadedRound.roundIndex !== undefined
              ? conversation.rounds[loadedRound.roundIndex]
              : conversation.rounds.find(({ id }) => id === loadedRound.roundId);
        } catch (error) {
          // Conversation already loaded by loadInvestigationRound; fall back to loadedRound metadata.
          context.logger.debug(
            `Memory online evals could not read conversation "${conversationId}" for round evidence: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }

      const appliedWrites = [
        ...(input.wiki_applied_writes ?? []),
        ...(input.memory_applied_writes ?? []),
        ...(input.decision_tree_applied_writes ?? []),
      ] as AppliedWriteRecord[];

      // The read judge only scores workspace Semantic Memories: the candidate set is the recalled
      // memories, not every Wiki page or Decision Tree in the store.
      const explicitOpenedIds = (input.memory_opened_ids ?? []).filter(Boolean);
      const recalledIds = [...new Set((input.recalled_ids ?? []).filter(Boolean))];
      const openedIds = [
        ...new Set([...explicitOpenedIds, ...transcriptReads.memoryIds].filter(Boolean)),
      ];

      // When the conversation is unreadable (e.g. a private conversation), the round loader
      // returns an empty step list and the optimizers skip without returning `opened_ids`.
      // Skip the read evaluator in that case rather than scoring recalled IDs against an empty
      // read set.
      const readEvidenceAvailable =
        loadedRound.source !== 'conversation_unreadable' || explicitOpenedIds.length > 0;

      const evaluators: Array<{ name: string; version: string }> = [];
      if (readEvidenceAvailable && recalledIds.length > 0) {
        evaluators.push({
          name: READ_JUDGE_EVALUATOR_NAME,
          version: MEMORY_READ_JUDGE_VERSION,
        });
      }
      if (appliedWrites.length > 0) {
        evaluators.push({
          name: WRITE_JUDGE_EVALUATOR_NAME,
          version: MEMORY_WRITE_JUDGE_VERSION,
        });
      }
      if (evaluators.length === 0) {
        return skip('nothing_to_score');
      }

      const resolvedRoundId =
        loadedRound.source === 'persisted_round'
          ? loadedRound.roundId || undefined
          : requestedRoundId && parseRoundAliasIndex(requestedRoundId) === undefined
            ? requestedRoundId
            : undefined;
      const sampleSeed =
        input.background_trace_id ||
        (conversationId && resolvedRoundId ? `${conversationId}:${resolvedRoundId}` : execution.id);
      if (!shouldSampleRound(sampleSeed, input.sample_rate ?? 1.0)) {
        return skip('not_sampled');
      }

      const scoringStartedAt = Date.now();
      const roundTraceId = loadedRound.traceId;
      const roundKind: InvestigationRoundKind =
        loadedRound.roundIndex !== undefined && loadedRound.roundIndex > 0
          ? 'follow_up'
          : 'initial';

      const judgeTraceId = toDeterministicTraceId(input.background_trace_id || execution.id);
      let results: EvaluateResult[] = [];

      await withNightshiftBackgroundSpan(
        {
          name: 'nightshift.memoryJudge',
          traceId: judgeTraceId,
          foregroundTraceId: roundTraceId,
          roundId: resolvedRoundId,
          conversationId,
          spaceId: workflow.spaceId,
          workflowExecutionId: execution.id,
          request,
          getSavedObjects,
          getUiSettings,
          logger,
          attributes: {
            'nightshift.evaluator_set': MEMORY_EVALUATOR_SET,
          },
        },
        async () => {
          try {
            results = await evaluate({
              request,
              spaceId: workflow.spaceId,
              evaluators,
              // Joins each judge call's EIS charge to this score event's `workflow_execution_id`.
              interactionId: execution.id,
              evidence: {
                round: buildMemoryJudgeEvidenceRound(round),
                reference_data: {
                  recalled_ids: recalledIds,
                  opened_ids: openedIds,
                  applied_writes: appliedWrites,
                },
              },
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            context.logger.warn(
              `Memory online evals failed to score execution "${execution.id}": ${message}`
            );
            results = evaluators.map((ev) => ({
              status: 'error' as const,
              evaluator: {
                name: ev.name,
                version: ev.version,
                kind: 'code' as const,
              },
              error: { message },
            }));
          }
        }
      );

      const startedAt =
        loadedRound.startedAt ?? round?.started_at ?? new Date(scoringStartedAt).toISOString();
      const startMs = round?.started_at ? Date.parse(round.started_at) : Number.NaN;
      const endedAt =
        Number.isFinite(startMs) &&
        typeof round?.time_to_last_token === 'number' &&
        Number.isFinite(round.time_to_last_token) &&
        round.time_to_last_token > 0
          ? new Date(startMs + round.time_to_last_token).toISOString()
          : undefined;

      const event = buildOnlineEvalScoreEvent({
        metadata: {
          investigation_id: conversationId ?? execution.id,
          round_id: resolvedRoundId ?? execution.id,
          ...(roundTraceId ? { round_trace_id: roundTraceId } : {}),
          ...(judgeTraceId ? { judge_trace_id: judgeTraceId } : {}),
          workflow_execution_id: execution.id,
          space_id: workflow.spaceId,
          ...(agentId ? { agent_id: agentId } : {}),
          evaluator_set: MEMORY_EVALUATOR_SET,
          round_kind: roundKind,
          graded_report: 'current',
          investigation_started_at: startedAt,
          ...(endedAt ? { investigation_ended_at: endedAt } : {}),
          scoring_duration_ms: Date.now() - scoringStartedAt,
        },
        results,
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
    },
  });
