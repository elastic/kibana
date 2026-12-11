/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import {
  METRICS_EXPLORATION_SKILL_ID,
  METRICS_GENERIC_SKILL_ID,
  METRICS_ONBOARDING_SKILL_ID,
} from '../../skills/metrics_onboarding';
import instructions from './instructions.md.text';
import genericInstructions from './generic_instructions.md.text';

export const METRICS_ONBOARDING_AGENT_ID = 'significant-events.metrics-onboarding';
export const METRICS_ONBOARDING_AGENT_TYPE_ID = 'platform.sig_events.metrics-onboarding-type';

export const metricsOnboardingAgentType = {
  id: METRICS_ONBOARDING_AGENT_TYPE_ID,
  name: 'Metrics Onboarding',
  description:
    'Explores a metrics source read-only and proposes what is worth watching for detection, with evidence.',
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions,
    skill_ids: [METRICS_ONBOARDING_SKILL_ID, METRICS_EXPLORATION_SKILL_ID],
    enable_elastic_capabilities: false,
    connector_ids: [],
    tools: [],
  },
} as const satisfies AgentTypeDefinition;

export const METRICS_ONBOARDING_GENERIC_AGENT_ID = 'significant-events.metrics-onboarding-generic';
export const METRICS_ONBOARDING_GENERIC_AGENT_TYPE_ID =
  'platform.sig_events.metrics-onboarding-generic-type';

/** The generic tools arm of the POC (Q5 ablation): same task, generic tools only. */
export const metricsOnboardingGenericAgentType = {
  ...metricsOnboardingAgentType,
  id: METRICS_ONBOARDING_GENERIC_AGENT_TYPE_ID,
  name: 'Metrics Onboarding (generic tools)',
  baseConfiguration: {
    ...metricsOnboardingAgentType.baseConfiguration,
    instructions: genericInstructions,
    skill_ids: [METRICS_GENERIC_SKILL_ID],
  },
} as const satisfies AgentTypeDefinition;

export const registerMetricsOnboardingAgentType = (agentBuilder: AgentBuilderPluginSetup): void => {
  agentBuilder.agents.registerType(metricsOnboardingAgentType);
  agentBuilder.agents.registerType(metricsOnboardingGenericAgentType);
};
