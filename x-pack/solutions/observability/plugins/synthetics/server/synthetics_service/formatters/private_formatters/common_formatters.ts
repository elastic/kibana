/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CommonFields } from '../../../../common/runtime_types';
import { ConfigKey, SourceType } from '../../../../common/runtime_types';
import { DEFAULT_CRON_TIMEZONE, tryCronToUtcCron } from '../../../../common/lib/cron_schedule';
import type { FormatterFn } from './formatting_utils';
import {
  arrayToJsonFormatter,
  stringToJsonFormatter,
  privateTimeoutFormatter,
} from './formatting_utils';

export type Formatter = null | FormatterFn;

export type CommonFormatMap = Record<keyof CommonFields | ConfigKey.NAME, Formatter>;

export const commonFormatters: CommonFormatMap = {
  [ConfigKey.APM_SERVICE_NAME]: stringToJsonFormatter,
  [ConfigKey.NAME]: stringToJsonFormatter,
  [ConfigKey.LOCATIONS]: null,
  [ConfigKey.MONITOR_TYPE]: null,
  [ConfigKey.ENABLED]: null,
  [ConfigKey.ALERT_CONFIG]: null,
  [ConfigKey.CONFIG_ID]: null,
  [ConfigKey.NAMESPACE]: null,
  [ConfigKey.REVISION]: null,
  [ConfigKey.MONITOR_SOURCE_TYPE]: null,
  [ConfigKey.FORM_MONITOR_TYPE]: null,
  [ConfigKey.LABELS]: null,
  [ConfigKey.JOURNEY_ID]: stringToJsonFormatter,
  [ConfigKey.PROJECT_ID]: stringToJsonFormatter,
  [ConfigKey.CUSTOM_HEARTBEAT_ID]: stringToJsonFormatter,
  [ConfigKey.ORIGINAL_SPACE]: stringToJsonFormatter,
  [ConfigKey.CONFIG_HASH]: null,
  [ConfigKey.MONITOR_QUERY_ID]: stringToJsonFormatter,
  [ConfigKey.PARAMS]: null,
  [ConfigKey.PROCESSORS]: null,
  [ConfigKey.MAX_ATTEMPTS]: null,
  [ConfigKey.MAINTENANCE_WINDOWS]: null,
  [ConfigKey.KIBANA_SPACES]: null,
  retest_on_failure: null,
  [ConfigKey.SCHEDULE]: (fields) => {
    const { cron, timezone } = fields[ConfigKey.SCHEDULE] ?? {};
    // A UTC cron expression: Heartbeat runs it on the clock, not relative to when it started.
    // One that no longer converts, after a tzdata change for example, runs at its derived
    // interval instead, so it does not fail the policies of every other monitor in the batch.
    const utcCron = cron
      ? tryCronToUtcCron({ cron, timezone: timezone ?? DEFAULT_CRON_TIMEZONE })
      : undefined;
    if (utcCron) {
      return JSON.stringify(utcCron);
    }
    return JSON.stringify(
      `@every ${fields[ConfigKey.SCHEDULE]?.number}${fields[ConfigKey.SCHEDULE]?.unit}`
    );
  },
  [ConfigKey.TAGS]: arrayToJsonFormatter,
  [ConfigKey.TIMEOUT]: privateTimeoutFormatter,
  // @ts-expect-error upgrade typescript v5.1.6
  [ConfigKey.MONITOR_SOURCE_TYPE]: (fields) =>
    fields[ConfigKey.MONITOR_SOURCE_TYPE] || SourceType.UI,
};
