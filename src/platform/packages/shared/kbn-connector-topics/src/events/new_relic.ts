/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorEventTopicDefinition } from './connector_event_topic';

const NewRelicAlertEventSchema = lazySchema(() =>
  z.object({
    body: z
      .object({
        id: z.unknown().optional(),
        issueUrl: z.unknown().optional(),
        title: z.unknown().optional(),
        priority: z.unknown().optional(),
        impactedEntities: z.unknown().optional(),
        totalIncidents: z.unknown().optional(),
        state: z.unknown().optional(),
        trigger: z.unknown().optional(),
        isCorrelated: z.unknown().optional(),
        createdAt: z.unknown().optional(),
        updatedAt: z.unknown().optional(),
        sources: z.unknown().optional(),
        alertPolicyNames: z.unknown().optional(),
        alertConditionNames: z.unknown().optional(),
        workflowName: z.unknown().optional(),
      })
      .loose()
      .describe('New Relic webhook JSON body.'),
  })
);

export const newRelicAlert = {
  name: 'new_relic.alert',
  eventSchema: NewRelicAlertEventSchema,
} as const satisfies ConnectorEventTopicDefinition;
