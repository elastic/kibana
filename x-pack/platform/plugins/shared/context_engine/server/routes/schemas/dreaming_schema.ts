/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION,
  DEFAULT_MAINTENANCE_INTERVAL,
  DEFAULT_MAINTENANCE_NEIGHBORS,
  DEFAULT_MAINTENANCE_SWEEP_SIZE,
  DREAMING_TYPE_PATTERN,
  MAINTENANCE_CONFIDENCE_LEVELS,
  MAINTENANCE_CONFLICT_POLICIES,
  MAINTENANCE_CONFLICT_RESOLUTIONS,
  MAINTENANCE_CONFLICT_WINNERS,
  MAINTENANCE_MODES,
  MAINTENANCE_TIE_POLICIES,
  MAX_MAINTENANCE_NEIGHBORS,
  MAX_MAINTENANCE_SWEEP_SIZE,
  MAX_DREAMING_CONNECTOR_ID_LENGTH,
  MAX_DREAMING_ENTITY_ATTRIBUTES,
  MAX_DREAMING_ENTITY_TYPES,
  MAX_DREAMING_FACT_TYPES,
  MAX_DREAMING_INSTRUCTIONS_LENGTH,
  MAX_DREAMING_INTERVAL_LENGTH,
  MAX_DREAMING_RELATIONSHIP_TYPES,
  MAX_DREAMING_TYPE_DESCRIPTION_LENGTH,
  MAX_DREAMING_TYPE_LENGTH,
  MIN_DREAMING_INTERVAL_MINUTES,
  RESERVED_ENTITY_ATTRIBUTE_KEYS,
  MAX_DREAMING_WORKFLOW_ID_LENGTH,
  validateDreamingConfig,
} from '../../../common/dreaming';
import {
  MAX_TRANSCRIPT_SETTLE_MINUTES,
  MIN_TRANSCRIPT_SETTLE_MINUTES,
  DEFAULT_TRANSCRIPT_SETTLE_MINUTES,
} from '../../../common/step_types/dreaming_memory';
import { validateDreamingInterval } from '../../../common/validation';
const MAX_WORKFLOW_EXECUTION_ID_LENGTH = 256;
const MAX_DREAMING_WORKFLOWS = 10;

const validateType = (value: string): string | undefined =>
  DREAMING_TYPE_PATTERN.test(value)
    ? undefined
    : 'Must use lowercase letters, digits, and underscores only.';

const typeSchema = (description: string) =>
  schema.string({
    minLength: 1,
    maxLength: MAX_DREAMING_TYPE_LENGTH,
    validate: validateType,
    meta: { description },
  });

const attributeKeySchema = schema.string({
  minLength: 1,
  maxLength: MAX_DREAMING_TYPE_LENGTH,
  validate: (value) =>
    validateType(value) ??
    (RESERVED_ENTITY_ATTRIBUTE_KEYS.includes(value)
      ? `'${value}' is kept for dreaming's own use.`
      : undefined),
});

const typeDescriptionSchema = schema.maybe(
  schema.string({
    maxLength: MAX_DREAMING_TYPE_DESCRIPTION_LENGTH,
    meta: { description: 'What the type means, as the dreaming model reads it.' },
  })
);

const validateWholeNumber = (value: number): string | undefined =>
  Number.isInteger(value) ? undefined : 'Must be a whole number.';

