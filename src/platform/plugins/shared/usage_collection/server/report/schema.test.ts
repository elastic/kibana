/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MAX_APP_NAME_LENGTH,
  MAX_APPLICATION_USAGE_ENTRIES,
  MAX_EVENT_NAME_LENGTH,
  MAX_KEY_LENGTH,
  MAX_TYPE_LENGTH,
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

  test('accepts strings with the maximum length', () => {
    const appName = 'a'.repeat(MAX_APP_NAME_LENGTH);
    const eventName = 'e'.repeat(MAX_EVENT_NAME_LENGTH);
    const type = 't'.repeat(MAX_TYPE_LENGTH);
    const key = 'k'.repeat(MAX_KEY_LENGTH);
    expect(() =>
      reportSchema.validate({
        uiCounter: { [key]: { key, type, appName, eventName, total: 1 } },
        application_usage: {
          [key]: { appId: appName, viewId: eventName, minutesOnScreen: 1, numberOfClicks: 1 },
        },
        userAgent: { [key]: { key, type, appName, userAgent: 'Mozilla/5.0' } },
      })
    ).not.toThrow();
  });

  test.each([
    ['appName', MAX_APP_NAME_LENGTH],
    ['eventName', MAX_EVENT_NAME_LENGTH],
    ['type', MAX_TYPE_LENGTH],
    ['key', MAX_KEY_LENGTH],
  ])('rejects a uiCounter %s that is too long', (field, maxLength) => {
    const [entry] = Object.values(createUiCounters(1));
    expect(() =>
      reportSchema.validate({
        uiCounter: { key: { ...entry, [field]: 'x'.repeat(maxLength + 1) } },
      })
    ).toThrow(
      `[uiCounter.key.${field}]: value has length [${maxLength + 1}] but it must have a maximum length of [${maxLength}].`
    );
  });

  test('rejects a uiCounter record key that is too long', () => {
    const [entry] = Object.values(createUiCounters(1));
    expect(() =>
      reportSchema.validate({ uiCounter: { ['x'.repeat(MAX_KEY_LENGTH + 1)]: entry } })
    ).toThrow(
      `value has length [${MAX_KEY_LENGTH + 1}] but it must have a maximum length of [${MAX_KEY_LENGTH}].`
    );
  });

  test.each([
    ['appId', MAX_APP_NAME_LENGTH],
    ['viewId', MAX_EVENT_NAME_LENGTH],
  ])('rejects an application_usage %s that is too long', (field, maxLength) => {
    const [entry] = Object.values(createApplicationUsage(1));
    expect(() =>
      reportSchema.validate({
        application_usage: { key: { ...entry, [field]: 'x'.repeat(maxLength + 1) } },
      })
    ).toThrow(
      `[application_usage.key.${field}]: value has length [${maxLength + 1}] but it must have a maximum length of [${maxLength}].`
    );
  });
});
