/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import {
  observabilityNightshiftSourceTools,
  platformSignificantEventsTools,
} from '@kbn/agent-builder-common/tools';
import type { Logger } from '@kbn/core/server';
import type { EbtTelemetryClient } from '../../../lib/telemetry/ebt';
import type { GetScopedClients } from '../../../routes/types';
import type { SignificantEventsServer } from '../../../types';
import { createCreateDetectionQueryTool } from './create_detection_query/tool';
import { createValidateDetectionQueryTool } from './validate_detection_query/tool';
import description from './description.text';
import content from './skill.md.text';

export const DETECTIONS_LEARNING_SKILL_ID = 'detections-learning' as const;

export interface DetectionsLearningSkillOptions {
  getScopedClients: GetScopedClients;
  server: SignificantEventsServer;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}

export const createDetectionsLearningSkill = (options: DetectionsLearningSkillOptions) => {
  const { getScopedClients, server, logger, telemetry } = options;

  return defineSkillType({
    id: DETECTIONS_LEARNING_SKILL_ID,
    name: 'detections-learning',
    basePath: 'skills/platform/streams',
    hidden: true,
    excludeFromElasticCapabilities: true,
    description,
    content,
    getRegistryTools: () => [
      platformSignificantEventsTools.searchKnowledgeIndicators,
      observabilityNightshiftSourceTools.listSources,
      observabilityNightshiftSourceTools.getSource,
    ],
    getInlineTools: (): BuiltinSkillBoundedTool[] => [
      createValidateDetectionQueryTool({
        getScopedClients,
        server,
        logger: logger.get('detections_learning_validate_tool'),
        telemetry,
      }),
      createCreateDetectionQueryTool({
        getScopedClients,
        server,
        logger: logger.get('detections_learning_create_tool'),
        telemetry,
      }),
    ],
  });
};
