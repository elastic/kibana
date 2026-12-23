/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { resolveRound, type RoundResolution } from '../investigation_round';
import { OnlineEvalsStepError, reportOnlineEvalsStepFailure } from '../online_evals/step_failure';
import type { NightshiftTelemetryClient } from '../telemetry';
import {
  classifyOnlineEvalsRoundStepCommonDefinition,
  classifyOnlineEvalsRoundStepInputSchema,
  type classifyOnlineEvalsRoundStepSkipReasonSchema,
} from '../../common/workflows/steps/classify_online_evals_round';

type SkipReason = z.infer<typeof classifyOnlineEvalsRoundStepSkipReasonSchema>;

/**
 * Scores initial rounds and every alert recovery. Follow-ups aren't scored yet: telling a
 * follow-up that changes the root cause from a question or Slack chatter comes with follow-up
 * scoring.
 */
const getRoundSkipReason = ({ roundKind }: RoundResolution): SkipReason | undefined => {
  // A recovery that leaves no confirmed cause is still scored: it may refute the first round's
  // cause, or show the alert was benign. Each alert-outcome judge decides whether it applies.
  if (roundKind === 'follow_up') {
    return 'follow_up_not_scored';
  }
  return undefined;
};

const skip = (skipReason: SkipReason) => ({
  output: { should_score: false, skip_reason: skipReason },
});

export const classifyOnlineEvalsRoundStepDefinition = ({
  getAgentBuilder,
  isEvalsAvailable,
  isPaused,
  telemetry,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  /** Whether the evals plugin is loaded; it is an optional dependency. */
  isEvalsAvailable: () => boolean;
  /** The `nightshift.onlineEvals.paused` kill switch. */
  isPaused: () => boolean;
  telemetry: NightshiftTelemetryClient;
}) =>
  createServerStepDefinition({
    ...classifyOnlineEvalsRoundStepCommonDefinition,
    handler: async (context) => {
      if (!isEvalsAvailable()) {
        return skip('evals_unavailable');
      }
      if (isPaused()) {
        return skip('paused');
      }

      try {
        const input = classifyOnlineEvalsRoundStepInputSchema.parse(context.input);
        const agentBuilder = getAgentBuilder();
        if (!agentBuilder) {
          throw new OnlineEvalsStepError(
            'agent_builder_unavailable',
            'Agent Builder is not available, so the investigation cannot be read'
          );
        }
        const conversation = await agentBuilder.conversations
          .getScopedClient({ request: context.contextManager.getFakeRequest() })
          .then((conversations) => conversations.get(input.investigation_id))
          .catch((error) => {
            throw new OnlineEvalsStepError(
              'investigation_unavailable',
              error instanceof Error ? error.message : String(error)
            );
          });

        // Runs after the agent's round, so the latest round is the one this run created.
        const resolution = resolveRound(conversation, {
          followUp: input.follow_up || undefined,
          runStartedAt: input.investigation_started_at,
        });
        if (!resolution) {
          return skip('no_round');
        }

        const { roundKind, roundId, outcome } = resolution;
        const roundOutput = {
          round_kind: roundKind,
          round_id: roundId,
          root_cause_outcome: outcome,
        };

        const skipReason = getRoundSkipReason(resolution);
        telemetry.reportOnlineEvalsRoundClassified({
          shouldScore: skipReason === undefined,
          roundKind,
        });
        return skipReason
          ? { output: { should_score: false, ...roundOutput, skip_reason: skipReason } }
          : { output: { should_score: true, ...roundOutput } };
      } catch (error) {
        // Runs inside the investigation workflow, so a failure here must never fail the investigation.
        reportOnlineEvalsStepFailure({ step: 'classify_round', error, context, telemetry });
        return skip('classification_failed');
      }
    },
  });
