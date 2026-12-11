/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import {
  observabilityNightshiftSourceTools,
  platformSignificantEventsTools,
} from '@kbn/agent-builder-common/tools';
import { isAllowedBuiltinSkill } from '@kbn/agent-builder-server/allow_lists';
import {
  DETECTIONS_LEARNING_CREATE_TOOL_ID,
  DETECTIONS_LEARNING_VALIDATE_TOOL_ID,
} from '../../../../common/constants';
import { createDetectionsLearningSkill, DETECTIONS_LEARNING_SKILL_ID } from '.';
import type { DetectionsLearningSkillOptions } from '.';

describe('createDetectionsLearningSkill', () => {
  const skill = createDetectionsLearningSkill({
    getScopedClients: jest.fn(),
    server: { security: {} },
    logger: loggerMock.create(),
    telemetry: {},
  } as unknown as DetectionsLearningSkillOptions);

  it('is a hidden skill whose tools validate and save detection queries', () => {
    expect(skill.id).toBe(DETECTIONS_LEARNING_SKILL_ID);
    expect(skill.hidden).toBe(true);
    expect(skill.excludeFromElasticCapabilities).toBe(true);
    expect(isAllowedBuiltinSkill(DETECTIONS_LEARNING_SKILL_ID)).toBe(true);
    expect(skill.getRegistryTools?.()).toEqual([
      platformSignificantEventsTools.searchKnowledgeIndicators,
      observabilityNightshiftSourceTools.listSources,
      observabilityNightshiftSourceTools.getSource,
    ]);
    expect(skill.getInlineTools?.()).toEqual([
      expect.objectContaining({ id: DETECTIONS_LEARNING_VALIDATE_TOOL_ID }),
      expect.objectContaining({ id: DETECTIONS_LEARNING_CREATE_TOOL_ID }),
    ]);
  });
});
