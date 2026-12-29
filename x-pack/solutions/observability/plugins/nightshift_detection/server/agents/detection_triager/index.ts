/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { internalNamespaces } from '@kbn/agent-builder-common/base/namespaces';
import type {
  AgentAvailabilityConfig,
  AgentTypeDefinition,
} from '@kbn/agent-builder-server/agents';
import {
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
} from '../../../common/constants';
import { TRIAGER_SENSITIVE_VALUES_RULE } from '../../../common/detection_triager_answer';
import { DETECTION_SAMPLE_LOGS_TOOL_ID } from '../../tools/detection_sample_logs/tool';
import { DETECTION_SUMMARIZE_LOGS_TOOL_ID } from '../../tools/detection_summarize_logs/tool';
import { LOOKUP_SERVICE_TOPOLOGY_TOOL_ID } from '../../tools/lookup_service_topology/tool';
import instructions from './instructions/detection_triager.md.text';

export { NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID, NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID };

export const DETECTION_TRIAGER_AGENT_NAME = 'Nightshift Detection Triager';
export const DETECTION_TRIAGER_REPLAY_AGENT_ID = `${internalNamespaces.platformNightshift}.detection-triager`;
export const DETECTION_TRIAGER_AGENT_DESCRIPTION =
  'Reads a batch of detection signals with their candidate events and evidence, checks the evidence, ' +
  'decides whether each joins an event or another signal of the batch, sets its severity and ' +
  'writes the title, summary and hypothesis.';

export const DETECTION_TRIAGER_TOOL_IDS = [
  DETECTION_SUMMARIZE_LOGS_TOOL_ID,
  DETECTION_SAMPLE_LOGS_TOOL_ID,
  LOOKUP_SERVICE_TOPOLOGY_TOOL_ID,
] as const;

export const detectionTriagerAgentType = {
  id: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
  name: DETECTION_TRIAGER_AGENT_NAME,
  description: DETECTION_TRIAGER_AGENT_DESCRIPTION,
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions: `${instructions}\n\n${TRIAGER_SENSITIVE_VALUES_RULE}\n`,
    skill_ids: [],
    // The tool set is explicit and read-only: the generic platform tools only add noise.
    enable_elastic_capabilities: false,
    // `enable_elastic_capabilities` does not cover these, so set them explicitly. The cases arrive
    // as an attachment, and a model sees an attachment's content only through `attachment_read`:
    // with the attachment tools off it sees metadata and answers that no case was attached.
    // The type is read-only, so no tool can change the cases.
    capabilities: {
      attachment_tools: { enabled: true },
      api_tools: { enabled: false },
      bash_tool: { enabled: false },
    },
    connector_ids: [],
    tools: [{ tool_ids: [...DETECTION_TRIAGER_TOOL_IDS] }],
  },
} as const satisfies AgentTypeDefinition;

/**
 * Registers the type. The plugin that calls this only loads when `xpack.nightshiftDetection.enabled`
 * is true, so the type is never registered by default.
 */
export const registerDetectionTriagerAgents = (
  agentBuilder: AgentBuilderPluginSetup,
  availability: AgentAvailabilityConfig
): void => {
  agentBuilder.agents.registerType(detectionTriagerAgentType);
  agentBuilder.agents.register({
    id: DETECTION_TRIAGER_REPLAY_AGENT_ID,
    type: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
    name: DETECTION_TRIAGER_AGENT_NAME,
    description: DETECTION_TRIAGER_AGENT_DESCRIPTION,
    hidden: true,
    availability,
    configuration: { tools: [] },
  });
};
