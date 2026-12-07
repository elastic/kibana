/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import { KI_DASHBOARD_GENERATION_SKILL_ID } from '../../skills/ki_dashboard_generation';
import { KI_DASHBOARD_GENERATION_AGENT_ID } from '../../../../common/constants';
import instructions from './instructions.md.text';

export { KI_DASHBOARD_GENERATION_AGENT_ID };
export const KI_DASHBOARD_GENERATION_AGENT_TYPE_ID =
  'platform.sig_events.ki-dashboard-generation-type';

/** Builtin skill of the `agentBuilderDashboards` plugin that builds and edits dashboards. */
export const DASHBOARDS_SKILL_ID = 'dashboards';

export const kiDashboardGenerationAgentType = {
  id: KI_DASHBOARD_GENERATION_AGENT_TYPE_ID,
  name: 'KI Dashboard Generation',
  description:
    'Builds a dashboard for a source from its visualization knowledge indicators, one panel per chart, grouped by the entities they are about.',
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions,
    skill_ids: [KI_DASHBOARD_GENERATION_SKILL_ID, DASHBOARDS_SKILL_ID],
    enable_elastic_capabilities: false,
    connector_ids: [],
    tools: [],
  },
} as const satisfies AgentTypeDefinition;

export const registerKIDashboardGenerationAgentType = (
  agentBuilder: AgentBuilderPluginSetup
): void => {
  agentBuilder.agents.registerType(kiDashboardGenerationAgentType);
};
