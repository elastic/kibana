/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chatSystemIndex } from '@kbn/agent-builder-server';

/** Enough for the conversations decided in on one node, at one entry each. */
const DEFAULT_MAX_CACHED_CONVERSATIONS = 5_000;

/** Returns the agent a conversation runs on, or `undefined` when it cannot be read. */
export type ConversationAgentLookup = (conversationId: string) => Promise<string | undefined>;

const isNotFound = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } })?.meta?.statusCode === 404;

/**
 * Builds the lookup of a conversation's agent, kept in memory once read. A conversation's agent
 * does not change, so an answer never goes stale, and a conversation that sees many decisions
 * (an AlertZero Worker approving a batch, say) is read once per node rather than per decision.
 *
 * Reads only `agent_id`, as the internal user, so the answer does not depend on who decides.
 * Nothing is kept for a conversation that is missing or could not be read, so a later decision
 * reads it again. The oldest entry makes room once `maxSize` is reached.
 */
export const createConversationAgentLookup = ({
  esClient,
  logger,
  maxSize = DEFAULT_MAX_CACHED_CONVERSATIONS,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  maxSize?: number;
}): ConversationAgentLookup => {
  const agentIds = new Map<string, string>();

  return async (conversationId) => {
    const cached = agentIds.get(conversationId);
    if (cached !== undefined) {
      return cached;
    }

    let agentId: string | undefined;
    try {
      const { _source: source } = await esClient.get<{ agent_id?: string }>({
        index: chatSystemIndex('conversations'),
        id: conversationId,
        _source_includes: ['agent_id'],
      });
      agentId = source?.agent_id;
    } catch (error) {
      if (!isNotFound(error)) {
        logger.warn(`Could not read the agent of conversation [${conversationId}]: ${error}`);
      }
      return undefined;
    }
    if (agentId === undefined) {
      return undefined;
    }

    if (agentIds.size >= maxSize) {
      const oldest = agentIds.keys().next();
      if (!oldest.done) {
        agentIds.delete(oldest.value);
      }
    }
    agentIds.set(conversationId, agentId);
    return agentId;
  };
};
