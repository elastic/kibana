/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';

/**
 * The browser reporter keeps a single User-Agent entry per report.
 */
export const MAX_USER_AGENT_ENTRIES = 10;
/**
 * Entries are deduplicated by `appName-type-eventName` and flushed every 90s (up to ~6min on retries),
 * so a report only holds the distinct counters a single browser triggered in that window.
 */
export const MAX_UI_COUNTER_ENTRIES = 1000;
/**
 * Entries are deduplicated by `appId-viewId`, and Kibana registers ~150 apps and views in total.
 */
export const MAX_APPLICATION_USAGE_ENTRIES = 500;

/**
 * App names, event names and types become part of saved object IDs
 * (e.g. `usage-counter:{appName}:{eventName}:{type}:ui:{YYYYMMDD}`), which Elasticsearch caps at 512 bytes.
 */
export const MAX_APP_NAME_LENGTH = 128;
export const MAX_EVENT_NAME_LENGTH = 256;
export const MAX_TYPE_LENGTH = 64;
/**
 * Keys concatenate the fields above (e.g. `{appName}-{type}-{eventName}`).
 */
export const MAX_KEY_LENGTH = 512;

const applicationUsageReportSchema = schema.object({
  minutesOnScreen: schema.number(),
  numberOfClicks: schema.number(),
  appId: schema.boundedString({ maxLength: MAX_APP_NAME_LENGTH }),
  viewId: schema.boundedString({ maxLength: MAX_EVENT_NAME_LENGTH }),
});

export const reportSchema = schema.object({
  reportVersion: schema.maybe(schema.oneOf([schema.literal(3)])),
  userAgent: schema.maybe(
    schema.recordOf(
      // Client-supplied User-Agent record key; bounded generously to cover any real UA.
      schema.string({ maxLength: 2048 }),
      schema.object({
        key: schema.boundedString({ maxLength: MAX_KEY_LENGTH }),
        type: schema.boundedString({ maxLength: MAX_TYPE_LENGTH }),
        appName: schema.boundedString({ maxLength: MAX_APP_NAME_LENGTH }),
        // Client-supplied User-Agent header value; bounded generously to cover any real UA.
        userAgent: schema.string({ maxLength: 2048 }),
      }),
      { maxSize: MAX_USER_AGENT_ENTRIES }
    )
  ),
  uiCounter: schema.maybe(
    schema.recordOf(
      schema.boundedString({ maxLength: MAX_KEY_LENGTH }),
      schema.object({
        key: schema.boundedString({ maxLength: MAX_KEY_LENGTH }),
        type: schema.boundedString({ maxLength: MAX_TYPE_LENGTH }),
        appName: schema.boundedString({ maxLength: MAX_APP_NAME_LENGTH }),
        eventName: schema.boundedString({ maxLength: MAX_EVENT_NAME_LENGTH }),
        namespace: schema.maybe(schema.spaceId()),
        total: schema.number(),
      }),
      { maxSize: MAX_UI_COUNTER_ENTRIES }
    )
  ),
  application_usage: schema.maybe(
    schema.recordOf(
      schema.boundedString({ maxLength: MAX_KEY_LENGTH }),
      applicationUsageReportSchema,
      { maxSize: MAX_APPLICATION_USAGE_ENTRIES }
    )
  ),
});

export type ReportSchemaType = TypeOf<typeof reportSchema>;
export type ApplicationUsageReport = TypeOf<typeof applicationUsageReportSchema>;
