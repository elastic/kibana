/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMockConnector } from '@kbn/actions-plugin/server/application/connector/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { SavedObjectReference, SavedObjectsFindResult } from '@kbn/core/server';
import type { RawRule } from '../../types';
import {
  preconfiguredConnectorActionRefPrefix,
  systemConnectorActionRefPrefix,
} from '../common/constants';
import {
  getActionIds,
  getConnectorsForIds,
  prefetchConnectors,
  type ConnectorsById,
} from './prefetch_connectors';

describe('prefetchConnectors', () => {
  const logger = loggingSystemMock.createLogger();
  const getBulk = jest.fn();

  beforeEach(() => {
    getBulk.mockReset();
    logger.warn.mockClear();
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
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to prefetch 1 connectors for 1 rules in bulk rule operation. Error: es down'
    );
  });
});

describe('getActionIds', () => {
  const rule = (actionRefs: string[] | undefined, references: SavedObjectReference[] | undefined) =>
    ({
      id: 'rule-1',
      attributes: { actions: actionRefs?.map((actionRef) => ({ actionRef })) },
      references,
    }) as unknown as SavedObjectsFindResult<RawRule>;

  it('resolves action refs to connector ids through the references', () => {
    const actions = getActionIds(
      rule(
        ['action_0', 'action_1'],
        [
          { name: 'action_0', type: 'action', id: 'connector-a' },
          { name: 'action_1', type: 'action', id: 'connector-b' },
        ]
      )
    );

    expect(actions.map(({ id }) => id)).toEqual(['connector-a', 'connector-b']);
  });

  it('reads preconfigured and system connector ids from the actionRef itself', () => {
    const actions = getActionIds(
      rule(
        [
          `${preconfiguredConnectorActionRefPrefix}my-preconfigured`,
          `${systemConnectorActionRefPrefix}my-system`,
        ],
        []
      )
    );

    expect(actions.map(({ id }) => id)).toEqual(['my-preconfigured', 'my-system']);
  });

  it('returns no actions when the rule has none or no references', () => {
    expect(getActionIds(rule(undefined, undefined))).toEqual([]);
    expect(getActionIds(rule([], undefined))).toEqual([]);
  });

  it('returns no actions instead of throwing on a dangling reference', () => {
    expect(getActionIds(rule(['action_0'], []))).toEqual([]);
  });
});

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
