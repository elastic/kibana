/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import {
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
} from '../../../common/constants';
import { TRIAGER_FIELD_CONTRACTS } from '../../../common/detection_triager_answer';
import { DETECTION_READ_CASE_EVIDENCE_TOOL_ID } from '../../tools/detection_read_case_evidence/tool';
import { LOOKUP_SERVICE_TOPOLOGY_TOOL_ID } from '../../tools/lookup_service_topology/tool';
import instructions from './instructions/detection_triager.md.text';

export { NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID, NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID };

export const DETECTION_TRIAGER_AGENT_NAME = 'Nightshift Detection Triager';
export const DETECTION_TRIAGER_AGENT_DESCRIPTION =
  'Reads one detection signal with its candidate events and evidence, checks the evidence, ' +
  'decides whether it joins an event, sets its severity and writes the title, summary and hypothesis.';

/**
 * Stored with each answer. Bump it whenever the instructions change. They adapt the grounding and
 * hypothesis steps of the Discovery agent (significant_events, source commit `ce35fdd7fb31`).
 */
export const DETECTION_TRIAGER_INSTRUCTIONS_VERSION = '1';

/** The user message of a triager run; the case itself is the conversation's attachment. */
export const DETECTION_TRIAGER_MESSAGE = 'Triage the attached detection case.';

export const DETECTION_TRIAGER_TOOL_IDS = [
  DETECTION_READ_CASE_EVIDENCE_TOOL_ID,
  LOOKUP_SERVICE_TOPOLOGY_TOOL_ID,
] as const;

export const detectionTriagerAgentType = {
  id: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
  name: DETECTION_TRIAGER_AGENT_NAME,
  description: DETECTION_TRIAGER_AGENT_DESCRIPTION,
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions: `${instructions}\n\n${TRIAGER_FIELD_CONTRACTS}\n`,
    skill_ids: [],
    // The tool set is explicit and read-only: the generic platform tools only add noise.
    enable_elastic_capabilities: false,
    // `enable_elastic_capabilities` does not cover these, so turn them off explicitly.
    capabilities: {
      attachment_tools: { enabled: false },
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
export const registerDetectionTriagerAgentType = (agentBuilder: AgentBuilderPluginSetup): void => {
  agentBuilder.agents.registerType(detectionTriagerAgentType);
};
