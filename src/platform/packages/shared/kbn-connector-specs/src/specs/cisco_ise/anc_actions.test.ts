/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CiscoIse } from './cisco_ise';
import {
  ERS,
  ersError,
  expectInputs,
  httpError,
  jsonResponse,
  mockCtx,
  noContent,
  runAction,
  searchResult,
  sentRequests,
} from './test_helpers';

const MAC = '00:00:5E:00:53:11';
const UUID = '123e4567-e89b-42d3-a456-426614174000';
const ancBody = (name: string, value: string) => ({
  OperationAdditionalData: {
    additionalData: [
      { name, value },
      { name: 'policyName', value: 'Quarantine' },
    ],
  },
});

describe('Cisco ISE ANC actions', () => {
  describe('applyAncPolicy', () => {
    it('sends the OperationAdditionalData body for a MAC address and succeeds on an empty 204', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const result = await runAction('applyAncPolicy', ctx, {
        macAddress: MAC,
        policyName: 'Quarantine',
      });

      expect(sentRequests(ctx)).toEqual([
        {
          method: 'PUT',
          url: `${ERS}/ancendpoint/apply`,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          data: ancBody('macAddress', MAC),
        },
      ]);
      expect(result).toEqual({
        applied: true,
        alreadyApplied: false,
        target: { type: 'macAddress', value: MAC },
        policyName: 'Quarantine',
      });
    });

    it('passes an IP address through as ipAddress, without a session lookup', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const result = await runAction('applyAncPolicy', ctx, {
        ipAddress: '192.0.2.10',
        policyName: 'Quarantine',
      });

      expect(sentRequests(ctx).map((r) => r.data)).toEqual([ancBody('ipAddress', '192.0.2.10')]);
      expect(result.target).toEqual({ type: 'ipAddress', value: '192.0.2.10' });
    });

    it('trims the policy name before it is sent', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const result = await runAction('applyAncPolicy', ctx, {
        macAddress: MAC,
        policyName: '  Quarantine  ',
      });
      expect(result.policyName).toBe('Quarantine');
    });

    it('surfaces the reason ISE gives with its 500 for an unknown policy', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(ersError(500, 'Policy is not configured')),
      });

      await expect(
        runAction('applyAncPolicy', ctx, { macAddress: MAC, policyName: 'Missing' })
      ).rejects.toMatchObject({
        message: 'Cisco ISE applyAncPolicy failed with status code 500: Policy is not configured',
        response: { status: 500 },
      });
    });

    it('succeeds with alreadyApplied true when ISE answers 409 for an endpoint that already carries the policy', async () => {
      const error = ersError(409, 'mac address is already associated with this policy');
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(error) });
      const result = await runAction('applyAncPolicy', ctx, {
        macAddress: MAC,
        policyName: 'Quarantine',
      });

      expect(result).toEqual({
        applied: true,
        alreadyApplied: true,
        target: { type: 'macAddress', value: MAC },
        policyName: 'Quarantine',
      });
    });

    it('sends the same request again on a repeat call and reports the same result', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const input = { macAddress: MAC, policyName: 'Quarantine' };
      const first = await runAction('applyAncPolicy', ctx, input);
      const second = await runAction('applyAncPolicy', ctx, input);

      const [one, two] = sentRequests(ctx);
      expect(two).toEqual(one);
      expect(second).toEqual(first);
    });

    it('needs exactly one of macAddress and ipAddress, and a non-blank policy name', () => {
      expectInputs('applyAncPolicy', [
        [{ macAddress: MAC, policyName: 'Quarantine' }, true],
        [{ ipAddress: 'fe80::1', policyName: 'Quarantine' }, true],
        [{ macAddress: MAC, ipAddress: '10.0.0.1', policyName: 'Quarantine' }, false],
        [{ policyName: 'Quarantine' }, false],
        [{ macAddress: MAC, policyName: '   ' }, false],
        [{ macAddress: MAC, policyName: 'q'.repeat(100) }, true],
        [{ macAddress: MAC, policyName: 'q'.repeat(101) }, false],
        [{ macAddress: 'AA-BB-CC-DD-EE-11', policyName: 'Quarantine' }, false],
        [{ ipAddress: '10.0.0.300', policyName: 'Quarantine' }, false],
        [{ macAddress: MAC, policyName: 'Quarantine', mode: 'x' }, false],
      ]);
    });
  });

  describe('clearAncPolicy', () => {
    it('sends the clear operation and succeeds on an empty 204', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const result = await runAction('clearAncPolicy', ctx, {
        macAddress: MAC,
        policyName: 'Quarantine',
      });

      expect(sentRequests(ctx)[0]).toMatchObject({
        method: 'PUT',
        url: `${ERS}/ancendpoint/clear`,
        data: ancBody('macAddress', MAC),
      });
      expect(result).toEqual({
        cleared: true,
        alreadyCleared: false,
        target: { type: 'macAddress', value: MAC },
        policyName: 'Quarantine',
      });
    });

    it('succeeds with alreadyCleared true when ISE answers 500 for an endpoint that carries no policy', async () => {
      const error = ersError(500, 'mac address is not associated with a policy');
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(error) });
      const result = await runAction('clearAncPolicy', ctx, {
        macAddress: MAC,
        policyName: 'Quarantine',
      });

      expect(result).toEqual({
        cleared: true,
        alreadyCleared: true,
        target: { type: 'macAddress', value: MAC },
        policyName: 'Quarantine',
      });
    });

    it('still fails on the 500 ISE gives for an unknown policy', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(ersError(500, 'Policy is not configured')),
      });

      await expect(
        runAction('clearAncPolicy', ctx, { macAddress: MAC, policyName: 'Missing' })
      ).rejects.toMatchObject({
        message: 'Cisco ISE clearAncPolicy failed with status code 500: Policy is not configured',
        response: { status: 500 },
      });
    });

    it('sends the same clear again on a repeat call and reports the same result', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(noContent()) });
      const input = { macAddress: MAC, policyName: 'Quarantine' };
      const first = await runAction('clearAncPolicy', ctx, input);
      const second = await runAction('clearAncPolicy', ctx, input);

      const [one, two] = sentRequests(ctx);
      expect(two).toEqual(one);
      expect(second).toEqual(first);
    });

    it.each(['applyAncPolicy', 'clearAncPolicy'])(
      '%s refuses a policy name of only spaces',
      (name) => {
        const { input } = CiscoIse.actions[name];
        const result = input.safeParse({ macAddress: MAC, policyName: '   ' });
        expect(result.error?.issues.map(({ path }) => path)).toEqual([['policyName']]);
      }
    );
  });

  describe('listAncEndpoints', () => {
    it('reads one page with the default size and returns the list as ISE sent it', async () => {
      const page = { id: UUID, link: { href: `${ERS}/ancendpoint/${UUID}` } };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([page])) });
      const result = await runAction('listAncEndpoints', ctx);

      expect(sentRequests(ctx)).toEqual([
        {
          method: 'GET',
          url: `${ERS}/ancendpoint`,
          headers: { Accept: 'application/json' },
          params: { size: 20, page: 1 },
        },
      ]);
      expect(result).toEqual({ SearchResult: { total: 1, resources: [page] } });
    });

    it('accepts a page size of 1 to 100 and a page from 1', () => {
      expectInputs('listAncEndpoints', [
        [{ size: 100, page: 1 }, true],
        [{ size: 1 }, true],
        [{ size: 101 }, false],
        [{ size: 0 }, false],
        [{ page: 0 }, false],
        [{ size: 2.5 }, false],
      ]);
    });
  });

  describe('getAncEndpoint', () => {
    it('reads one record by its identifier', async () => {
      const record = { ErsAncEndpoint: { id: UUID, macAddress: MAC, policyName: 'Quarantine' } };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse(record)) });

      expect(await runAction('getAncEndpoint', ctx, { id: UUID })).toEqual(record);
      expect(sentRequests(ctx)[0].url).toBe(`${ERS}/ancendpoint/${UUID}`);
    });

    it('takes only an identifier shaped like a UUID', () => {
      expectInputs('getAncEndpoint', [
        [{ id: UUID }, true],
        [{ id: '' }, false],
        [{ id: '../ancpolicy' }, false],
      ]);
    });
  });

  describe('listAncPolicies', () => {
    it('reads one page of policies with the size and page given', async () => {
      const policy = { id: 'Quarantine', name: 'Quarantine' };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(searchResult([policy])) });
      const result = await runAction('listAncPolicies', ctx, { size: 100, page: 2 });

      expect(sentRequests(ctx)[0]).toMatchObject({
        method: 'GET',
        url: `${ERS}/ancpolicy`,
        params: { size: 100, page: 2 },
      });
      expect(result).toEqual({ SearchResult: { total: 1, resources: [policy] } });
    });
  });

  describe('getAncPolicy', () => {
    it('reads a policy by name as one encoded path segment', async () => {
      const policy = {
        ErsAncPolicy: { id: 'Bad/Name x', name: 'Bad/Name x', actions: ['QUARANTINE'] },
      };
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(jsonResponse(policy)) });

      expect(await runAction('getAncPolicy', ctx, { name: 'Bad/Name x' })).toEqual(policy);
      expect(sentRequests(ctx)[0].url).toBe(`${ERS}/ancpolicy/name/Bad%2FName%20x`);
    });

    it('refuses a name made only of dots instead of changing the route', async () => {
      const ctx = mockCtx();
      await expect(runAction('getAncPolicy', ctx, { name: '..' })).rejects.toThrow(
        'Cisco ISE ANC policy name must not be "..".'
      );
      expect(ctx.client.request).not.toHaveBeenCalled();
    });

    it('surfaces the not found reason ISE gives for an unknown name', async () => {
      const error = ersError(404, 'Policy by name not found: Missing');
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(error) });
      await expect(runAction('getAncPolicy', ctx, { name: 'Missing' })).rejects.toThrow(
        'Cisco ISE getAncPolicy failed with status code 404: Policy by name not found: Missing'
      );
    });

    it('gives the status alone for a 404 with an empty body', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(httpError(404, '')) });
      await expect(runAction('getAncPolicy', ctx, { name: 'Missing' })).rejects.toMatchObject({
        message: 'Cisco ISE getAncPolicy failed with status code 404.',
        response: { status: 404, data: '' },
      });
    });

    it('rejects a blank name', () => {
      expectInputs('getAncPolicy', [
        [{ name: 'Quarantine' }, true],
        [{ name: '' }, false],
        [{ name: '   ' }, false],
        [{ name: 'q'.repeat(101) }, false],
      ]);
    });
  });
});
