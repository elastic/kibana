/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import { type KueryNode, toKqlExpression } from '@kbn/es-query';
import { savedObjectsRepositoryMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { SavedObjectsFindOptions, SavedObjectsFindResult } from '@kbn/core/server';
import { rollUsageCountersIndices } from './rollups';
import { USAGE_COUNTERS_SAVED_OBJECT_TYPE, type UsageCountersSavedObjectAttributes } from '..';
import { createMockSavedObjectDoc } from '../saved_objects.test';
import type { IUsageCounter } from '../usage_counter';

const now = moment('2026-12-14T12:00:00.000Z');

const findResponse = (
  savedObjects: Array<ReturnType<typeof createMockSavedObjectDoc>>,
  { page = 1, perPage = 10 }: SavedObjectsFindOptions
) => ({
  saved_objects: savedObjects as Array<SavedObjectsFindResult<UsageCountersSavedObjectAttributes>>,
  total: savedObjects.length,
  page,
  per_page: perPage,
});

const createMockUiCounterDoc = (
  ...args: Parameters<typeof createMockSavedObjectDoc>
): ReturnType<typeof createMockSavedObjectDoc> => {
  const doc = createMockSavedObjectDoc(...args);
  return { ...doc, attributes: { ...doc.attributes, source: 'ui' } };
};

describe('rollUsageCountersIndices', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let internalRepository: ReturnType<typeof savedObjectsRepositoryMock.create>;
  let getRegisteredUsageCounters: () => IUsageCounter[];

  const findFilters = () =>
    internalRepository.find.mock.calls.map(([{ filter }]) => toKqlExpression(filter as KueryNode));

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    internalRepository = savedObjectsRepositoryMock.create();
    internalRepository.find.mockImplementation(async (options) => findResponse([], options));
    internalRepository.bulkDelete.mockImplementation(async (objects) => ({
      statuses: objects.map(({ id, type }) => ({ id, type, success: true })),
    }));
    getRegisteredUsageCounters = () => [
      { domainId: 'testDomain', incrementCounter: jest.fn() },
      { domainId: 'retention_3', retentionPeriodDays: 3, incrementCounter: jest.fn() },
    ];
  });

  it('returns undefined if no savedObjectsClient initialised yet', async () => {
    await expect(
      rollUsageCountersIndices({
        logger,
        getRegisteredUsageCounters,
        internalRepository: undefined,
        now,
      })
    ).resolves.toBe(undefined);
    expect(logger.warn).toHaveBeenCalledTimes(0);
  });

  it('runs a single sweep for the default retention plus one query per domain with a custom retention', async () => {
    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(0);
    expect(internalRepository.find).toHaveBeenCalledTimes(2);
    expect(findFilters()).toMatchInlineSnapshot(`
      Array [
        "((usage-counter.updated_at <= 2026-12-08T12\\\\:00\\\\:00.000Z) AND ((usage-counter.attributes.source: ui) OR usage-counter.attributes.domainId: testDomain) AND NOT (usage-counter.attributes.domainId: retention_3))",
        "(usage-counter.attributes.domainId: retention_3 AND usage-counter.updated_at <= 2026-12-10T12\\\\:00\\\\:00.000Z)",
      ]
    `);
    expect(internalRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({ type: USAGE_COUNTERS_SAVED_OBJECT_TYPE, namespaces: ['*'] })
    );
    expect(internalRepository.bulkDelete).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(0);
    expect(logger.debug).toHaveBeenCalledTimes(0);
  });

  it('runs a single query for all the registered domains without a custom retention', async () => {
    getRegisteredUsageCounters = () =>
      Array.from({ length: 1000 }, (_, index) => ({
        domainId: `domain-${index}`,
        incrementCounter: jest.fn(),
      }));
    await rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now });
    expect(internalRepository.find).toHaveBeenCalledTimes(1);
    const [filter] = findFilters();
    expect(filter).toContain('usage-counter.attributes.domainId: domain-0 ');
    expect(filter).toContain('usage-counter.attributes.domainId: domain-999)');
  });

  it('only sweeps UI counters and registered domains, so unregistered server-side domains keep their data', async () => {
    getRegisteredUsageCounters = () => [];
    await rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now });
    expect(findFilters()).toMatchInlineSnapshot(`
      Array [
        "((usage-counter.updated_at <= 2026-12-08T12\\\\:00\\\\:00.000Z) AND ((usage-counter.attributes.source: ui)))",
      ]
    `);
  });

  it('deletes the documents matched by each query, grouped by namespace', async () => {
    const mockSavedObjects = [
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), 'doc-id-1', 'testDomain'),
      createMockUiCounterDoc(moment(now).subtract(9, 'days'), 'doc-id-2', 'unregistered'),
      createMockSavedObjectDoc(
        moment(now).subtract(6, 'days'),
        'doc-id-3',
        'testDomain',
        'secondary'
      ),
      createMockSavedObjectDoc(moment(now).subtract(4, 'days'), 'doc-id-4', 'retention_3'),
    ];

    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(mockSavedObjects.slice(0, 3), options)
    );
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse([mockSavedObjects[3]], options)
    );

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(4);
    expect(internalRepository.find).toHaveBeenCalledTimes(2);
    expect(internalRepository.bulkDelete.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          Array [
            Object {
              "id": "doc-id-1",
              "type": "usage-counter",
            },
            Object {
              "id": "doc-id-2",
              "type": "usage-counter",
            },
          ],
          Object {
            "namespace": "default",
          },
        ],
        Array [
          Array [
            Object {
              "id": "doc-id-3",
              "type": "usage-counter",
            },
          ],
          Object {
            "namespace": "secondary",
          },
        ],
        Array [
          Array [
            Object {
              "id": "doc-id-4",
              "type": "usage-counter",
            },
          ],
          Object {
            "namespace": "default",
          },
        ],
      ]
    `);
    expect(logger.warn).toHaveBeenCalledTimes(0);
  });

  it('keeps paginating while full batches are found, up to a maximum per run', async () => {
    getRegisteredUsageCounters = () => [];
    const fullBatch = Array.from({ length: 1000 }, (_, index) =>
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), `doc-id-${index}`, 'testDomain')
    );
    internalRepository.find.mockImplementation(async (options) => findResponse(fullBatch, options));

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(100 * 1000);
    expect(internalRepository.find).toHaveBeenCalledTimes(100);
  });

  it('stops paginating when a batch is not full', async () => {
    getRegisteredUsageCounters = () => [];
    const fullBatch = Array.from({ length: 1000 }, (_, index) =>
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), `doc-id-${index}`, 'testDomain')
    );
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(fullBatch, options)
    );
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(fullBatch.slice(0, 10), options)
    );

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(1010);
    expect(internalRepository.find).toHaveBeenCalledTimes(2);
  });

  it('only counts the successful deletions', async () => {
    getRegisteredUsageCounters = () => [];
    const mockSavedObjects = [
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), 'doc-id-1', 'testDomain'),
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), 'doc-id-2', 'testDomain'),
    ];
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(mockSavedObjects, options)
    );
    internalRepository.bulkDelete.mockImplementationOnce(async ([first, second]) => ({
      statuses: [
        { id: first.id, type: first.type, success: true },
        {
          id: second.id,
          type: second.type,
          success: false,
          error: { error: 'Conflict', message: 'Conflict', statusCode: 409 },
        },
      ],
    }));

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(1);
  });

  it('keeps paginating when another node already deleted the documents, without counting them', async () => {
    getRegisteredUsageCounters = () => [];
    const fullBatch = Array.from({ length: 1000 }, (_, index) =>
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), `doc-id-${index}`, 'testDomain')
    );
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(fullBatch, options)
    );
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(fullBatch.slice(0, 10), options)
    );
    internalRepository.bulkDelete.mockImplementationOnce(async (objects) => ({
      statuses: objects.map(({ id, type }) => ({
        id,
        type,
        success: false,
        error: { error: 'Not Found', message: 'Not Found', statusCode: 404 },
      })),
    }));

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(10);
    expect(internalRepository.find).toHaveBeenCalledTimes(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('stops paginating when a full batch makes no progress', async () => {
    getRegisteredUsageCounters = () => [];
    const fullBatch = Array.from({ length: 1000 }, (_, index) =>
      createMockSavedObjectDoc(moment(now).subtract(9, 'days'), `doc-id-${index}`, 'testDomain')
    );
    internalRepository.find.mockImplementation(async (options) => findResponse(fullBatch, options));
    internalRepository.bulkDelete.mockImplementation(async (objects) => ({
      statuses: objects.map(({ id, type }) => ({
        id,
        type,
        success: false,
        error: { error: 'Conflict', message: 'Conflict', statusCode: 409 },
      })),
    }));

    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(0);
    expect(internalRepository.find).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      '[Rollups] Failed to delete any of the 1000 old Usage Counters saved objects (default retention)'
    );
  });

  it(`logs warnings on savedObject.find failure`, async () => {
    internalRepository.find.mockImplementation(async () => {
      throw new Error(`Expected error!`);
    });
    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(0);
    // we abort the operation if a find fails
    expect(internalRepository.find).toHaveBeenCalledTimes(1);
    expect(internalRepository.bulkDelete).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it(`logs warnings on savedObject.bulkDelete failure`, async () => {
    const mockSavedObjects = [
      createMockSavedObjectDoc(moment(now).subtract(7, 'days'), 'doc-id-6', 'testDomain'),
    ];
    internalRepository.find.mockImplementationOnce(async (options) =>
      findResponse(mockSavedObjects, options)
    );
    internalRepository.bulkDelete.mockImplementationOnce(async () => {
      throw new Error(`Expected error!`);
    });
    await expect(
      rollUsageCountersIndices({ logger, getRegisteredUsageCounters, internalRepository, now })
    ).resolves.toEqual(0);
    expect(internalRepository.find).toHaveBeenCalledTimes(1);
    expect(internalRepository.bulkDelete).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
