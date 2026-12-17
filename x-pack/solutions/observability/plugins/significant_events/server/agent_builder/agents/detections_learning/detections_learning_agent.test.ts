/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { isAllowedAgentType, isAllowedBuiltinSkill } from '@kbn/agent-builder-server/allow_lists';
import { DETECTIONS_LEARNING_SKILL_ID } from '../../skills/detections_learning';
import { registerSignificantEventsDetectionsLearningAgentTypes } from '.';
import {
  DETECTIONS_LEARNING_AGENT_TYPE_ID,
  detectionsLearningAgentType,
} from './detections_learning_agent';

describe('detectionsLearningAgentType', () => {
  it('keeps the prompt and tools on the type', () => {
    expect(detectionsLearningAgentType.id).toBe(DETECTIONS_LEARNING_AGENT_TYPE_ID);
    expect(isAllowedAgentType(DETECTIONS_LEARNING_AGENT_TYPE_ID)).toBe(true);
    expect(isAllowedBuiltinSkill(DETECTIONS_LEARNING_SKILL_ID)).toBe(true);
    expect(detectionsLearningAgentType.baseConfiguration.skill_ids).toEqual([
      DETECTIONS_LEARNING_SKILL_ID,
    ]);
    expect(detectionsLearningAgentType.baseConfiguration.tools).toEqual([]);
  });

  it('registers the static agent type', () => {
    const agentBuilder = agentBuilderMocks.createSetup();

    registerSignificantEventsDetectionsLearningAgentTypes({ agentBuilder });

    expect(agentBuilder.agents.registerType).toHaveBeenCalledWith(detectionsLearningAgentType);
  });
});
