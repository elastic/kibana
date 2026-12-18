/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import type { Logger } from '@kbn/core/server';
import type { EbtTelemetryClient } from '../../../lib/telemetry/ebt';
import type { GetScopedClients } from '../../../routes/types';
import type { SignificantEventsServer } from '../../../types';
import { createGetFeaturesTool } from '../ki_query_generation/get_features/tool';
import { createValidateVisualizationsTool } from './validate_visualizations/tool';
import content from './skill.md.text';

export const KI_VISUALIZATION_GENERATION_SKILL_ID = 'ki-visualization-generation' as const;

export { SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID } from './validate_visualizations/tool';

export interface KIVisualizationGenerationSkillOptions {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}

/** Tools of KI visualization generation: the features tool query generation uses, and the validator. */
export const createKIVisualizationGenerationSkill = ({
  getScopedClients,
  server,
  logger,
  telemetry,
}: KIVisualizationGenerationSkillOptions) =>
  defineSkillType({
    id: KI_VISUALIZATION_GENERATION_SKILL_ID,
    name: 'ki-visualization-generation',
    basePath: 'skills/platform/streams',
    hidden: true,
    excludeFromElasticCapabilities: true,
    description:
      'Choose feature-grounded charts for a source and validate their ES|QL and columns against its data.',
    content,
    getInlineTools: (): BuiltinSkillBoundedTool[] => [
      createGetFeaturesTool({
        getScopedClients,
        server,
        logger: logger.get('ki_features_get_tool'),
        telemetry,
      }),
      createValidateVisualizationsTool({
        getScopedClients,
        server,
        logger: logger.get('ki_visualizations_validate_tool'),
        telemetry,
      }),
    ],
  });
