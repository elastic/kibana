/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { getExecutionFailuresPerDay } from './execution_failures_telemetry';

describe('getExecutionFailuresPerDay', () => {
  let logger: MockedLogger;
  const mockEsClient = elasticsearchClientMock.createClusterClient().asScoped().asInternalUser;

  beforeEach(() => {
    jest.resetAllMocks();
    logger = loggerMock.create();
  });

  it('reports executions per sub-action and failures per reason, busiest first', async () => {
    mockEsClient.search.mockResponse({
      aggregations: {
        byConnector: {
          actionSavedObjects: {
            byTypeId: {
              buckets: [
                {
                  key: '.pagerduty',
                  events: {
                    bySubAction: {
                      buckets: [
                        { key: 'default', doc_count: 10, failed: { doc_count: 4 } },
                        { key: 'manageIncidents', doc_count: 30, failed: { doc_count: 0 } },
                      ],
                    },
                    failures: {
                      byReason: {
                        buckets: [
                          {
                            key: ['default', 'vendor_4xx', '404', 'none', 'framework'],
                            doc_count: 3,
                          },
                          {
                            key: ['default', 'handler', 'none', 'TypeError', 'framework'],
                            doc_count: 1,
                          },
                        ],
                      },
                    },
                  },
                },
                {
                  key: '.slack',
                  events: {
                    bySubAction: {
                      buckets: [{ key: 'default', doc_count: 20, failed: { doc_count: 6 } }],
                    },
                    failures: {
                      byReason: {
                        buckets: [
                          { key: ['default', 'network', 'none', 'none', 'user'], doc_count: 6 },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    } as never);

    const result = await getExecutionFailuresPerDay(mockEsClient, 'event-log-index', logger);

    expect(result).toStrictEqual({
      hasErrors: false,
      bySubAction: [
        { connector_type: '.pagerduty', sub_action: 'manageIncidents', total: 30, failed: 0 },
        { connector_type: '.slack', sub_action: 'default', total: 20, failed: 6 },
        { connector_type: '.pagerduty', sub_action: 'default', total: 10, failed: 4 },
      ],
      failures: [
        {
          connector_type: '.slack',
          sub_action: 'default',
          failure_class: 'network',
          status_code: 'none',
          error_name: 'none',
          error_source: 'user',
          count: 6,
        },
        {
          connector_type: '.pagerduty',
          sub_action: 'default',
          failure_class: 'vendor_4xx',
          status_code: '404',
          error_name: 'none',
          error_source: 'framework',
          count: 3,
        },
        {
          connector_type: '.pagerduty',
          sub_action: 'default',
          failure_class: 'handler',
          status_code: 'none',
          error_name: 'TypeError',
          error_source: 'framework',
          count: 1,
        },
      ],
    });
  });

  it('queries the last day of connector executions in the given index', async () => {
    mockEsClient.search.mockResponse({} as never);

    await getExecutionFailuresPerDay(mockEsClient, 'event-log-index', logger);

    expect(mockEsClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'event-log-index',
        size: 0,
        query: {
          bool: {
            filter: [
              { term: { 'event.action': 'execute' } },
              { term: { 'event.provider': 'actions' } },
              { range: { '@timestamp': { gte: 'now-1d' } } },
            ],
          },
        },
      })
    );
  });

  it('reports no rows when there were no executions', async () => {
    mockEsClient.search.mockResponse({} as never);

    expect(await getExecutionFailuresPerDay(mockEsClient, 'event-log-index', logger)).toStrictEqual(
      {
        hasErrors: false,
        bySubAction: [],
        failures: [],
      }
    );
  });

  it('reports the error and no rows when the search fails', async () => {
    mockEsClient.search.mockRejectedValue(new Error('boom'));

    expect(await getExecutionFailuresPerDay(mockEsClient, 'event-log-index', logger)).toStrictEqual(
      {
        hasErrors: true,
        errorMessage: 'boom',
        bySubAction: [],
        failures: [],
      }
    );
    expect(logger.warn).toHaveBeenCalled();
  });
});
