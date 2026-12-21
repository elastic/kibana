/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { stringifyValue } from '../../stringify_value';
import type { ExternalSourceEventSkipReason } from './types';

/**
 * The data of a `datadog.alert` connector event: the raw Datadog webhook body, which the
 * connector only checks loosely, plus hub fields this mapper does not read.
 */
const datadogEventDataSchema = lazySchema(() =>
  z.object({
    body: z.record(z.string(), z.unknown()),
  })
);

/**
 * The Datadog webhook fields the alert mapping uses, each as a string. A missing field is an
 * empty string, as in the managed workflow this mapping replaces.
 */
export interface DatadogAlertFields {
  readonly monitorId: string;
  readonly scopes: string;
  readonly transition: string;
  readonly title: string;
  readonly message: string;
  readonly url: string;
  readonly severity: string;
  readonly tags: string;
  readonly alertType: string;
  readonly alertQuery: string;
  readonly eventType: string;
  readonly eventId: string;
}

export type DatadogAlertFieldsResult =
  | { readonly ok: true; readonly fields: DatadogAlertFields }
  | {
      readonly ok: false;
      readonly reason: ExternalSourceEventSkipReason;
      readonly message: string;
    };

/**
 * Narrows the data of a `datadog.alert` event. The identity of a Datadog alert is its monitor
 * and scopes, so an event without either is rejected, as the connector does before it emits.
 */
export const parseDatadogAlertFields = (eventData: unknown): DatadogAlertFieldsResult => {
  const parsed = datadogEventDataSchema.safeParse(eventData);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid_payload',
      message: 'The Datadog event data has no webhook body object.',
    };
  }

  const { body } = parsed.data;
  const { monitor_id: monitorId, scopes } = body;
  if (monitorId === undefined || monitorId === null || scopes === undefined || scopes === null) {
    return {
      ok: false,
      reason: 'missing_identity',
      message: 'The Datadog webhook body needs both monitor_id and scopes.',
    };
  }

  return {
    ok: true,
    fields: {
      monitorId: stringifyValue(monitorId),
      scopes: stringifyValue(scopes),
      transition: stringifyValue(body.alert_transition),
      title: stringifyValue(body.title),
      message: stringifyValue(body.message),
      url: stringifyValue(body.url),
      severity: stringifyValue(body.severity),
      tags: stringifyValue(body.tags),
      alertType: stringifyValue(body.alert_type),
      alertQuery: stringifyValue(body.alert_query),
      eventType: stringifyValue(body.event_type),
      eventId: stringifyValue(body.id),
    },
  };
};
