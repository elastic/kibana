/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { appPaths } from '../application/utils/app_paths';

/** Reads the agent and conversation from an Agent Builder app path, such as the secondary app's path. */
export const parseConversationPath = (
  path: string
): { agentId?: string; conversationId?: string } => {
  const match = path.match(/^\/agents\/([^/]+)(?:\/conversations\/([^/]+))?/);
  if (!match) return {};
  const [, agentId, conversationId] = match;
  return { agentId, ...(conversationId && conversationId !== 'new' ? { conversationId } : {}) };
};

/** The Agent Builder app path for a conversation, or for the agent when there is none yet. */
export const toConversationPath = ({
  agentId = agentBuilderDefaultAgentId,
  conversationId,
}: {
  agentId?: string;
  conversationId?: string;
}) =>
  conversationId
    ? appPaths.agent.conversations.byId({ agentId, conversationId })
    : appPaths.agent.root({ agentId });
