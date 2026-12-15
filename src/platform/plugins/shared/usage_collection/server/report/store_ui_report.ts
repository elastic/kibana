/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import moment from 'moment';
import type { ReportSchemaType } from './schema';
import type { IApplicationUsageBuffer } from './application_usage_buffer';
import { type UsageCountersServiceSetup } from '../usage_counters';

/**
 * The counter name becomes part of the usage counter's saved object ID, which Elasticsearch caps at 512 bytes.
 */
export const MAX_USER_AGENT_COUNTER_NAME_BYTES = 256;

/** Truncates the string to at most `maxBytes` UTF-8 bytes without splitting a character. */
export const truncateToUtf8Bytes = (value: string, maxBytes: number): string => {
  if (Buffer.byteLength(value) <= maxBytes) {
    return value;
  }
  let truncated = '';
  let bytes = 0;
  for (const character of value) {
    bytes += Buffer.byteLength(character);
    if (bytes > maxBytes) {
      break;
    }
    truncated += character;
  }
  return truncated;
};

export async function storeUiReport(
  internalRepository: ISavedObjectsRepository,
  usageCounters: UsageCountersServiceSetup,
  applicationUsage: IApplicationUsageBuffer,
  report: ReportSchemaType
) {
  const uiCounters = report.uiCounter ? Object.values(report.uiCounter) : [];
  const userAgents = report.userAgent ? Object.values(report.userAgent) : [];
  const appUsages = report.application_usage ? Object.values(report.application_usage) : [];

  const momentTimestamp = moment();
  const timestamp = momentTimestamp.toDate();

  applicationUsage.add(appUsages, timestamp);

  const getUsageCounter = (domainId: string) =>
    usageCounters.getUsageCounterByDomainId(domainId) ?? usageCounters.createUsageCounter(domainId);

  return Promise.allSettled([
    // User Agent
    ...userAgents.map(async ({ appName, type, userAgent }) => {
      getUsageCounter(appName).incrementCounter({
        counterName: truncateToUtf8Bytes(userAgent, MAX_USER_AGENT_COUNTER_NAME_BYTES),
        counterType: type,
        source: 'ui',
      });
    }),
    // UI Counters
    ...uiCounters.map(async ({ appName, eventName, total, type }) => {
      getUsageCounter(appName).incrementCounter({
        counterName: eventName,
        counterType: type,
        incrementBy: total,
        source: 'ui',
      });
    }),
  ]);
}
