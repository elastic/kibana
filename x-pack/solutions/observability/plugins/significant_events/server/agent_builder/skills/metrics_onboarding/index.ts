/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import type { Logger } from '@kbn/core/server';
import type { GetScopedClients } from '../../../routes/types';
import type { SignificantEventsServer } from '../../../types';
import {
  createMetricsExplorationTools,
  createMetricsGenericTools,
  createMetricsOnboardingTools,
} from './tools';
import genericDescription from './generic_description.text';
import genericContent from './generic_skill.md.text';
import description from './description.text';
import content from './skill.md.text';
import explorationDescription from './exploration_description.text';
import explorationContent from './exploration_skill.md.text';

export const METRICS_ONBOARDING_SKILL_ID = 'metrics-onboarding' as const;
export const METRICS_EXPLORATION_SKILL_ID = 'metrics-exploration' as const;
export const METRICS_GENERIC_SKILL_ID = 'metrics-generic' as const;
export { METRICS_ONBOARDING_TOOL_IDS } from './tools';

interface MetricsSkillOptions {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
}

// Two skills because a skill holds at most 7 inline tools.
export const createMetricsOnboardingSkills = (options: MetricsSkillOptions) => [
  createMetricsOnboardingSkill(options),
  createMetricsExplorationSkill(options),
  createMetricsGenericSkill(options),
];

const createMetricsGenericSkill = ({ getScopedClients, server, logger }: MetricsSkillOptions) =>
  defineSkillType({
    id: METRICS_GENERIC_SKILL_ID,
    name: 'metrics-generic',
    basePath: 'skills/platform/streams',
    hidden: true,
    excludeFromElasticCapabilities: true,
    description: genericDescription,
    content: genericContent,
    getInlineTools: (): BuiltinSkillBoundedTool[] =>
      createMetricsGenericTools({ getScopedClients, server, logger }),
  });

const createMetricsOnboardingSkill = ({ getScopedClients, server, logger }: MetricsSkillOptions) =>
  defineSkillType({
    id: METRICS_ONBOARDING_SKILL_ID,
    name: 'metrics-onboarding',
    basePath: 'skills/platform/streams',
    hidden: true,
    excludeFromElasticCapabilities: true,
    description,
    content,
    getInlineTools: (): BuiltinSkillBoundedTool[] =>
      createMetricsOnboardingTools({ getScopedClients, server, logger }),
  });

const createMetricsExplorationSkill = ({ getScopedClients, server, logger }: MetricsSkillOptions) =>
  defineSkillType({
    id: METRICS_EXPLORATION_SKILL_ID,
    name: 'metrics-exploration',
    basePath: 'skills/platform/streams',
    hidden: true,
    excludeFromElasticCapabilities: true,
    description: explorationDescription,
    content: explorationContent,
    getInlineTools: (): BuiltinSkillBoundedTool[] =>
      createMetricsExplorationTools({ getScopedClients, server, logger }),
  });
