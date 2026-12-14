/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient, KibanaRequest } from '@kbn/core/server';
import type { ServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { AgentExecutionService } from '@kbn/agent-builder-server/execution';
import type { ConversationClient } from '../services/conversation';
import type { AgentRegistry } from '../services/agents';
import { getConversationMetadataStepDefinition } from './steps/get_conversation_metadata';
import { updateConversationMetadataStepDefinition } from './steps/update_conversation_metadata';
import { createConversationStepDefinition } from './steps/create_conversation';
import { addConversationEventStepDefinition } from './steps/add_conversation_event';
import { addUserMessageStepDefinition } from './steps/add_user_message';
import { createThreadStepDefinition } from './steps/create_thread';

export interface ConversationStepDeps {
  getConversationClient: (request: KibanaRequest) => Promise<ConversationClient>;
  getAgentRegistry: (request: KibanaRequest) => Promise<AgentRegistry>;
  getExecutionService: () => AgentExecutionService;
  getUiSettingsClient: (request: KibanaRequest) => Promise<IUiSettingsClient>;
}

type ConversationStepFactory = (deps: ConversationStepDeps) => ServerStepDefinition;

/**
 * Single source of truth for all agent builder conversation workflow steps.
 * Adding a new step here registers it in the workflow engine automatically.
 */
export const conversationStepRegistry: ConversationStepFactory[] = [
  getConversationMetadataStepDefinition,
  updateConversationMetadataStepDefinition,
  createConversationStepDefinition,
  addConversationEventStepDefinition,
  addUserMessageStepDefinition,
  createThreadStepDefinition,
];
