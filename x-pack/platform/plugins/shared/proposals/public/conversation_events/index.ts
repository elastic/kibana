/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationEventsServiceStartContract } from '@kbn/agent-builder-browser';
import { proposalDecidedEventUiDefinition } from './proposal_decided_event_definition';

/** Registers how the conversation events this plugin writes are shown in the chat. */
export const registerProposalConversationEventUiDefinitions = (
  conversationEvents: ConversationEventsServiceStartContract
): void => {
  conversationEvents.register(proposalDecidedEventUiDefinition);
};
