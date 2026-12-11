/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isSharedConversation,
  type AgentConfiguration,
  type ConversationAccessControl,
} from '@kbn/agent-builder-common';
import type { ExperimentalFeatures } from '@kbn/agent-builder-server';
import type { ContextEngineService } from '@kbn/agent-builder-server/runner';

export interface AreMemoryToolsEnabledParams {
  experimentalFeatures: Pick<ExperimentalFeatures, 'memoryTools'>;
  contextEngine: Pick<ContextEngineService, 'isAvailable'>;
  agentConfiguration: Pick<AgentConfiguration, 'ai_indices'>;
  conversationAccessControl: Partial<ConversationAccessControl> | undefined;
}

export const areMemoryToolsEnabled = ({
  experimentalFeatures,
  contextEngine,
  agentConfiguration,
  conversationAccessControl,
}: AreMemoryToolsEnabledParams): boolean => {
  if (!experimentalFeatures.memoryTools || !contextEngine.isAvailable()) {
    return false;
  }
  const hasAiIndex = (agentConfiguration.ai_indices?.length ?? 0) > 0;
  return hasAiIndex && !isSharedConversation(conversationAccessControl);
};
