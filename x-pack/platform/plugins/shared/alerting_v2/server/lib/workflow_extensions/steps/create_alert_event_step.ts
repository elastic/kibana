/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { KibanaRequest } from '@kbn/core/server';
import { createAlertEventDataSchema, type CreateAlertEventData } from '@kbn/alerting-v2-schemas';
import { createAlertEventStepCommonDefinition } from '../../../../common/workflows/steps/create_alert_event_step_common';
import type { AlertEventsClientApi } from '../../../types';
import { getAuthorizedWriteRequest, throwStepExecutionError } from './event_step_helpers';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasNoTags = (tags: unknown): boolean =>
  tags === undefined || tags === null || (Array.isArray(tags) && tags.length === 0);

/** Translates rendered step input into validated alert event data. */
const toAlertEvent = (input: unknown): CreateAlertEventData => {
  if (!isRecord(input)) {
    return createAlertEventDataSchema.parse(input);
  }
  const { routing, ...eventData } = input;
  const tags = isRecord(routing) ? routing.tags : undefined;
  // A templated `routing.tags` renders `undefined` when its source has no tags, and the schema
  // rejects `routing` without tags, so the alert is created unrouted.
  return createAlertEventDataSchema.parse({
    ...eventData,
    ...(hasNoTags(tags) ? {} : { routing: { tags } }),
  });
};

export function getCreateAlertEventStepDefinition(
  getAlertEventsClient: (request: KibanaRequest) => Promise<AlertEventsClientApi>,
  checkAlertWritePrivilege: (request: KibanaRequest) => Promise<boolean>
) {
  return createServerStepDefinition({
    ...createAlertEventStepCommonDefinition,
    handler: async (context) => {
      const request = await getAuthorizedWriteRequest(
        context,
        checkAlertWritePrivilege,
        'Insufficient privileges to create alert events'
      );

      const client = await getAlertEventsClient(request);

      try {
        const alertEvent = toAlertEvent(context.input);
        const result = await client.createAlertEvent(alertEvent, {
          abortSignal: context.abortSignal,
        });
        return { output: result };
      } catch (error) {
        return throwStepExecutionError(error, {
          abortSignal: context.abortSignal,
          fallbackMessage: 'Failed to create alert event',
        });
      }
    },
  });
}
