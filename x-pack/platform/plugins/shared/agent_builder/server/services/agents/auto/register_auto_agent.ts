/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/management-settings-ids';
import { agentBuilderAutoAgentId } from '@kbn/agent-builder-common';
import type { AgentsServiceSetup } from '../types';

export const AUTO_AGENT_NAME = 'Auto';

/**
 * Registers the "Auto" agent. It never runs itself: a conversation started with it is moved to
 * the agent picked for its first message (see `selectAgent`). Behind the experimental features
 * setting.
 */
export const registerAutoAgent = ({ agents }: { agents: AgentsServiceSetup }): void => {
  agents.register({
    id: agentBuilderAutoAgentId,
    name: AUTO_AGENT_NAME,
    description:
      'Picks the best agent for your first message, and continues the conversation with it.',
    avatar_icon: 'sparkles',
    availability: {
      cacheMode: 'space',
      handler: async ({ uiSettings }) =>
        (await uiSettings.get<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID))
          ? { status: 'available' }
          : { status: 'unavailable', reason: 'Experimental features are off' },
    },
    configuration: {
      tools: [],
      connector_ids: [],
      enable_elastic_capabilities: false,
    },
  });
};
