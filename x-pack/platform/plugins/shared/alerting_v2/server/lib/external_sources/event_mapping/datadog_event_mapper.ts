/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createAlertEventDataSchema,
  createSignalEventInternalDataSchema,
} from '@kbn/alerting-v2-schemas';
import { stringifyZodError } from '@kbn/zod-helpers/v4';
import type { DatadogAlertFields } from './datadog_event_payload';
import { parseDatadogAlertFields } from './datadog_event_payload';
import type {
  ExternalSourceAlertMapOptions,
  ExternalSourceEventMapOptions,
  ExternalSourceEventMapper,
} from './types';

const DATADOG_SOURCE = 'datadog';
const RECOVERED_PREFIX = 'Recovered';

/** Datadog sends `Recovered` and `Recovered from Warn` for a monitor that went back to normal. */
const isRecoveredTransition = (transition: string): boolean =>
  transition.slice(0, RECOVERED_PREFIX.length) === RECOVERED_PREFIX;

const buildFingerprint = (
  externalSourceId: string,
  { monitorId, scopes }: DatadogAlertFields
): string => `${externalSourceId}:${monitorId}:${scopes}`;

const buildData = (fields: DatadogAlertFields): Record<string, string> => ({
  rule_name: fields.title,
  monitor_id: fields.monitorId,
  transition: fields.transition,
  message: fields.message,
  source_alert_url: fields.url,
  priority: fields.severity,
  tags: fields.tags,
  alert_type: fields.alertType,
  alert_query: fields.alertQuery,
  event_type: fields.eventType,
  scopes: fields.scopes,
  event_id: fields.eventId,
});

/**
 * Mirrors `datadog_alert_translation.yaml`, the managed workflow that turns a `datadog.alert`
 * event into an alert event, except that the fingerprint starts with the external source id.
 * The signal variant keeps the same identity and data, and records the transition as the
 * signal status instead of an alert lifecycle status.
 */
export const datadogEventMapper: ExternalSourceEventMapper = {
  type: 'datadog',

  toAlert: (
    eventData: unknown,
    { externalSourceId, routingTags = [] }: ExternalSourceAlertMapOptions
  ) => {
    const parsedFields = parseDatadogAlertFields(eventData);
    if (!parsedFields.ok) {
      return parsedFields;
    }
    const { fields } = parsedFields;

    const validated = createAlertEventDataSchema.safeParse({
      source: DATADOG_SOURCE,
      fingerprint: buildFingerprint(externalSourceId, fields),
      alert_status: isRecoveredTransition(fields.transition) ? 'inactive' : 'active',
      data: buildData(fields),
      ...(routingTags.length > 0 ? { routing: { tags: [...routingTags] } } : {}),
    });
    if (!validated.success) {
      return {
        ok: false,
        reason: 'invalid_payload',
        message: stringifyZodError(validated.error),
      };
    }
    return { ok: true, event: validated.data };
  },

  toSignal: (eventData: unknown, { externalSourceId }: ExternalSourceEventMapOptions) => {
    const parsedFields = parseDatadogAlertFields(eventData);
    if (!parsedFields.ok) {
      return parsedFields;
    }
    const { fields } = parsedFields;

    const validated = createSignalEventInternalDataSchema.safeParse({
      source: DATADOG_SOURCE,
      fingerprint: buildFingerprint(externalSourceId, fields),
      status: isRecoveredTransition(fields.transition) ? 'recovered' : 'breached',
      data: buildData(fields),
    });
    if (!validated.success) {
      return {
        ok: false,
        reason: 'invalid_payload',
        message: stringifyZodError(validated.error),
      };
    }
    return { ok: true, event: validated.data };
  },
};
