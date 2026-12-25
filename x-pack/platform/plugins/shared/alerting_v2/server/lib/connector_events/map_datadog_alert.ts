/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAlertEventDataSchema, type CreateAlertEventData } from '@kbn/alerting-v2-schemas';
import type { DatadogAlertBody } from './datadog_alert_topic';

const DATADOG_SOURCE = 'datadog';
const RECOVERED_TRANSITION_PREFIX = 'Recovered';

/**
 * Renders a webhook value the way a Liquid `{{ value }}` output did in the
 * former managed workflow, so fingerprints of existing alerts stay stable.
 */
const toTemplateString = (value: unknown): string => {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(toTemplateString).join('');
  }
  return String(value);
};

/** Returns true when the body identifies a Datadog monitor alert (monitor id and scopes). */
export const hasDatadogAlertIdentity = ({ monitor_id: monitorId, scopes }: DatadogAlertBody) =>
  monitorId !== null && monitorId !== undefined && scopes !== null && scopes !== undefined;

/** Maps a Datadog webhook body to an alert event. Throws when the result is not a valid alert event. */
export const mapDatadogAlert = (body: DatadogAlertBody): CreateAlertEventData => {
  const monitorId = toTemplateString(body.monitor_id);
  const scopes = toTemplateString(body.scopes);
  const transition = toTemplateString(body.alert_transition);

  return createAlertEventDataSchema.parse({
    source: DATADOG_SOURCE,
    fingerprint: `${monitorId}:${scopes}`,
    alert_status: transition.startsWith(RECOVERED_TRANSITION_PREFIX) ? 'inactive' : 'active',
    data: {
      rule_name: toTemplateString(body.title),
      monitor_id: monitorId,
      transition,
      message: toTemplateString(body.message),
      source_alert_url: toTemplateString(body.url),
      priority: toTemplateString(body.severity),
      tags: toTemplateString(body.tags),
      alert_type: toTemplateString(body.alert_type),
      alert_query: toTemplateString(body.alert_query),
      event_type: toTemplateString(body.event_type),
      scopes,
      event_id: toTemplateString(body.id),
    },
  });
};
