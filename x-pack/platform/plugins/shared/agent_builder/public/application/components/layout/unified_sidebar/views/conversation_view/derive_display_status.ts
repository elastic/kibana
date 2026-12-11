/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationDisplayStatus, ConversationRoundStatus } from '@kbn/agent-builder-common';

const ROLLUP_STATUS_PRIORITY: readonly ConversationDisplayStatus[] = [
  ConversationDisplayStatus.inProgress,
  ConversationDisplayStatus.awaitingPrompt,
  ConversationDisplayStatus.error,
  ConversationDisplayStatus.unread,
];

export const deriveDisplayStatus = (
  conversation: { read?: boolean; status?: ConversationRoundStatus },
  isStreaming: boolean,
  isActive: boolean
): ConversationDisplayStatus | undefined => {
  if (isStreaming || conversation.status === ConversationRoundStatus.inProgress) {
    return ConversationDisplayStatus.inProgress;
  }
  if (conversation.status === ConversationRoundStatus.awaitingPrompt) {
    return ConversationDisplayStatus.awaitingPrompt;
  }
  if (conversation.read === false && !isActive) {
    return ConversationDisplayStatus.unread;
  }
  return isActive ? undefined : ConversationDisplayStatus.read;
};

/**
 * Computes the status shown on a collapsed parent conversation by rolling up
 * high-priority statuses from its nested threads.
 *
 * @param parentStatus - Status derived for the parent conversation itself.
 * @param threadStatuses - Statuses derived for each nested thread.
 * @returns The highest-priority status across the parent and its threads, or `parentStatus` if no thread has an actionable status.
 */
export const deriveRolledUpDisplayStatus = (
  parentStatus: ConversationDisplayStatus | undefined,
  threadStatuses: ReadonlyArray<ConversationDisplayStatus | undefined>
): ConversationDisplayStatus | undefined => {
  for (const status of ROLLUP_STATUS_PRIORITY) {
    if (parentStatus === status || threadStatuses.includes(status)) {
      return status;
    }
  }
  return parentStatus;
};
