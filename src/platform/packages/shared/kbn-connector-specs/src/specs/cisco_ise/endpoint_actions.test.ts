/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FILTER_OPERATORS } from './types';
import {
  ERS,
  expectInputs,
  httpError,
  jsonResponse,
  mockCtx,
  runAction,
  searchResult,
  sentRequests,
} from './test_helpers';

const MAC = '00:00:5E:00:53:11';
const ID = '123e4567-e89b-42d3-a456-426614174000';
const GROUP_ID = 'aa0e8b20-8bff-11e6-996c-525400b48521';

describe('Cisco ISE endpoint actions', () => {
  describe('getEndpoint', () => {
    it('reads by identifier on the id route', async () => {
      const record = { ERSEndPoint: { id: ID, mac: MAC } };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse(record)) });

      expect(await runAction('getEndpoint', ctx, { id: ID })).toEqual(record);
      expect(sentRequests(ctx)).toEqual([
        { method: 'GET', url: `${ERS}/endpoint/${ID}`, headers: { Accept: 'application/json' } },
      ]);
    });

    it('reads by MAC address on the by-name route', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse({})) });
      await runAction('getEndpoint', ctx, { macAddress: MAC });
      expect(sentRequests(ctx)[0].url).toBe(`${ERS}/endpoint/name/${MAC}`);
    });

    it('gives the status alone for the empty 404 of an unknown identifier', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(httpError(404, '')) });
      await expect(runAction('getEndpoint', ctx, { id: ID })).rejects.toThrow(
        'Cisco ISE getEndpoint failed with status code 404.'
      );
    });

    it('needs exactly one of id and macAddress', () => {
      expectInputs('getEndpoint', [
        [{ id: ID }, true],
        [{ macAddress: MAC }, true],
        [{ id: ID, macAddress: MAC }, false],
        [{}, false],
        [{ id: 'not-a-uuid' }, false],
        [{ macAddress: 'AA:BB:CC:DD:EE' }, false],
      ]);
    });
  });

  describe('listEndpoints', () => {
    it('sends the three filter inputs as one field.OPERATOR.value filter', async () => {
      const resource = { id: ID, name: MAC };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([resource])) });
      const result = await runAction('listEndpoints', ctx, {
        size: 5,
        filterField: 'mac',
        filterOperator: 'STARTSW',
        filterValue: 'AA:BB',
      });

      expect(sentRequests(ctx)).toEqual([
        {
          method: 'GET',
          url: `${ERS}/endpoint`,
          headers: { Accept: 'application/json' },
          params: { size: 5, page: 1, filter: 'mac.STARTSW.AA:BB' },
        },
      ]);
      expect(result).toEqual({ SearchResult: { total: 1, resources: [resource] } });
    });

    it('offers only the filter operators ISE accepts', () => {
      expect(FILTER_OPERATORS.join(' ')).toBe(
        'EQ NEQ CONTAINS STARTSW ENDSW NSTARTSW NENDSW NCONTAINS GT LT'
      );
      const filter = { filterField: 'name', filterValue: 'a' };
      expectInputs('listEndpoints', [
        ...FILTER_OPERATORS.map((op): [Record<string, unknown>, boolean] => [
          { ...filter, filterOperator: op },
          true,
        ]),
        [{ ...filter, filterOperator: 'STARTW' }, false],
        [{ ...filter, filterOperator: 'IN' }, false],
        [{ ...filter, filterOperator: 'eq' }, false],
      ]);
    });

    it('takes the filter inputs together or not at all, and none of them blank', () => {
      expectInputs('listEndpoints', [
        [{ filterField: 'name', filterOperator: 'EQ', filterValue: 'a' }, true],
        [{ filterField: 'name', filterOperator: 'EQ' }, false],
        [{ filterValue: 'a' }, false],
        [{ filterField: '   ', filterOperator: 'EQ', filterValue: 'a' }, false],
        [{ filterField: 'name', filterOperator: 'EQ', filterValue: '' }, false],
        [{ filterField: 'f'.repeat(65), filterOperator: 'EQ', filterValue: 'a' }, false],
        [{ filterField: 'name', filterOperator: 'EQ', filterValue: 'v'.repeat(256) }, false],
        [{ size: 100, page: 10000 }, true],
        [{ page: 10001 }, false],
      ]);
    });
  });

  describe('listEndpointGroups, listNetworkDevices and listIseNodes', () => {
    it.each([
      ['listEndpointGroups', '/endpointgroup'],
      ['listNetworkDevices', '/networkdevice'],
    ])('%s reads one page from %s', async (action, path) => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([{ id: ID }])) });
      const result = await runAction(action, ctx, { size: 10, page: 3 });

      expect(sentRequests(ctx)[0]).toEqual({
        method: 'GET',
        url: `${ERS}${path}`,
        headers: { Accept: 'application/json' },
        params: { size: 10, page: 3 },
      });
      expect(result).toEqual({ SearchResult: { total: 1, resources: [{ id: ID }] } });
    });

    it('listIseNodes reads every node with no page or filter', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([{ id: ID }])) });
      const result = await runAction('listIseNodes', ctx, {});

      expect(sentRequests(ctx)[0]).toEqual({
        method: 'GET',
        url: `${ERS}/node`,
        headers: { Accept: 'application/json' },
      });
      expect(result).toEqual({ SearchResult: { total: 1, resources: [{ id: ID }] } });
    });

    it('listIseNodes takes no inputs', () => {
      expectInputs('listIseNodes', [
        [{}, true],
        [{ size: 1 }, false],
        [{ filterField: 'name', filterOperator: 'EQ', filterValue: 'ise-psn-1' }, false],
      ]);
    });
  });

  describe('updateEndpoint', () => {
    it('patches only the fields given and reports what ISE changed', async () => {
      const answer = { UpdatedFieldsList: { updatedField: [{ field: 'description' }] } };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse(answer)) });
      const result = await runAction('updateEndpoint', ctx, {
        id: ID,
        description: 'contained by case 1234',
      });

      expect(sentRequests(ctx)).toEqual([
        {
          method: 'PATCH',
          url: `${ERS}/endpoint/${ID}`,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          data: { ERSEndPoint: { description: 'contained by case 1234' } },
        },
      ]);
      expect(result).toEqual({ updated: true, id: ID, ...answer });
    });

    it('nests custom attributes the way ISE stores them', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse('')) });
      const result = await runAction('updateEndpoint', ctx, {
        id: ID,
        customAttributes: { caseId: '1234' },
      });

      expect(sentRequests(ctx)[0].data).toEqual({
        ERSEndPoint: { customAttributes: { customAttributes: { caseId: '1234' } } },
      });
      expect(result).toEqual({ updated: true, id: ID });
    });

    it('sends the same patch again on a repeat call and reports the same result', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse({})) });
      const input = { id: ID, description: 'same' };
      const first = await runAction('updateEndpoint', ctx, input);
      const second = await runAction('updateEndpoint', ctx, input);

      const [one, two] = sentRequests(ctx);
      expect(two).toEqual(one);
      expect(second).toEqual(first);
    });

    it('needs at least one field to change and keeps every value bounded', () => {
      const fifty = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`a${i}`, 'v']));
      expectInputs('updateEndpoint', [
        [{ id: ID }, false],
        [{ id: ID, description: 'd'.repeat(256) }, true],
        [{ id: ID, description: 'd'.repeat(257) }, false],
        [{ id: ID, customAttributes: fifty }, true],
        [{ id: ID, customAttributes: { ...fifty, extra: 'v' } }, false],
        [{ id: ID, customAttributes: { a: 'v'.repeat(1025) } }, false],
        [{ id: '', description: 'x' }, false],
        [{ id: ID, description: 'x', groupId: GROUP_ID }, false],
      ]);
    });
  });

  describe('updateEndpointGroup', () => {
    it('patches the group alone when staticGroupAssignment is left out', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse({})) });
      const result = await runAction('updateEndpointGroup', ctx, { id: ID, groupId: GROUP_ID });

      expect(sentRequests(ctx)[0]).toMatchObject({
        method: 'PATCH',
        url: `${ERS}/endpoint/${ID}`,
        data: { ERSEndPoint: { groupId: GROUP_ID } },
      });
      expect(result).toEqual({ updated: true, id: ID, groupId: GROUP_ID });
    });

    it.each([true, false])('sends staticGroupAssignment %s when it is given', async (value) => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse({})) });
      await runAction('updateEndpointGroup', ctx, {
        id: ID,
        groupId: GROUP_ID,
        staticGroupAssignment: value,
      });
      expect(sentRequests(ctx)[0].data).toEqual({
        ERSEndPoint: { groupId: GROUP_ID, staticGroupAssignment: value },
      });
    });

    it('sends the same move again on a repeat call and reports the same result', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse({})) });
      const input = { id: ID, groupId: GROUP_ID, staticGroupAssignment: true };
      const first = await runAction('updateEndpointGroup', ctx, input);
      const second = await runAction('updateEndpointGroup', ctx, input);

      const [one, two] = sentRequests(ctx);
      expect(two).toEqual(one);
      expect(second).toEqual(first);
    });

    it('needs both identifiers as UUIDs', () => {
      expectInputs('updateEndpointGroup', [
        [{ id: ID, groupId: GROUP_ID }, true],
        [{ id: ID }, false],
        [{ id: ID, groupId: '   ' }, false],
        [{ id: ID, groupId: GROUP_ID, staticGroupAssignment: 'yes' }, false],
      ]);
    });
  });
});
