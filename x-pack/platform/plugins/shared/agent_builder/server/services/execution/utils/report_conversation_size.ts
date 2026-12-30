/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { Conversation } from '@kbn/agent-builder-common';
import type { AnalyticsService } from '../../../telemetry';

/** Estimated size above which a stored conversation is logged as a warning. */
export const CONVERSATION_SIZE_WARNING_BYTES = 10 * 1024 * 1024;

/** Estimated size in bytes of each part of a conversation, and their sum. */
export interface ConversationSize {
  rounds: number;
  events: number;
  attachments: number;
  state: number;
  total: number;
}

const NULL_BYTES = 4;

/**
 * Estimates the size of `value` as UTF-8 JSON without serializing it, so measuring a very large
 * conversation does not allocate a copy of it. Characters added by escaping are not counted.
 */
export const estimateJsonBytes = (value: unknown): number => {
  if (value === undefined) {
    return 0;
  }
  if (value === null) {
    return NULL_BYTES;
  }
  if (typeof value === 'string') {
    return Buffer.byteLength(value, 'utf8') + 2;
  }
  if (typeof value !== 'object') {
    return String(value).length;
  }

  let bytes = 2;
  let count = 0;
  if (Array.isArray(value)) {
    for (const item of value) {
      bytes += item === undefined ? NULL_BYTES : estimateJsonBytes(item);
      count++;
    }
  } else {
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) {
        // the quotes around the key, and the colon
        bytes += Buffer.byteLength(key, 'utf8') + 3 + estimateJsonBytes(item);
        count++;
      }
    }
  }
  return bytes + Math.max(0, count - 1);
};

const measureConversation = ({
  rounds,
  events,
  attachments,
  state,
}: Conversation): ConversationSize => {
  const sizes = {
    rounds: estimateJsonBytes(rounds),
    events: estimateJsonBytes(events),
    attachments: estimateJsonBytes(attachments),
    state: estimateJsonBytes(state),
  };
  return {
    ...sizes,
    total: sizes.rounds + sizes.events + sizes.attachments + sizes.state,
  };
};

/** Reports the size of a stored conversation, and warns when it is very large. Never throws. */
export const reportConversationSize = ({
  conversation,
  agentId,
  executionId,
  analyticsService,
  logger,
}: {
  conversation: Conversation;
  agentId: string;
  executionId: string;
  analyticsService?: AnalyticsService;
  logger: Logger;
}): void => {
  try {
    const size = measureConversation(conversation);
    const roundCount = conversation.rounds.length;
    const attachmentVersionCount = (conversation.attachments ?? []).reduce(
      (count, { versions }) => count + versions.length,
      0
    );

    if (size.total > CONVERSATION_SIZE_WARNING_BYTES) {
      logger.warn(
        `Conversation ${conversation.id} is very large after execution ${executionId}: ~${size.total} bytes (rounds=${size.rounds}, events=${size.events}, attachments=${size.attachments}, state=${size.state}, round_count=${roundCount}, attachment_versions=${attachmentVersionCount})`
      );
    }

    analyticsService?.reportConversationSize({
      agentId,
      conversationId: conversation.id,
      executionId,
      roundCount,
      attachmentVersionCount,
      size,
    });
  } catch (error) {
    logger.debug(`Failed to report the size of conversation ${conversation.id}: ${error}`);
  }
};
