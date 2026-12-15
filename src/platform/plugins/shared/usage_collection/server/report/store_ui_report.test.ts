/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { storeApplicationUsageMock } from './store_ui_report.test.mocks';

import { savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { METRIC_TYPE } from '@kbn/analytics';
import type { ReportSchemaType } from './schema';
import {
  MAX_USER_AGENT_COUNTER_NAME_BYTES,
  storeUiReport,
  truncateToUtf8Bytes,
} from './store_ui_report';
import { usageCountersServiceMock } from '../usage_counters/usage_counters_service.mock';

describe('store_ui_report', () => {
  let repository: ReturnType<typeof savedObjectsRepositoryMock.create>;
  let usageCountersServiceSetup: ReturnType<typeof usageCountersServiceMock.createSetupContract>;
  let usageCounterMock: ReturnType<
    typeof usageCountersServiceSetup.getOrCreateEphemeralUsageCounter
  >;

  beforeEach(() => {
    usageCountersServiceSetup = usageCountersServiceMock.createSetupContract();
    repository = savedObjectsRepositoryMock.create();
    usageCounterMock = usageCountersServiceSetup.getOrCreateEphemeralUsageCounter('test-app-name');
    usageCountersServiceSetup.getOrCreateEphemeralUsageCounter.mockClear();
    usageCountersServiceSetup.getOrCreateEphemeralUsageCounter.mockReturnValue(usageCounterMock);
  });

  afterEach(() => {
    storeApplicationUsageMock.mockReset();
  });

  test('stores report for all types of data', async () => {
    const report: ReportSchemaType = {
      reportVersion: 3,
      userAgent: {
        'key-user-agent': {
          key: 'test-key',
          type: METRIC_TYPE.USER_AGENT,
          appName: 'test-app-name',
          userAgent: 'test-user-agent',
        },
      },
      uiCounter: {
        eventOneId: {
          key: 'test-key',
          type: METRIC_TYPE.LOADED,
          appName: 'test-app-name',
          eventName: 'test-event-name',
          total: 1,
        },
        eventTwoId: {
          key: 'test-key',
          type: METRIC_TYPE.CLICK,
          appName: 'test-app-name',
          eventName: 'test-event-name',
          total: 2,
        },
      },
      application_usage: {
        appId: {
          appId: 'appId',
          viewId: 'appId_view',
          numberOfClicks: 3,
          minutesOnScreen: 10,
        },
      },
    };
    await storeUiReport(repository, usageCountersServiceSetup, report);
    await new Promise((resolve) => setTimeout(resolve, 4000));

    expect(usageCountersServiceSetup.createUsageCounter).not.toHaveBeenCalled();
    expect(usageCountersServiceSetup.getOrCreateEphemeralUsageCounter.mock.calls)
      .toMatchInlineSnapshot(`
      Array [
        Array [
          "test-app-name",
        ],
        Array [
          "test-app-name",
        ],
        Array [
          "test-app-name",
        ],
      ]
    `);
    // The deprecated `ui-metric` saved objects are no longer written
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.incrementCounter).not.toHaveBeenCalled();

    expect((usageCounterMock.incrementCounter as jest.Mock).mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          Object {
            "counterName": "test-user-agent",
            "counterType": "user_agent",
            "source": "ui",
          },
        ],
        Array [
          Object {
            "counterName": "test-event-name",
            "counterType": "loaded",
            "incrementBy": 1,
            "source": "ui",
          },
        ],
        Array [
          Object {
            "counterName": "test-event-name",
            "counterType": "click",
            "incrementBy": 2,
            "source": "ui",
          },
        ],
      ]
    `);

    expect(storeApplicationUsageMock).toHaveBeenCalledTimes(1);
    expect(storeApplicationUsageMock).toHaveBeenCalledWith(
      repository,
      Object.values(report.application_usage!),
      expect.any(Date)
    );
  });

  test('truncates long User-Agent values to a UTF-8 byte budget so they fit in the usage counter ID', async () => {
    // 235 characters, but 470 bytes
    const userAgent = 'é'.repeat(235);
    await storeUiReport(repository, usageCountersServiceSetup, {
      reportVersion: 3,
      userAgent: {
        'kibana-user_agent': {
          key: 'kibana-user_agent',
          type: METRIC_TYPE.USER_AGENT,
          appName: 'kibana',
          userAgent,
        },
      },
    });

    expect(usageCounterMock.incrementCounter).toHaveBeenCalledWith({
      counterName: 'é'.repeat(MAX_USER_AGENT_COUNTER_NAME_BYTES / 2),
      counterType: METRIC_TYPE.USER_AGENT,
      source: 'ui',
    });
  });

  describe('truncateToUtf8Bytes', () => {
    test('returns values within the budget unchanged', () => {
      expect(truncateToUtf8Bytes('Mozilla/5.0 é', 14)).toBe('Mozilla/5.0 é');
    });

    test('truncates ASCII values to the budget', () => {
      expect(truncateToUtf8Bytes('a'.repeat(300), 256)).toBe('a'.repeat(256));
    });

    test('does not split multi-byte characters', () => {
      // '😀' is 4 bytes (2 UTF-16 code units)
      const truncated = truncateToUtf8Bytes(`${'a'.repeat(254)}😀`, 256);
      expect(truncated).toBe('a'.repeat(254));
      expect(Buffer.byteLength(truncated)).toBeLessThanOrEqual(256);
    });
  });

  test('it should not fail if nothing to store', async () => {
    const report: ReportSchemaType = {
      reportVersion: 3,
      userAgent: void 0,
      uiCounter: void 0,
      application_usage: void 0,
    };
    await storeUiReport(repository, usageCountersServiceSetup, report);

    expect(repository.bulkCreate).not.toHaveBeenCalled();
    expect(repository.incrementCounter).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });
});
