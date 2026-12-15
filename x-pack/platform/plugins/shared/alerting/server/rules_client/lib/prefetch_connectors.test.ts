/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMockConnector } from '@kbn/actions-plugin/server/application/connector/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  getConnectorsForIds,
  prefetchConnectors,
  type ConnectorsById,
} from './prefetch_connectors';

describe('getConnectorsForIds', () => {
  const connectorA = createMockConnector({ id: 'a', actionTypeId: 'test', name: 'A' });
  const connectorB = createMockConnector({ id: 'b', actionTypeId: 'test', name: 'B' });

  it('returns connectors when every id is in the map', () => {
    const connectorsById: ConnectorsById = new Map([
      ['a', connectorA],
      ['b', connectorB],
    ]);
    expect(getConnectorsForIds(connectorsById, ['a', 'b'])).toEqual([connectorA, connectorB]);
  });

  it('returns undefined when the map is missing', () => {
    expect(getConnectorsForIds(undefined, ['a'])).toBeUndefined();
  });

  it('returns undefined when any requested id is missing from the map', () => {
    const connectorsById: ConnectorsById = new Map([['a', connectorA]]);
    expect(getConnectorsForIds(connectorsById, ['a', 'b'])).toBeUndefined();
  });

  it('returns an empty array when ids is empty and the map exists', () => {
    expect(getConnectorsForIds(new Map(), [])).toEqual([]);
  });
});

describe('prefetchConnectors', () => {
  const logger = loggingSystemMock.createLogger();
  const getBulk = jest.fn();

  beforeEach(() => {
    getBulk.mockReset();
    logger.debug.mockClear();
  });

  it('returns an empty map when no action ids are present', async () => {
    const result = await prefetchConnectors({ getBulk }, [{ actions: [] }], logger);
    expect(result).toEqual(new Map());
    expect(getBulk).not.toHaveBeenCalled();
  });

  it('unions action and system-action ids into one getBulk and builds ConnectorsById', async () => {
    const connectorA = createMockConnector({ id: 'a', actionTypeId: 'test', name: 'A' });
    const connectorB = createMockConnector({ id: 'b', actionTypeId: 'test', name: 'B' });
    getBulk.mockResolvedValue([connectorA, connectorB]);

    const result = await prefetchConnectors(
      { getBulk },
      [{ actions: [{ id: 'a' }], systemActions: [{ id: 'b' }] }, { actions: [{ id: 'a' }] }],
      logger
    );

    expect(getBulk).toHaveBeenCalledTimes(1);
    expect(getBulk).toHaveBeenCalledWith({
      ids: expect.arrayContaining(['a', 'b']),
      throwIfSystemAction: false,
    });
    expect(getBulk.mock.calls[0][0].ids).toHaveLength(2);
    expect(result).toEqual(
      new Map([
        ['a', connectorA],
        ['b', connectorB],
      ])
    );
  });

  it('soft-fails to undefined and logs when getBulk throws', async () => {
    getBulk.mockRejectedValue(new Error('es down'));

    const result = await prefetchConnectors({ getBulk }, [{ actions: [{ id: 'a' }] }], logger);

    expect(result).toBeUndefined();
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('batched connector prefetch failed')
    );
  });
});
