/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AgentAccessControlMode } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { NightshiftSpaceGate } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE } from '@kbn/nightshift-shared';
import {
  DETECTION_TRIAGER_AGENT_DESCRIPTION,
  DETECTION_TRIAGER_AGENT_NAME,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
} from '.';

/**
 * Installs the system-owned, user-editable triager agent profile in the space. Idempotent: it does
 * not overwrite an existing agent or a user's later edits.
 */
export const installDetectionTriagerAgent = async ({
  agentBuilder,
  spaceId,
  spaceGate,
  availability,
}: {
  agentBuilder: AgentBuilderPluginStart;
  spaceId: string;
  spaceGate: Pick<NightshiftSpaceGate, 'isSupportedSpace'>;
  /** The agent is hidden wherever its tools are, so it never offers tools that cannot run. */
  availability: AgentAvailabilityConfig;
}): Promise<void> => {
  // The agent must not show up in a space Nightshift does not run in (the same rule as the
  // Discovery agent's install).
  if (!(await spaceGate.isSupportedSpace(spaceId))) {
    throw new Error(NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE);
  }
  await agentBuilder.agents.ensure({
    spaceId,
    availability,
    agent: {
      id: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
      type: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
      name: DETECTION_TRIAGER_AGENT_NAME,
      description: DETECTION_TRIAGER_AGENT_DESCRIPTION,
      labels: ['observability', 'nightshift', 'detection'],
      avatar_symbol: 'DT',
      access_control: { access_mode: AgentAccessControlMode.Public },
      configuration: {
        tools: [],
        skill_ids: [],
        connector_ids: [],
      },
    },
  });
};
