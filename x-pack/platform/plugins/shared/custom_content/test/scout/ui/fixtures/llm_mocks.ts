/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import { createToolCallMessage } from '@kbn/ftr-llm-proxy';
import {
  createDynamicToolCallMessage,
  describesDynamicTool,
  isTitleGenerationRequest,
} from '../../common/llm_mocks';

const LOAD_SKILL_TOOL_ID = 'load_skill';
const DASHBOARDS_SKILL_ID = 'dashboards';
const GENERATE_DASHBOARD_TOOL_ID = 'platform.dashboard.generate_dashboard';

const LINKED_COPY_ID_PATTERN = /panel-([\w-]+)-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/;

/**
 * Scripts the agent to edit the panel added to the chat. The chat's copy of the panel is linked by
 * its id (`panel-<dashboard attachment id>-<panel id>`), read from the model request since both ids
 * are generated. The dashboard tool comes with the dashboards skill, so the agent loads the skill
 * first and calls the tool once the model has been given its definition.
 */
export const mockEditPanelToolCall = (proxy: LlmProxy, content: Record<string, unknown>) => {
  void proxy.interceptors.userMessage({
    name: `agent:${LOAD_SKILL_TOOL_ID}`,
    when: ({ messages }) => !isTitleGenerationRequest(messages),
    response: createToolCallMessage(LOAD_SKILL_TOOL_ID, { skill: DASHBOARDS_SKILL_ID }),
  });
  void proxy
    .intercept({
      name: `agent:${GENERATE_DASHBOARD_TOOL_ID}`,
      when: ({ messages }) => describesDynamicTool(messages, GENERATE_DASHBOARD_TOOL_ID),
      responseMock: ({ messages }) => {
        const [, dashboardId, panelId] =
          JSON.stringify(messages).match(LINKED_COPY_ID_PATTERN) ?? [];
        return createDynamicToolCallMessage(GENERATE_DASHBOARD_TOOL_ID, {
          dashboardId,
          panels: [{ id: panelId, content: { type: 'custom_content', ...content } }],
        });
      },
    })
    .completeAfterIntercept();
};