const maintenanceSchema = schema.object(
  {
    enabled: schema.boolean({
      meta: { description: 'Whether maintenance runs on its schedule.' },
    }),
    mode: schema.maybe(
      schema.oneOf([schema.literal(MAINTENANCE_MODES[0]), schema.literal(MAINTENANCE_MODES[1])], {
        meta: {
          description:
            '`report` lists the changes maintenance would make without making them; `apply` makes them. Defaults to `report`.',
        },
      })
    ),
    schedule: schema.maybe(
      schema.object({
        interval: schema.string({
          maxLength: MAX_DREAMING_INTERVAL_LENGTH,
          validate: validateDreamingInterval,
          meta: {
            description: `How often maintenance runs. At least ${MIN_DREAMING_INTERVAL_MINUTES} minutes. Defaults to \`${DEFAULT_MAINTENANCE_INTERVAL}\`.`,
          },
        }),
      })
    ),
    neighbors: schema.maybe(
      schema.number({
        min: 1,
        max: MAX_MAINTENANCE_NEIGHBORS,
        validate: validateWholeNumber,
        meta: {
          description: `How many similar items each reviewed item is compared with. Defaults to ${DEFAULT_MAINTENANCE_NEIGHBORS}.`,
        },
      })
    ),
    sweep_size: schema.maybe(
      schema.number({
        min: 1,
        max: MAX_MAINTENANCE_SWEEP_SIZE,
        validate: validateWholeNumber,
        meta: {
          description: `How many unchanged items each run also reviews, so every item is reviewed in time. Defaults to ${DEFAULT_MAINTENANCE_SWEEP_SIZE}.`,
        },
      })
    ),
    conflict_resolution: schema.maybe(
      schema.oneOf(
        [
          schema.literal(MAINTENANCE_CONFLICT_RESOLUTIONS[0]),
          schema.literal(MAINTENANCE_CONFLICT_RESOLUTIONS[1]),
          schema.literal(MAINTENANCE_CONFLICT_RESOLUTIONS[2]),
          schema.literal(MAINTENANCE_CONFLICT_RESOLUTIONS[3]),
        ],
        {
          meta: {
            description: `How aggressively maintenance resolves contradicting facts on its own, from \`review_all\` (every contradiction goes to \`needs_review\`) to \`auto\` (settle all contradictions). Defaults to \`${DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION}\`.`,
          },
        }
      )
    ),
    conflict_policy: schema.maybe(
      schema.oneOf(
        [
          schema.literal(MAINTENANCE_CONFLICT_POLICIES[0]),
          schema.literal(MAINTENANCE_CONFLICT_POLICIES[1]),
          schema.literal(MAINTENANCE_CONFLICT_POLICIES[2]),
        ],
        {
          meta: {
            description:
              'Advanced override for which contradiction labels (`changed`, `conflict`) maintenance may settle automatically.',
          },
        }
      )
    ),
    conflict_winner: schema.maybe(
      schema.oneOf(
        [
          schema.literal(MAINTENANCE_CONFLICT_WINNERS[0]),
          schema.literal(MAINTENANCE_CONFLICT_WINNERS[1]),
          schema.literal(MAINTENANCE_CONFLICT_WINNERS[2]),
        ],
        {
          meta: {
            description:
              'Advanced override for how maintenance picks the winning fact in a conflict (`recency`, `occurrences`, or `consistent`).',
          },
        }
      )
    ),
    min_confidence: schema.maybe(
      schema.oneOf(
        [
          schema.literal(MAINTENANCE_CONFIDENCE_LEVELS[0]),
          schema.literal(MAINTENANCE_CONFIDENCE_LEVELS[1]),
          schema.literal(MAINTENANCE_CONFIDENCE_LEVELS[2]),
        ],
        {
          meta: {
            description:
              'Advanced override for the minimum model confidence (`low`, `medium`, `high`) required to auto-settle a contradiction.',
          },
        }
      )
    ),
    on_tie: schema.maybe(
      schema.oneOf(
        [schema.literal(MAINTENANCE_TIE_POLICIES[0]), schema.literal(MAINTENANCE_TIE_POLICIES[1])],
        {
          meta: {
            description:
              'Advanced override for whether tied contradictions go to `needs_review` or break ties deterministically (`auto`).',
          },
        }
      )
    ),
  },
  {
    meta: {
      description:
        'How the AI Index memory is kept tidy: duplicates merged, contradictions and stale items fixed. Omitted: maintenance does not run.',
    },
  }
);

