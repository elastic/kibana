/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import {
  createProposalDecidedConversationEventType,
  type ProposalDecidedEventTypeDeps,
} from './proposal_decided_conversation_event';

/** Registers the conversation events this plugin writes to a proposal's conversation. */
export const registerProposalConversationEvents = (
  agentBuilder: AgentBuilderPluginSetup,
  deps: ProposalDecidedEventTypeDeps
): void => {
  agentBuilder.conversationEvents.register(createProposalDecidedConversationEventType(deps));
};
