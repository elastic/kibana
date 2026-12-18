/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import type { AgentBuilderPluginSetup, AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { Logger, OnSetup, OnStart, PluginSetup, PluginStart } from '@kbn/core-di';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { registerDetectionTriagerAgentType } from '../agents/detection_triager';
import { CaseRunRegistry } from '../agents/detection_triager/case_run_registry';
import { installDetectionTriagerAgent } from '../agents/detection_triager/install_detection_triager_agent';
import { AvailabilityService } from '../lib/availability/availability_service';
import { NightshiftSpaceGate } from '../lib/spaces/nightshift_space_gate';
import { createDetectionReadCaseEvidenceTool } from '../tools/detection_read_case_evidence/tool';
import { createLookupServiceTopologyTool } from '../tools/lookup_service_topology/tool';
import { createToolAvailability } from '../tools/tool_availability';

/**
 * The triager agent. The plugin only loads when `xpack.nightshiftDetection.enabled` is true (the
 * same gate as the engine inspector page), so the type, the tools and the agent are never
 * registered by default.
 */
export function bindAgents({ bind }: ContainerModuleLoadOptions): void {
  bind(CaseRunRegistry).toSelf().inSingletonScope();

  bind(OnSetup).toResolvedValue(
    (agentBuilder, registry, logger) => (container) => {
      // The service needs start contracts, so it resolves when the first check runs.
      const availability = createToolAvailability({
        getAvailability: () => container.get(AvailabilityService),
        spaceGate: () => container.get(NightshiftSpaceGate),
        logger,
      });
      registerDetectionTriagerAgentType(agentBuilder);
      agentBuilder.tools.register(createDetectionReadCaseEvidenceTool({ registry, availability }));
      agentBuilder.tools.register(createLookupServiceTopologyTool({ registry, availability }));
    },
    [PluginSetup<AgentBuilderPluginSetup>('agentBuilder'), CaseRunRegistry, Logger]
  );

  // `OnStart` is not awaited: a failed install is logged and the next start retries it.
  bind(OnStart).toResolvedValue(
    (agentBuilder, spaceGate, availabilityService, logger) => () => {
      const availability = createToolAvailability({
        getAvailability: () => availabilityService,
        spaceGate: () => spaceGate,
        logger,
      });
      installDetectionTriagerAgent({
        agentBuilder,
        spaceId: DEFAULT_SPACE_ID,
        spaceGate,
        availability,
      }).catch((error) => {
        logger.error(
          `Could not install the detection triager agent: ${
            error instanceof Error ? (error.stack ?? error.message) : String(error)
          }`
        );
      });
    },
    [
      PluginStart<AgentBuilderPluginStart>('agentBuilder'),
      NightshiftSpaceGate,
      AvailabilityService,
      Logger,
    ]
  );
}
