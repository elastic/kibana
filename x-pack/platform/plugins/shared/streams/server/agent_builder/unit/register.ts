/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup, ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { getStreamsToolAvailability } from '../utils/get_streams_tool_availability';
import { createDesignUnitTool } from './design_unit_tool';
import { createGetUnitStatsTool } from './get_unit_stats_tool';
import { createGetUnitTool } from './get_unit_tool';
import type { UnitToolDependencies } from './unit_access';
import { createUnitAttachmentType } from './unit_attachment_type';
import { streamsUnitSkill } from './unit_skill';

/** Available where Streams is and the Streams Map is switched on for the space. */
export const createUnitToolAvailability = ({
  core,
  logger,
}: Pick<UnitToolDependencies, 'core' | 'logger'>): ToolAvailabilityConfig => ({
  cacheMode: 'space',
  handler: async ({ request, uiSettings }) => {
    const streams = await getStreamsToolAvailability({ core, logger, request });
    if (streams.status === 'unavailable') {
      return streams;
    }
    return (await uiSettings.get<boolean>(OBSERVABILITY_STREAMS_ENABLE_CANVAS))
      ? { status: 'available' }
      : { status: 'unavailable', reason: 'The Streams Map is not enabled in this space' };
  },
});

const DISTRIBUTOR_NOT_CONFIGURED: ToolAvailabilityConfig = {
  cacheMode: 'global',
  handler: async () => ({
    status: 'unavailable',
    reason: 'xpack.streams.distributor.url is not configured, so a draft cannot be checked',
  }),
};

/** Registers the tools, the attachment type and the skill of the Streams Map with Agent Builder. */
export const registerStreamsUnitAgentBuilder = ({
  agentBuilder,
  ...deps
}: UnitToolDependencies & { agentBuilder: AgentBuilderPluginSetup }): void => {
  const availability = createUnitToolAvailability(deps);

  agentBuilder.tools.register({
    ...createDesignUnitTool(deps),
    availability: deps.isDistributorConfigured ? availability : DISTRIBUTOR_NOT_CONFIGURED,
  });
  agentBuilder.tools.register({ ...createGetUnitTool(deps), availability });
  agentBuilder.tools.register({ ...createGetUnitStatsTool(deps), availability });
  agentBuilder.attachments.registerType(createUnitAttachmentType());
  agentBuilder.skills.register({ ...streamsUnitSkill, availability });
};
