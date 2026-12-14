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
import { EntityType } from '../../domain/definitions/entity_schema';

export const ESQL_QUERY_STEP_ID = 'entityStore.esqlQuery' as const;

/** Room for one `?` placeholder per value of a 3,500-actor page that is keyed by two fields. */
const MAX_QUERY_PART_LENGTH = 100_000;
const MAX_ENTITY_IDS = 10;
const MAX_COLUMN_LENGTH = 64;
const MAX_PARAMS = 10_000;
const MAX_PARAM_LENGTH = 1000;

const entityIdSchema = lazySchema(() =>
  z.object({
    entity_type: EntityType.describe('The type of entity to read from each document'),
    column: z
      .string()
      .max(MAX_COLUMN_LENGTH)
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
      .describe('The column the entity id is written to, e.g. "actorUserId"'),
    filter_documents: z
      .boolean()
      .optional()
      .describe(
        'Read only the documents the Entity Store takes an entity of this type from. Defaults to true.'
      ),
    expand: z
      .boolean()
      .optional()
      .describe('Split a document that holds several ids into one row per id. Defaults to false.'),
  })
);

const paramSchema = lazySchema(() =>
  z.union([z.string().max(MAX_PARAM_LENGTH), z.number(), z.boolean(), z.null()])
);

export const esqlQueryInputSchema = lazySchema(() =>
  z.object({
    source: z
      .string()
      .min(1)
      .max(MAX_QUERY_PART_LENGTH)
      .describe(
        'The start of the query: `FROM` and the commands that read the fields of the documents.'
      ),
    entity_ids: z
      .array(entityIdSchema)
      .min(1)
      .max(MAX_ENTITY_IDS)
      .describe('The entity ids to derive from each document, in order.'),
    host_scoped_users: z
      .boolean()
      .optional()
      .describe(
        'Every document describes a user that exists only on its host, and carries `user.name` and `host.id`. The user and host ids are then derived from those two fields alone. Defaults to false.'
      ),
    commands: z
      .string()
      .min(1)
      .max(MAX_QUERY_PART_LENGTH)
      .describe('The rest of the query, which can read the entity id columns.'),
    filter: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('A Query DSL filter applied to the documents before the query runs.'),
    params: z
      .array(paramSchema)
      .max(MAX_PARAMS)
      .optional()
      .describe('The values of the `?` placeholders of the query, in order.'),
  })
);

const cellSchema = lazySchema(() => z.union([z.string(), z.number(), z.boolean(), z.null()]));

/** The response of the ES|QL query API, as `elasticsearch.esql.query` returns it, and the query. */
export const esqlQueryOutputSchema = lazySchema(() =>
  z.looseObject({
    query: z.string().describe('The ES|QL query the step built and ran.'),
    took: z.number().optional(),
    is_partial: z.boolean().optional(),
    columns: z.array(z.object({ name: z.string(), type: z.string() })),
    values: z.array(z.array(z.union([cellSchema, z.array(cellSchema)]))),
  })
);

export const esqlQueryStepCommonDefinition: CommonStepDefinition<
  typeof esqlQueryInputSchema,
  typeof esqlQueryOutputSchema
> = {
  id: ESQL_QUERY_STEP_ID,
  label: i18n.translate('entityStore.workflow.steps.esqlQuery.label', {
    defaultMessage: 'Query Entity IDs with ES|QL',
  }),
  description: i18n.translate('entityStore.workflow.steps.esqlQuery.description', {
    defaultMessage:
      'Run an ES|QL query that derives Entity Store entity ids from the documents it reads.',
  }),
  category: StepCategory.KibanaEntityStore,
  exposure: 'managed_only',
  inputSchema: esqlQueryInputSchema,
  outputSchema: esqlQueryOutputSchema,
  documentation: {
    details: i18n.translate('entityStore.workflow.steps.esqlQuery.documentation.details', {
      defaultMessage:
        'Builds one ES|QL query from `source`, the entity ids and `commands`, in that order, and ' +
        'runs it as the identity the workflow runs as. For each entry of `entity_ids` the query ' +
        'derives the id (EUID) the Entity Store gives the entity of that type in a document, ' +
        'writes it to `column`, and drops the rows without one. With `host_scoped_users` the ' +
        'user and host ids are derived from `user.name` and `host.id` alone, which is much ' +
        'cheaper and only correct when every document describes a user of its host. The query starts with ' +
        '`SET unmapped_fields="nullify";`, so `source` must not set it, and its request times ' +
        'out after 60 seconds. The output is the response of the ES|QL query API, like the ' +
        'output of `elasticsearch.esql.query`, with the query that ran added as `query`.',
    }),
    examples: [
      `## Read the hosts each user logged in to
\`\`\`yaml
- name: query_targets
  type: ${ESQL_QUERY_STEP_ID}
  with:
    source: |
      FROM logs-jamf_pro.events-default
      | WHERE event.action == "UserLogin"
    entity_ids:
      - entity_type: user
        column: actorUserId
      - entity_type: host
        column: targetEntityId
        expand: true
    commands: |
      | STATS communicates_with = VALUES(targetEntityId) BY actorUserId
      | LIMIT 3500
\`\`\``,
    ],
  },
};
