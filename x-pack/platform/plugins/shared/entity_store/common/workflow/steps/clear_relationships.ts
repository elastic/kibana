/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';
import { RELATIONSHIP_KINDS } from '../../domain/entity_metadata/relationship_metadata';

export const CLEAR_RELATIONSHIPS_STEP_ID = 'entityStore.clearRelationships' as const;

const MAX_ENTITY_SOURCE_LENGTH = 256;

export const clearRelationshipsInputSchema = lazySchema(() =>
  z.object({
    entity_source: z
      .string()
      .min(1)
      .max(MAX_ENTITY_SOURCE_LENGTH)
      .describe('The `entity.source` of the entities to clear, e.g. "workday"'),
    relationships: z
      .array(z.enum(RELATIONSHIP_KINDS))
      .min(1)
      .max(RELATIONSHIP_KINDS.length)
      .describe('The relationship types to clear, e.g. ["supervises"]'),
  })
);

export const clearRelationshipsOutputSchema = lazySchema(() =>
  z.object({
    matched: z
      .number()
      .int()
      .describe('Entities that held one of the relationships, summed across relationship types.'),
    cleared: z.number().int().describe('Entities whose relationship was cleared, summed likewise.'),
  })
);

export const clearRelationshipsStepCommonDefinition: CommonStepDefinition<
  typeof clearRelationshipsInputSchema,
  typeof clearRelationshipsOutputSchema
> = {
  id: CLEAR_RELATIONSHIPS_STEP_ID,
  label: i18n.translate('entityStore.workflow.steps.clearRelationships.label', {
    defaultMessage: 'Clear Entity Relationships',
  }),
  description: i18n.translate('entityStore.workflow.steps.clearRelationships.description', {
    defaultMessage:
      'Clear the relationships of every Entity Store entity from one source, ahead of writing them again.',
  }),
  category: StepCategory.KibanaEntityStore,
  exposure: 'managed_only',
  inputSchema: clearRelationshipsInputSchema,
  outputSchema: clearRelationshipsOutputSchema,
  documentation: {
    details: i18n.translate('entityStore.workflow.steps.clearRelationships.documentation.details', {
      defaultMessage:
        'Removes the `ids` of each relationship type under `entity.relationships` from every ' +
        'Entity Store (v2) entity whose `entity.source` matches, and waits for it to finish. ' +
        'Only for a source that reports every relationship on each run, where a relationship ' +
        'that is no longer reported has ended: the workflow must write the relationships again ' +
        'in the same run. Run it only after checking that the source still has data.',
    }),
    examples: [
      `## Clear the relationships a full scan is about to write again
\`\`\`yaml
- name: reset
  type: ${CLEAR_RELATIONSHIPS_STEP_ID}
  with:
    entity_source: "workday"
    relationships:
      - supervises
\`\`\``,
    ],
  },
};
