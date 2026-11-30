/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationWithoutRoundsWithPermissions } from '@kbn/agent-builder-common';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/core/server';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { InvestigationRecord } from '../build_trail';

/**
 * The batch executions an Investigation lists; a lone string is read as a one-item list, anything
 * else (absent, malformed) as none. Only `buildTrail` uses them, to tell a proposal this batch
 * minted from one it joined, and an empty list is no evidence of a join; they never choose an
 * alert's batch, because for a joined alert they name the owner's batch.
 */
const toWorkflowExecutionIds = (value: unknown): string[] => {
  if (typeof value === 'string') return value.length > 0 ? [value] : [];
  return Array.isArray(value) && value.every((item): item is string => typeof item === 'string')
    ? value
    : [];
};

const toRecord = ({
  title,
  metadata,
}: ConversationWithoutRoundsWithPermissions): InvestigationRecord => ({
  status: 'ok',
  title,
  investigationStatus: typeof metadata?.status === 'string' ? metadata.status : undefined,
  workflowExecutionIds: toWorkflowExecutionIds(metadata?.workflow_execution_ids),
});

/**
 * Reads the Investigations with the caller's own conversations client, in one request. A read that
 * throws, or an id the client does not return (missing or not visible), is `unavailable`: the trail
 * still renders. The error text stays in the log.
 */
export const readInvestigations = async (
  conversations: ConversationPublicClient,
  conversationIds: string[],
  logger: Logger
): Promise<Map<string, InvestigationRecord>> => {
  const records = new Map<string, InvestigationRecord>();
  const ids = [...new Set(conversationIds)];
  if (ids.length === 0) return records;

  let found: Map<string, ConversationWithoutRoundsWithPermissions>;
  try {
    found = await conversations.bulkGet(ids);
  } catch (error) {
    logger.warn(`Trail: could not read ${ids.length} Investigation(s): ${error}`);
    for (const id of ids) {
      records.set(id, {
        status: 'unavailable',
        reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationUnreadable,
      });
    }
    return records;
  }

  for (const id of ids) {
    const conversation = found.get(id);
    records.set(
      id,
      conversation
        ? toRecord(conversation)
        : { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationNotFound }
    );
  }
  return records;
};
