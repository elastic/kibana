/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { resolveRound, type RoundResolution } from '../investigation_round';
import { OnlineEvalsStepError } from './step_failure';

export const CLASSIFY_ROUND_SKIP_REASONS = [
  'evals_unavailable',
  'paused',
  'no_round',
  'follow_up_not_scored',
  'classification_failed',
] as const;

export type ClassifyRoundSkipReason = (typeof CLASSIFY_ROUND_SKIP_REASONS)[number];

export interface ClassifyRoundOutput {
  should_score: boolean;
  round_kind?: RoundResolution['roundKind'];
  round_id?: string;
  root_cause_outcome?: RoundResolution['outcome'];
  skip_reason?: ClassifyRoundSkipReason;
}

export const skipClassification = (skipReason: ClassifyRoundSkipReason) => ({
  should_score: false,
  skip_reason: skipReason,
});

const getRoundSkipReason = ({ roundKind }: RoundResolution): ClassifyRoundSkipReason | undefined =>
  roundKind === 'follow_up' ? 'follow_up_not_scored' : undefined;

export const classifyRound = async ({
  getAgentBuilder,
  request,
  investigationId,
  followUp,
  runStartedAt,
  roundId,
}: {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  request: KibanaRequest;
  investigationId: string;
  followUp?: string;
  runStartedAt?: string;
  roundId?: string;
}): Promise<ClassifyRoundOutput> => {
  const agentBuilder = getAgentBuilder();
  if (!agentBuilder) {
    throw new OnlineEvalsStepError(
      'agent_builder_unavailable',
      'Agent Builder is not available, so the investigation cannot be read'
    );
  }
  const conversation = await agentBuilder.conversations
    .getScopedClient({ request })
    .then((conversations) => conversations.get(investigationId))
    .catch((error) => {
      throw new OnlineEvalsStepError(
        'investigation_unavailable',
        error instanceof Error ? error.message : String(error)
      );
    });

  const resolution = resolveRound(conversation, {
    followUp: followUp || undefined,
    runStartedAt,
    roundId,
  });
  if (!resolution) {
    return skipClassification('no_round');
  }

  const { roundKind, roundId: resolvedRoundId, outcome } = resolution;
  const roundOutput = {
    round_kind: roundKind,
    round_id: resolvedRoundId,
    root_cause_outcome: outcome,
  };
  const skipReason = getRoundSkipReason(resolution);
  return skipReason
    ? { should_score: false, ...roundOutput, skip_reason: skipReason }
    : { should_score: true, ...roundOutput };
};
