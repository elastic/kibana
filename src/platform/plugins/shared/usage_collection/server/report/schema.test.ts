/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MAX_APPLICATION_USAGE_ENTRIES,
  MAX_UI_COUNTER_ENTRIES,
  MAX_USER_AGENT_ENTRIES,
  reportSchema,
} from './schema';

const createEntries = <T>(size: number, createEntry: (index: number) => T): Record<string, T> =>
  Object.fromEntries(
    Array.from({ length: size }, (_, index) => [`key-${index}`, createEntry(index)])
  );

const createUiCounters = (size: number) =>
  createEntries(size, (index) => ({
    key: `key-${index}`,
    type: 'count',
    appName: 'myApp',
    eventName: `event-${index}`,
    total: 1,
  }));

const createApplicationUsage = (size: number) =>
  createEntries(size, (index) => ({
    appId: `app-${index}`,
    viewId: 'main',
    minutesOnScreen: 1,
    numberOfClicks: 1,
  }));

const createUserAgents = (size: number) =>
  createEntries(size, (index) => ({
    key: `key-${index}`,
    type: 'user_agent',
    appName: 'kibana',
    userAgent: 'Mozilla/5.0',
  }));

describe('reportSchema', () => {
  test('accepts reports with the maximum number of entries', () => {
    expect(() =>
      reportSchema.validate({
        reportVersion: 3,
        uiCounter: createUiCounters(MAX_UI_COUNTER_ENTRIES),
        application_usage: createApplicationUsage(MAX_APPLICATION_USAGE_ENTRIES),
        userAgent: createUserAgents(MAX_USER_AGENT_ENTRIES),
      })
    ).not.toThrow();
  });

  test('rejects too many uiCounter entries', () => {
    expect(() =>
      reportSchema.validate({ uiCounter: createUiCounters(MAX_UI_COUNTER_ENTRIES + 1) })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[uiCounter]: record size is [1001], but cannot be greater than [1000]"`
    );
  });

  test('rejects too many application_usage entries', () => {
    expect(() =>
      reportSchema.validate({
        application_usage: createApplicationUsage(MAX_APPLICATION_USAGE_ENTRIES + 1),
      })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[application_usage]: record size is [501], but cannot be greater than [500]"`
    );
  });

  test('rejects too many userAgent entries', () => {
    expect(() =>
      reportSchema.validate({ userAgent: createUserAgents(MAX_USER_AGENT_ENTRIES + 1) })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[userAgent]: record size is [11], but cannot be greater than [10]"`
    );
  });
});
