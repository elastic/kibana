/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { collectValues as collect, newestValue } from './field_retention_operations';
import type { EntityDefinitionManagedBy, ManagedEntityDefinitionWithoutId } from './entity_schema';
import { PLUGIN_ID } from '../../plugin_id';
import {
  ENTITY_SOURCE_FIELD_EVALUATION,
  getCommonFieldDescriptions,
  getEntityFieldsDescriptions,
  isNotEmptyCondition,
} from './common_fields';

/** The agent's name as Elastic Defend tags it on every event in the agent's process tree. */
export const AI_AGENT_NAME_FIELD = 'process.ai_agent.name';

/**
 * An AI application running on a device, such as Claude Code on a laptop: one entity per agent
 * name and host, shared by everyone who runs it there. Built from Elastic Defend's
 * `process.ai_agent.*` fields, which are on the agent's own process and its descendants.
 *
 * The signed-in account (`process.ai_agent.email`) and the OS users are collected for display
 * only. They are not part of the identity: an account follows a person across devices, and a
 * child process can run as another OS user.
 */
export const aiAgentEntityDefinition: ManagedEntityDefinitionWithoutId & {
  managedBy: EntityDefinitionManagedBy;
} = {
  type: 'ai_agent',
  managedBy: { kind: 'plugin', id: PLUGIN_ID },
  name: 'AI Agent',
  description:
    'An AI application running on a device, such as Claude Code on a laptop. Identified by process.ai_agent.name and host.id.',
  identityField: {
    euidRanking: {
      branches: [
        {
          ranking: [[{ field: AI_AGENT_NAME_FIELD }, { sep: '@' }, { field: 'host.id' }]],
        },
      ],
    },
    documentsFilter: {
      and: [isNotEmptyCondition(AI_AGENT_NAME_FIELD), isNotEmptyCondition('host.id')],
    },
  },
  extraction: {
    entityTypeFallback: 'AI Agent',
    // No additional condition: the documents filter already requires both identity fields.
    creatableFromSingleDocument: {},
    fieldEvaluations: [ENTITY_SOURCE_FIELD_EVALUATION],
    fields: [
      newestValue({ destination: 'entity.name', source: AI_AGENT_NAME_FIELD }),

      newestValue({ source: AI_AGENT_NAME_FIELD }),
      collect({ source: 'process.ai_agent.email' }),

      newestValue({ source: 'host.id' }),
      newestValue({ source: 'host.name' }),
      collect({ source: 'host.os.type' }),
      newestValue({ source: 'host.os.platform' }),

      collect({ source: 'user.name' }),

      ...getCommonFieldDescriptions('ai_agent'),
      ...getEntityFieldsDescriptions('ai_agent'),
    ],
  },
} as const satisfies ManagedEntityDefinitionWithoutId;
