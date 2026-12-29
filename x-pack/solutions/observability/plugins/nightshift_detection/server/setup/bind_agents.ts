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
import { registerDetectionTriagerAgents } from '../agents/detection_triager';
import { createDetectionCaseAttachmentType } from '../agents/detection_triager/detection_case_attachment';
import { DetectionTriagerAgentInstaller } from '../agents/detection_triager/detection_triager_agent_installer';
import { AvailabilityService } from '../lib/availability/availability_service';
import { DetectionCaseBuilder } from '../lib/judge_case/detection_case_builder';
import { DetectionCaseBuilderRef } from '../lib/judge_case/detection_case_builder_ref';
import { NightshiftSpaceGate } from '../lib/spaces/nightshift_space_gate';
import { createDetectionSampleLogsTool } from '../tools/detection_sample_logs/tool';
import { createDetectionSummarizeLogsTool } from '../tools/detection_summarize_logs/tool';
import { createLookupServiceTopologyTool } from '../tools/lookup_service_topology/tool';
import { createToolAvailability } from '../tools/tool_availability';

const AgentBuilderSetup = PluginSetup<AgentBuilderPluginSetup>('agentBuilder');
const AgentBuilderStart = PluginStart<AgentBuilderPluginStart>('agentBuilder');

/**
 * The triager agent, its case attachment type and its tools. The plugin only loads when
 * `xpack.nightshiftDetection.enabled` is true (the same gate as the engine inspector page), so none
 * of them is registered by default. Agent Builder is an optional plugin: when it is disabled its
 * contracts are not bound, the engine still runs, and none of them is registered.
 */
export function bindAgents({ bind }: ContainerModuleLoadOptions): void {
  bind(DetectionCaseBuilder).toSelf().inSingletonScope();
  bind(DetectionCaseBuilderRef).toSelf().inSingletonScope();
  bind(DetectionTriagerAgentInstaller).toSelf().inSingletonScope();

  bind(OnSetup).toResolvedValue(
    (builderRef, logger) => (container) => {
      if (!container.isBound(AgentBuilderSetup)) return;
      const agentBuilder = container.get(AgentBuilderSetup);
      const getBuilder = () => builderRef.get();
      // The service needs start contracts, so it resolves when the first check runs.
      const availability = createToolAvailability({
        getAvailability: () => container.get(AvailabilityService),
        spaceGate: () => container.get(NightshiftSpaceGate),
        logger,
      });
      registerDetectionTriagerAgents(agentBuilder, availability);
      // Widened to the registry's `string, unknown` definition, as other attachment types are.
      agentBuilder.attachments.registerType(
        createDetectionCaseAttachmentType({ getBuilder }) as Parameters<
          typeof agentBuilder.attachments.registerType
        >[0]
      );
      agentBuilder.tools.register(createDetectionSummarizeLogsTool({ getBuilder, availability }));
      agentBuilder.tools.register(createDetectionSampleLogsTool({ getBuilder, availability }));
      agentBuilder.tools.register(createLookupServiceTopologyTool({ getBuilder, availability }));
    },
    [DetectionCaseBuilderRef, Logger]
  );

  // `OnStart` is not awaited: a failed install is logged and the next `ensure` retries it.
  bind(OnStart).toResolvedValue(
    (spaceGate, availabilityService, logger, builder, builderRef, installer) => (container) => {
      if (!container.isBound(AgentBuilderStart)) return;
      builderRef.set(builder);
      const availability = createToolAvailability({
        getAvailability: () => availabilityService,
        spaceGate: () => spaceGate,
        logger,
      });
      installer.set({ agentBuilder: container.get(AgentBuilderStart), availability });
      installer.ensure(DEFAULT_SPACE_ID).catch((error) => {
        logger.error(
          `Could not install the detection triager agent: ${
            error instanceof Error ? (error.stack ?? error.message) : String(error)
          }`
        );
      });
    },
    [
      NightshiftSpaceGate,
      AvailabilityService,
      Logger,
      DetectionCaseBuilder,
      DetectionCaseBuilderRef,
      DetectionTriagerAgentInstaller,
    ]
  );
}
