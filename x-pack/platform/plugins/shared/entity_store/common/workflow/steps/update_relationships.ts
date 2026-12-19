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

export const UPDATE_RELATIONSHIPS_STEP_ID = 'entityStore.updateRelationships' as const;

const MAX_ENTITY_ID_LENGTH = 1000;
const MAX_ENTITY_SOURCE_LENGTH = 256;
const MAX_LOOKBACK_WINDOW_LENGTH = 64;
/** Well above the actors one page of a relationship workflow produces. */
const MAX_RECORDS = 10_000;
const MAX_TARGETS_PER_RELATIONSHIP = 100_000;

const entityIdSchema = lazySchema(() => z.string().min(1).max(MAX_ENTITY_ID_LENGTH));

/** The entity id column, then one column per relationship type. */
const MAX_COLUMNS = 1 + RELATIONSHIP_KINDS.length;
const MAX_COLUMN_NAME_LENGTH = 256;

const columnSchema = lazySchema(() =>
  z.object({ name: z.string().min(1).max(MAX_COLUMN_NAME_LENGTH) })
);

/** A cell of a relationship column: no target, one target, or several. */
const targetsCellSchema = lazySchema(() =>
  z.union([z.null(), entityIdSchema, z.array(entityIdSchema).max(MAX_TARGETS_PER_RELATIONSHIP)])
);

export const updateRelationshipsInputSchema = lazySchema(() =>
  z
    .object({
      entity_source: z
        .string()
        .min(1)
        .max(MAX_ENTITY_SOURCE_LENGTH)
        .describe('The integration the relationships were observed in, e.g. "jamf_pro"'),
      lookback_window: z
        .string()
        .max(MAX_LOOKBACK_WINDOW_LENGTH)
        .describe(
          'The time range the relationships were observed in, e.g. "now-30d". Recorded on the relationship metadata.'
        ),
      columns: z
        .array(columnSchema)
        .min(2)
        .max(MAX_COLUMNS)
        .describe(
          'The columns of an ES|QL result: the entity id, then one column per relationship type, named after it.'
        ),
      values: z
        .array(z.array(targetsCellSchema).max(MAX_COLUMNS))
        .max(MAX_RECORDS)
        .describe(
          'The rows of the ES|QL result, one per entity: its id, then the related EUIDs of each relationship type.'
        ),
      validate_target_ids: z
        .boolean()
        .optional()
        .describe(
          'Leave out the related EUIDs that have no entity in the store. For relationships derived from values that do not guarantee the related entity exists.'
        ),
    })
    .superRefine(({ columns, values }, ctx) => {
      const relationshipColumns = columns.slice(1).map(({ name }) => name);
      relationshipColumns.forEach((name, position) => {
        if (!(RELATIONSHIP_KINDS as readonly string[]).includes(name)) {
          ctx.addIssue({
            code: 'custom',
            path: ['columns', position + 1, 'name'],
            message: `"${name}" is not a relationship type: ${RELATIONSHIP_KINDS.join(', ')}`,
          });
        }
        if (relationshipColumns.indexOf(name) !== position) {
          ctx.addIssue({
            code: 'custom',
            path: ['columns', position + 1, 'name'],
            message: `The relationship type "${name}" has more than one column`,
          });
        }
      });
      values.forEach((row, rowIndex) => {
        if (row.length !== columns.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['values', rowIndex],
            message: `A row has ${row.length} values for ${columns.length} columns`,
          });
        }
        if (typeof row[0] !== 'string') {
          ctx.addIssue({
            code: 'custom',
            path: ['values', rowIndex, 0],
            message: 'A row must start with the id of its entity',
          });
        }
      });
    })
);

export const updateRelationshipsOutputSchema = lazySchema(() =>
  z.object({
    updated: z.number().int().describe('Entities whose relationships were written.'),
    not_found: z.number().int().describe('Entities skipped because they are not in the store.'),
    errors: z.number().int().describe('Entities whose write failed for any other reason.'),
    target_ids_not_in_store: z
      .number()
      .int()
      .describe(
        'Related EUIDs left out because they have no entity in the store. Always 0 unless `validate_target_ids` is set.'
      ),
    relationship_type_applied: z
      .record(z.string(), z.number().int())
      .describe('Entities written per relationship type.'),
    metadata_docs_attempted: z.number().int(),
    metadata_docs_applied: z.number().int(),
    metadata_docs_failed: z.number().int(),
  })
);

export const updateRelationshipsStepCommonDefinition: CommonStepDefinition<
  typeof updateRelationshipsInputSchema,
  typeof updateRelationshipsOutputSchema
> = {
  id: UPDATE_RELATIONSHIPS_STEP_ID,
  label: i18n.translate('entityStore.workflow.steps.updateRelationships.label', {
    defaultMessage: 'Update Entity Relationships',
  }),
  description: i18n.translate('entityStore.workflow.steps.updateRelationships.description', {
    defaultMessage: 'Write the relationships observed for a batch of Entity Store entities.',
  }),
  category: StepCategory.KibanaEntityStore,
  exposure: 'managed_only',
  inputSchema: updateRelationshipsInputSchema,
  outputSchema: updateRelationshipsOutputSchema,
  documentation: {
    details: i18n.translate(
      'entityStore.workflow.steps.updateRelationships.documentation.details',
      {
        defaultMessage:
          'Reads an ES|QL result as one row per entity: its id, then a column per relationship type, named after it. ' +
          'Merges the rows by entity, writes the related EUIDs to the `ids` of each relationship type under `entity.relationships` ' +
          'of each Entity Store (v2) entity, and appends one relationship metadata document per ' +
          'entity, relationship type and target for the entities that were written. Entities that ' +
          'are not in the store are counted in `not_found` and get no metadata. With ' +
          '`validate_target_ids`, related EUIDs that are not in the store are left out first and ' +
          'counted in `target_ids_not_in_store`. Every page of one ' +
          'workflow run shares a scan id (the execution id) and an observed timestamp (the execution start).',
      }
    ),
    examples: [
      `## Write the relationships a query found
\`\`\`yaml
- name: update
  type: ${UPDATE_RELATIONSHIPS_STEP_ID}
  with:
    entity_source: "jamf_pro"
    lookback_window: "now-30d"
    columns: "\${{ steps.query_targets.output.columns }}"
    values: "\${{ steps.query_targets.output.values }}"
\`\`\``,
    ],
  },
};