export const dreamingConfigSchema = schema.object(
  {
    enabled: schema.boolean({
      meta: { description: 'Whether dreaming runs on its schedule.' },
    }),
    schedule: schema.maybe(
      schema.object({
        interval: schema.string({
          maxLength: MAX_DREAMING_INTERVAL_LENGTH,
          validate: validateDreamingInterval,
          meta: {
            description: `How often to dream, for example \`1h\` or \`24h\`. At least ${MIN_DREAMING_INTERVAL_MINUTES} minutes. Defaults to \`24h\`.`,
          },
        }),
      })
    ),
    instructions: schema.maybe(
      schema.string({
        maxLength: MAX_DREAMING_INSTRUCTIONS_LENGTH,
        meta: {
          description:
            'What dreaming is told about the AI Index: what it holds, who uses it, and what to record or skip.',
        },
      })
    ),
    connector_id: schema.maybe(
      schema.string({
        minLength: 1,
        maxLength: MAX_DREAMING_CONNECTOR_ID_LENGTH,
        meta: {
          description:
            "The AI connector dreaming prompts. Omitted: Context Engine's default model.",
        },
      })
    ),
    settle_minutes: schema.maybe(
      schema.number({
        min: MIN_TRANSCRIPT_SETTLE_MINUTES,
        max: MAX_TRANSCRIPT_SETTLE_MINUTES,
        validate: validateWholeNumber,
        meta: {
          description: `How many minutes transcript dreaming leaves events it has just saved for the next run, so a turn still running is not read half way. Defaults to ${DEFAULT_TRANSCRIPT_SETTLE_MINUTES}.`,
        },
      })
    ),
    facts: schema.maybe(
      schema.nullable(
        schema.arrayOf(
          schema.object({
            type: typeSchema('The fact type, stored as the KI type `fact.<type>`.'),
            description: typeDescriptionSchema,
          }),
          {
            maxSize: MAX_DREAMING_FACT_TYPES,
            meta: { description: 'Fact types to build. Omitted or empty: no facts.' },
          }
        )
      )
    ),
    entities: schema.maybe(
      schema.nullable(
        schema.object(
          {
            nodes: schema.arrayOf(
              schema.object({
                type: typeSchema('The entity type, stored as the KI type `entity.<type>`.'),
                description: typeDescriptionSchema,
                attributes: schema.maybe(
                  schema.arrayOf(attributeKeySchema, {
                    maxSize: MAX_DREAMING_ENTITY_ATTRIBUTES,
                    meta: {
                      description:
                        'Attribute keys, stored on the entity as they are, for example `tier`.',
                    },
                  })
                ),
              }),
              {
                maxSize: MAX_DREAMING_ENTITY_TYPES,
                meta: { description: 'Entity types to build. Empty: no entities.' },
              }
            ),
          },
          {
            meta: {
              description: 'Entity types (nodes). Omitted or null: no entities.',
            },
          }
        )
      )
    ),
    relationships: schema.maybe(
      schema.nullable(
        schema.arrayOf(
          schema.object({
            type: typeSchema(
              'The relationship type, such as `member_of`, stored on the relationship KI as `attributes["relationship.relation"]`.'
            ),
            description: typeDescriptionSchema,
          }),
          {
            maxSize: MAX_DREAMING_RELATIONSHIP_TYPES,
            meta: {
              description:
                'Relationship types between the entities dreaming builds, each stored as a `memory.relationship` KI. When set, facts also link to the entities they are about with the built-in `about` type, which cannot be configured. Omitted or empty: no relationships.',
            },
          }
        )
      )
    ),
    maintenance: schema.maybe(maintenanceSchema),
  },
  {
    validate: validateDreamingConfig,
    meta: {
      description:
        'What the AI Index learns from its memories: facts, entities, and the relationships between them.',
    },
  }
);

const workflowIdsSchema = schema.arrayOf(
  schema.string({
    maxLength: MAX_DREAMING_WORKFLOW_ID_LENGTH,
    meta: { description: 'A dreaming workflow attached to the AI Index.' },
  }),
  { maxSize: MAX_DREAMING_WORKFLOWS }
);

export const dreamingResponseSchema = () =>
  schema.object({
    dreaming: dreamingConfigSchema,
    workflow_ids: workflowIdsSchema,
  });

export const getDreamingResponseSchema = () =>
  schema.object({
    dreaming: dreamingConfigSchema,
    workflow_ids: workflowIdsSchema,
  });

export const runDreamingResponseSchema = () =>
  schema.object({
    executions: schema.arrayOf(
      schema.object({
        workflow_id: schema.string({ maxLength: MAX_DREAMING_WORKFLOW_ID_LENGTH }),
        execution_id: schema.string({ maxLength: MAX_WORKFLOW_EXECUTION_ID_LENGTH }),
      }),
      { maxSize: MAX_DREAMING_WORKFLOWS }
    ),
    failed: schema.arrayOf(schema.string({ maxLength: MAX_DREAMING_WORKFLOW_ID_LENGTH }), {
      maxSize: MAX_DREAMING_WORKFLOWS,
    }),
    skipped: schema.arrayOf(schema.string({ maxLength: MAX_DREAMING_WORKFLOW_ID_LENGTH }), {
      maxSize: MAX_DREAMING_WORKFLOWS,
    }),
  });
