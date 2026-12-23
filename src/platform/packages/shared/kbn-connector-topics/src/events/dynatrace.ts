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

const DynatraceAlertEventSchema = lazySchema(() =>
  z.object({
    body: z
      .object({
        State: z.unknown().optional().describe('Problem state: OPEN or RESOLVED.'),
        PID: z
          .unknown()
          .optional()
          .describe('Unique system identifier of the problem. The alert fingerprint.'),
        ProblemID: z
          .unknown()
          .optional()
          .describe('Display number of the problem, for example P-2307288.'),
        ProblemTitle: z.unknown().optional().describe('Short description of the problem.'),
        ProblemURL: z.unknown().optional().describe('Link to the problem in Dynatrace.'),
        ProblemSeverity: z
          .unknown()
          .optional()
          .describe(
            'Severity level: AVAILABILITY, ERROR, PERFORMANCE, RESOURCE_CONTENTION, or CUSTOM_ALERT.'
          ),
        ProblemImpact: z
          .unknown()
          .optional()
          .describe('Impact level: APPLICATION, SERVICE, or INFRASTRUCTURE.'),
        ImpactedEntity: z
          .unknown()
          .optional()
          .describe('Comma-separated names of the impacted entities.'),
        ImpactedEntities: z
          .unknown()
          .optional()
          .describe('JSON array of the impacted entities, each with type, name, and entity id.'),
        Tags: z.unknown().optional().describe('Comma-separated tags of the impacted entities.'),
      })
      .loose()
      .describe('Dynatrace problem notification webhook JSON body.'),
  })
);

export const dynatraceAlert = {
  name: 'dynatrace.alert',
  eventSchema: DynatraceAlertEventSchema,
} as const satisfies ConnectorEventTopicDefinition;
