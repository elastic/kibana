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

const GrafanaAlertEventSchema = lazySchema(() =>
  z.object({
    body: z
      .object({
        receiver: z.unknown().optional(),
        status: z.unknown().optional(),
        orgId: z.unknown().optional(),
        alerts: z
          .array(
            z
              .object({
                status: z.unknown().optional(),
                labels: z.unknown().optional(),
                annotations: z.unknown().optional(),
                startsAt: z.unknown().optional(),
                endsAt: z.unknown().optional(),
                generatorURL: z.unknown().optional(),
                fingerprint: z.unknown().optional(),
                silenceURL: z.unknown().optional(),
                dashboardURL: z.unknown().optional(),
                panelURL: z.unknown().optional(),
                values: z.unknown().optional(),
                valueString: z.unknown().optional(),
              })
              .loose()
          )
          .describe('Alerts grouped into this notification. Each has its own status.'),
        groupLabels: z.unknown().optional(),
        commonLabels: z.unknown().optional(),
        commonAnnotations: z.unknown().optional(),
        externalURL: z.unknown().optional(),
        version: z.unknown().optional(),
        groupKey: z.unknown().optional(),
        truncatedAlerts: z.unknown().optional(),
        title: z.unknown().optional(),
        state: z.unknown().optional(),
        message: z.unknown().optional(),
      })
      .loose()
      .describe('Grafana webhook contact point JSON body.'),
  })
);

export const grafanaAlert = {
  name: 'grafana.alert',
  eventSchema: GrafanaAlertEventSchema,
} as const satisfies ConnectorEventTopicDefinition;
