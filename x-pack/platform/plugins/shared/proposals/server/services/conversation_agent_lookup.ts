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

export interface ConversationAgentLookup {
  /** The agent a conversation runs on, or `undefined` when it cannot be read. */
  get: (conversationId: string) => Promise<string | undefined>;
  /** Drops what is kept for a conversation, as when it is deleted. */
  forget: (conversationId: string) => void;
}

const isNotFound = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } })?.meta?.statusCode === 404;

/**
 * Builds the lookup of a conversation's agent, kept in memory once read. A conversation's agent
 * does not change while it exists, and a conversation that sees many decisions (an AlertZero
 * Worker approving a batch, say) is read once per node rather than per decision. A conversation
 * id can be reused once the conversation is deleted, possibly on another agent, so the caller
 * forgets a deleted conversation. That reaches only the node that handled the delete; another
 * node keeps its answer until the entry makes room for others.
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

  const get = async (conversationId: string): Promise<string | undefined> => {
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

  return {
    get,
    forget: (conversationId) => {
      agentIds.delete(conversationId);
    },
  };
};
