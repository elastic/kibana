/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectAgentPrompts } from './connect_agent_panel';
import { buildAiIndexOnboardingPrompt } from './onboarding_prompt';
import type { AiIndexOnboardingPromptParams } from './onboarding_prompt';
import { buildOwnAgentPrompt } from './own_agent_prompt';

/** The prompt of each Connect agent tab, filled with values for the viewed AI index. */
export const buildConnectAgentPrompts = (
  params: AiIndexOnboardingPromptParams
): ConnectAgentPrompts => {
  const { aiIndexId, kibanaUrl, isMemoryEnabled } = params;
  return {
    ownAgent: buildOwnAgentPrompt({ aiIndexId, kibanaUrl, isMemoryEnabled }),
    codingAgent: buildAiIndexOnboardingPrompt(params),
  };
};
