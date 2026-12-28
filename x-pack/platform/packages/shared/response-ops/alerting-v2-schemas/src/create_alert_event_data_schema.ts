/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, isoDateTime, lazySchema } from '@kbn/zod/v4';
import { ALERT_EPISODE_STATUS } from './alert_action_schema';
import { alertEventConfigTypeSchema } from './alert_event_schema';
import { tagsSchema } from './common';
import {
  ID_MAX_LENGTH,
  MAX_ALERT_EVENT_DATA_KEYS,
  MAX_FIELD_NAME_LENGTH,
  MAX_FINGERPRINT_FIELDS,
  MAX_FINGERPRINT_LENGTH,
} from './constants';
import { alertEventSeveritySchema } from './severity';

/**
 * Same four lifecycle states as {@link ALERT_EPISODE_STATUS} / alert_events.ts.
 * All can be set explicitly by external callers; when omitted, status defaults to active.
 */
const externalAlertStatusSchema = lazySchema(() =>
  z.enum([
    ALERT_EPISODE_STATUS.ACTIVE,
    ALERT_EPISODE_STATUS.INACTIVE,
    ALERT_EPISODE_STATUS.PENDING,
    ALERT_EPISODE_STATUS.RECOVERING,
  ])
);

const RESERVED_SOURCE_PREFIX = 'elastic';

/** The shape of a source, without the reserved-prefix rule. Internal callers use this one. */
export const eventSourceSchema = lazySchema(() => z.string().min(1).max(ID_MAX_LENGTH));

/**
 * Shared by Create Alert and Create Signal so both apply the same source rules on the
 * external surface (the workflow steps).
 */
export const externalEventSourceSchema = lazySchema(() =>
  eventSourceSchema.refine((v) => !v.startsWith(RESERVED_SOURCE_PREFIX), {
    message:
      'source cannot start with "elastic" — this prefix is reserved for Elastic-produced events.',
  })
);

/**
 * Shared request-body fields (no `source`).
 *
 * Closed object (`.strict()`): unknown top-level keys are rejected. Callers put
 * vendor-specific dimensions under `data` and name them in `fingerprint_fields`
 * (resolved only under `data`, e.g. `monitor_id` or `labels.env`). Top-level
 * identity uses `fingerprint` or `rule_id` instead.
 *
 * Display name / backlink are not first-class request fields — callers who
 * want them put `rule_name` / `source_alert_url` inside `data`. The UI reads those
 * keys when present.
 */
export const createAlertEventBodyBaseObjectSchema = lazySchema(() =>
  z
    .object({
      // At least one of fingerprint / fingerprint_fields / rule_id is required
      // (enforced by .superRefine below). Priority when resolving the series key:
      // fingerprint > fingerprint_fields > rule_id (hashed with source).
      fingerprint: z.string().min(1).max(MAX_FINGERPRINT_LENGTH).optional(),
      fingerprint_fields: z
        .array(z.string().min(1).max(MAX_FIELD_NAME_LENGTH))
        .min(1)
        .max(MAX_FINGERPRINT_FIELDS)
        .optional(),
      rule_id: z.string().min(1).max(ID_MAX_LENGTH).optional(),

      alert_status: externalAlertStatusSchema.optional(),
      data: z
        .record(z.string().max(MAX_FIELD_NAME_LENGTH), z.any())
        .optional()
        .superRefine((data, ctx) => {
          if (data != null && Object.keys(data).length > MAX_ALERT_EVENT_DATA_KEYS) {
            ctx.addIssue({
              code: 'custom',
              message: `data must have at most ${MAX_ALERT_EVENT_DATA_KEYS} keys`,
            });
          }
        }),
      timestamp: isoDateTime()
        .optional()
        .describe(
          'The ISO datetime when the event occurred at the source. Defaults to the time the request is received.'
        ),
      severity: alertEventSeveritySchema.optional(),
    })
    .strict()
);

const refineIdentityFields = (
  body: z.infer<typeof createAlertEventBodyBaseObjectSchema>,
  ctx: z.RefinementCtx
) => {
  if (!body.fingerprint && !body.fingerprint_fields?.length && !body.rule_id) {
    ctx.addIssue({
      code: 'custom',
      message:
        'one of fingerprint, fingerprint_fields, or rule_id is required to establish a stable series identity',
      path: ['fingerprint'],
    });
  }
};

const createAlertEventObjectSchema = lazySchema(() =>
  createAlertEventBodyBaseObjectSchema
    .extend({
      source: externalEventSourceSchema,
      routing: z
        .object({
          tags: tagsSchema.min(1).describe('Routing tags stored on this alert event.'),
        })
        .strict()
        .optional()
        .describe('Action-policy routing tags. Omit to leave routing unset.'),
    })
    .strict()
);

/**
 * Used as the input schema for the `alerting.create_alert` workflow step.
 */
export const createAlertEventDataSchema = lazySchema(() =>
  createAlertEventObjectSchema.superRefine(refineIdentityFields)
);

/**
 * The Kibana config that produced an alert or signal event, e.g. an external source. Only the
 * internal (client) schemas accept it: the workflow steps reject it, so a workflow cannot
 * attribute its events to a config it does not own.
 */
export const eventConfigSchema = lazySchema(() =>
  z
    .object({
      type: alertEventConfigTypeSchema,
      id: z.string().min(1).max(ID_MAX_LENGTH),
      version: z.number().int().min(1).optional(),
    })
    .strict()
);

/**
 * Used by `AlertEventsClient.createAlertEvent`. Adds `config` ({@link eventConfigSchema}).
 */
export const createAlertEventInternalDataSchema = lazySchema(() =>
  createAlertEventObjectSchema
    .extend({
      config: eventConfigSchema.optional(),
    })
    .strict()
    .superRefine(refineIdentityFields)
);

export const createAlertEventResponseSchema = lazySchema(() =>
  z.object({
    group_hash: z.string(),
    alert_id: z.string(),
  })
);

/** Normalized ingest payload — `source` is always present past the HTTP edge. */
export type CreateAlertEventData = z.infer<typeof createAlertEventInternalDataSchema>;
export type CreateAlertEventResponse = z.infer<typeof createAlertEventResponseSchema>;
