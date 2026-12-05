/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { CommonTriggerDefinition } from '@kbn/workflows-extensions/common';
import { RULE_AI_SEARCH_MAX_EVENT_RULE_IDS } from '../../../detection_engine/rule_management/ai_search';
import { MAX_ID_LENGTH } from '../constants';

export const RulesChangedTriggerId = 'security.rulesChanged' as const;

const documentationExample = `## Run whenever detection rules change
\`\`\`yaml
triggers:
  - type: ${RulesChangedTriggerId}
\`\`\``;

export const rulesChangedEventSchema = lazySchema(() =>
  z.object({
    ruleIds: z
      .array(z.string().min(1).max(MAX_ID_LENGTH))
      .max(RULE_AI_SEARCH_MAX_EVENT_RULE_IDS)
      .optional()
      .meta({
        description: i18n.translate(
          'xpack.securitySolution.workflows.triggers.rulesChanged.schema.ruleIds',
          {
            defaultMessage:
              'Saved object IDs of the changed detection rules, at most 100. Absent or empty when more rules changed, or after an import or a prebuilt rules install or update.',
          }
        ),
      }),
  })
);

export type RulesChangedEvent = z.infer<typeof rulesChangedEventSchema>;

export const rulesChangedTriggerDef: CommonTriggerDefinition = {
  id: RulesChangedTriggerId,
  stability: 'tech_preview',
  eventSchema: rulesChangedEventSchema,
  title: i18n.translate('xpack.securitySolution.workflows.triggers.rulesChanged.title', {
    defaultMessage: 'Detection rules changed',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.triggers.rulesChanged.description',
    {
      defaultMessage:
        'Emitted once for each action that creates, changes, or deletes detection rules in the space.',
    }
  ),
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.triggers.rulesChanged.documentation.details',
      {
        defaultMessage:
          'The event lists the changed rules when there are at most 100. With no rule IDs, treat all rules of the space as changed.',
      }
    ),
    examples: [documentationExample],
  },
};
