/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type {
  Conversation,
  ConversationParentLink,
  ConversationRound,
} from '@kbn/agent-builder-common';
import { isToolCallStep } from '@kbn/agent-builder-common';
import type { ConversationSnapshotOutcome } from '@kbn/agent-builder-common/telemetry/agent_builder_events';
import type { AnalyticsService } from '../../../telemetry';
import { hasSizeLimitedResult } from '../runner/utils/enforce_result_size_limit';

/** Size above which a stored conversation is logged as a warning. */
export const CONVERSATION_SIZE_WARNING_BYTES = 10 * 1024 * 1024;

/** Size in bytes of each part of a conversation, serialized as JSON, and their sum. */
export interface ConversationSize {
  rounds: number;
  events: number;
  attachments: number;
  state: number;
  total: number;
}

/** What the tool calls in the rounds of a conversation add up to. */
export interface ToolResultStats {
  callCount: number;
  /** Tool calls whose stored results were cut by the storage limit. */
  truncatedCount: number;
  totalBytes: number;
  /** Size of the results of the largest tool call. */
  maxBytes: number;
}

/** A stored conversation as measured after an execution: sizes and counts, never content. */
export interface ConversationSnapshot {
  agentId: string;
  conversationId: string;
  parentConversation?: ConversationParentLink;
  executionId: string;
  outcome: ConversationSnapshotOutcome;
  roundCount: number;
  eventCount: number;
  attachmentVersionCount: number;
  toolResults: ToolResultStats;
  size: ConversationSize;
}

const jsonBytes = (value: unknown): number =>
  value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value), 'utf8');

const measureConversation = ({
  rounds,
  events,
  attachments,
  state,
}: Conversation): ConversationSize => {
  const sizes = {
    rounds: jsonBytes(rounds),
    events: jsonBytes(events),
    attachments: jsonBytes(attachments),
    state: jsonBytes(state),
  };
  return {
    ...sizes,
    total: sizes.rounds + sizes.events + sizes.attachments + sizes.state,
  };
};

const measureToolResults = (rounds: ConversationRound[]): ToolResultStats => {
  const stats: ToolResultStats = { callCount: 0, truncatedCount: 0, totalBytes: 0, maxBytes: 0 };
  for (const { results } of rounds.flatMap(({ steps }) => steps.filter(isToolCallStep))) {
    const bytes = jsonBytes(results);
    stats.callCount++;
    stats.totalBytes += bytes;
    stats.maxBytes = Math.max(stats.maxBytes, bytes);
    if (hasSizeLimitedResult(results)) {
      stats.truncatedCount++;
    }
  }
  return stats;
};

/** Reports what a stored conversation holds, and warns when it is very large. Never throws. */
export const reportConversationSnapshot = ({
  conversation,
  agentId,
  executionId,
  outcome,
  analyticsService,
  logger,
}: {
  conversation: Conversation;
  agentId: string;
  executionId: string;
  outcome: ConversationSnapshotOutcome;
  analyticsService?: AnalyticsService;
  logger: Logger;
}): void => {
  try {
    const size = measureConversation(conversation);
    const toolResults = measureToolResults(conversation.rounds);
    const roundCount = conversation.rounds.length;
    const eventCount = conversation.events?.length ?? 0;
    const attachmentVersionCount = (conversation.attachments ?? []).reduce(
      (count, { versions }) => count + versions.length,
      0
    );

    if (size.total > CONVERSATION_SIZE_WARNING_BYTES) {
      logger.warn(
        `Conversation ${conversation.id} is very large after execution ${executionId}: ${size.total} bytes (rounds=${size.rounds}, events=${size.events}, attachments=${size.attachments}, state=${size.state}, tool_results=${toolResults.totalBytes}, round_count=${roundCount}, event_count=${eventCount}, attachment_versions=${attachmentVersionCount})`
      );
    }

    analyticsService?.reportConversationSnapshot({
      agentId,
      conversationId: conversation.id,
      parentConversation: conversation.parent_conversation,
      executionId,
      outcome,
      roundCount,
      eventCount,
      attachmentVersionCount,
      toolResults,
      size,
    });
  } catch (error) {
    logger.debug(`Failed to report the snapshot of conversation ${conversation.id}: ${error}`);
  }
};
