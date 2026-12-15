/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import {
  isAllowedBuiltinAttachment,
  isAllowedBuiltinSkill,
  isAllowedBuiltinTool,
} from '@kbn/agent-builder-server/allow_lists';
import type { ToolAvailabilityContext } from '@kbn/agent-builder-server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { STREAMS_UNIT_ATTACHMENT_TYPE } from '../../../common/unit_copilot';
import { createUnitToolAvailability, registerStreamsUnitAgentBuilder } from './register';
import { createUnitToolDeps } from './test_helpers';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID,
  STREAMS_GET_UNIT_STATS_TOOL_ID,
  STREAMS_GET_UNIT_TOOL_ID,
  STREAMS_UNIT_SKILL_ID,
} from './tool_ids';

const availabilityContext = (canvasEnabled: boolean): ToolAvailabilityContext =>
  ({
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    uiSettings: { get: jest.fn().mockResolvedValue(canvasEnabled) },
  }) as unknown as ToolAvailabilityContext;

describe('Streams Map Agent Builder registration', () => {
  it('registers three read-only tools, the attachment type and the skill, all gated the same way', () => {
    const agentBuilder = agentBuilderMocks.createSetup();
    const { deps } = createUnitToolDeps();

    registerStreamsUnitAgentBuilder({ agentBuilder, ...deps });

    const tools = agentBuilder.tools.register.mock.calls.map(([tool]) => tool);
    expect(tools.map(({ id }) => id)).toEqual([
      STREAMS_DESIGN_UNIT_TOOL_ID,
      STREAMS_GET_UNIT_TOOL_ID,
      STREAMS_GET_UNIT_STATS_TOOL_ID,
    ]);
    for (const tool of tools) {
      expect(tool).toMatchObject({
        annotations: { readOnlyHint: true, destructiveHint: false },
        availability: { cacheMode: 'space' },
      });
    }
    expect(agentBuilder.attachments.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ id: STREAMS_UNIT_ATTACHMENT_TYPE, isReadonly: true })
    );
    expect(agentBuilder.skills.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: STREAMS_UNIT_SKILL_ID, availability: tools[0].availability })
    );
  });

  it('uses ids the Agent Builder allow lists know', () => {
    expect(isAllowedBuiltinTool(STREAMS_DESIGN_UNIT_TOOL_ID)).toBe(true);
    expect(isAllowedBuiltinTool(STREAMS_GET_UNIT_TOOL_ID)).toBe(true);
    expect(isAllowedBuiltinTool(STREAMS_GET_UNIT_STATS_TOOL_ID)).toBe(true);
    expect(isAllowedBuiltinSkill(STREAMS_UNIT_SKILL_ID)).toBe(true);
    expect(isAllowedBuiltinAttachment(STREAMS_UNIT_ATTACHMENT_TYPE)).toBe(true);
  });

  describe('availability', () => {
    it('is available where the Streams Map is switched on', async () => {
      const { deps } = createUnitToolDeps();

      expect(await createUnitToolAvailability(deps).handler(availabilityContext(true))).toEqual({
        status: 'available',
      });
    });

    it('is unavailable where the Streams Map is switched off', async () => {
      const { deps } = createUnitToolDeps();

      expect(
        await createUnitToolAvailability(deps).handler(availabilityContext(false))
      ).toMatchObject({ status: 'unavailable' });
    });
  });
});
