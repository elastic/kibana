/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import { CrowdSecSecurityEngine } from './crowdsec_security_engine';
import {
  DETECTION,
  httpError,
  mockClient,
  mockCtx,
  ORIGIN,
  RANGE_BLOCK,
  TOKEN,
} from './test_helpers';

const COMMON = { headers: { Authorization: `Bearer ${TOKEN}` }, maxRedirects: 0 };

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, input: Record<string, unknown>) => {
  const action = CrowdSecSecurityEngine.actions[name];
  return action.handler(mockCtx(), action.input.parse(input));
};

const answer = (data: unknown, status = 200) =>
  mockClient.request.mockResolvedValueOnce({ status, data });

describe('CrowdSecSecurityEngine', () => {
  it('declares who can run what', () => {
    const rows = Object.entries(CrowdSecSecurityEngine.actions).map(([name, action]) => [
      name,
      action.isTool,
      action.scope,
    ]);
    expect(rows).toEqual([
      ['getIpBlockStatus', true, 'read'],
      ['searchAlerts', true, 'read'],
      ['getAlert', true, 'read'],
      ['checkAllowlist', true, 'read'],
      ['blockIp', false, 'write'],
      ['unblockIp', false, 'destroy'],
    ]);
    expect(CrowdSecSecurityEngine.metadata).toMatchObject({
      id: '.crowdsec_security_engine',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(CrowdSecSecurityEngine.test?.enabled).toBe(true);
  });

  it.each([
    ['https://crowdsec.example.com:8080', true],
    ['http://crowdsec.example.com:8080', false],
    ['crowdsec.example.com', false],
  ])('checks the URL %s', (url, accepted) => {
    expect(CrowdSecSecurityEngine.schema?.safeParse({ url }).success).toBe(accepted);
  });

  describe('getIpBlockStatus', () => {
    it.each(['198.18.0.5', '198.18.0.0/16'])(
      'reads the active blocks that cover %s',
      async (ip) => {
        answer([RANGE_BLOCK]);
        const result = await run('getIpBlockStatus', { ip });
        expect(mockClient.request.mock.calls).toEqual([
          [
            {
              method: 'GET',
              url: `${ORIGIN}/v1/alerts`,
              params: {
                ip,
                has_active_decision: true,
                simulated: false,
                with_decisions: false,
                limit: 20,
              },
              ...COMMON,
            },
          ],
        ]);
        // CrowdSec sends decisions: null here, which would read as an address that is not blocked.
        expect(result).toStrictEqual({ ip, alerts: [omit(RANGE_BLOCK, ['events', 'decisions'])] });
      }
    );

    it('returns an empty list when nothing is blocked', async () => {
      answer([]);
      await expect(run('getIpBlockStatus', { ip: '192.0.2.201' })).resolves.toEqual({
        ip: '192.0.2.201',
        alerts: [],
      });
    });
  });

  describe('searchAlerts', () => {
    it('leaves out the lists and the events', async () => {
      answer([DETECTION]);
      const result = await run('searchAlerts', {});
      expect(mockClient.request.mock.calls).toEqual([
        [
          {
            method: 'GET',
            url: `${ORIGIN}/v1/alerts`,
            params: { include_capi: false, limit: 20 },
            ...COMMON,
          },
        ],
      ]);
      expect(result).toStrictEqual({ alerts: [omit(DETECTION, 'events')] });
    });

    it('sends every filter under its CrowdSec name', async () => {
      answer([]);
      await run('searchAlerts', {
        source: '10.5.0.1',
        scenario: 'crowdsecurity/ssh-bf',
        since: '7d',
        until: '1h',
        activeOnly: true,
        limit: 2,
      });
      expect(mockClient.request.mock.calls[0][0].params).toEqual({
        include_capi: false,
        value: '10.5.0.1',
        scenario: 'crowdsecurity/ssh-bf',
        since: '7d',
        until: '1h',
        has_active_decision: true,
        limit: 2,
      });
    });

    it('sends no filter for activeOnly false, which CrowdSec reads as never blocked', async () => {
      answer([]);
      await run('searchAlerts', { activeOnly: false });
      expect(mockClient.request.mock.calls[0][0].params.has_active_decision).toBeUndefined();
    });
  });

  describe('getAlert', () => {
    it('returns the alert as it is', async () => {
      answer(DETECTION);
      await expect(run('getAlert', { alertId: '43' })).resolves.toEqual(DETECTION);
      expect(mockClient.request.mock.calls).toEqual([
        [{ method: 'GET', url: `${ORIGIN}/v1/alerts/43`, ...COMMON }],
      ]);
    });

    it('fails for an unknown alert', async () => {
      mockClient.request.mockRejectedValueOnce(httpError(404, { message: 'object not found' }));
      await expect(run('getAlert', { alertId: 999999 })).rejects.toThrow('object not found');
    });
  });

  describe('checkAllowlist', () => {
    it.each([
      ['10.6.0.5', '10.6.0.5'],
      ['10.6.0.0/28', '10.6.0.0%2F28'],
      ['2001:db8::1', '2001%3Adb8%3A%3A1'],
    ])('checks %s in one path segment', async (ip, segment) => {
      const reason = '10.6.0.0/24 from office (headquarters)';
      answer({ allowlisted: true, reason });
      await expect(run('checkAllowlist', { ip })).resolves.toEqual({
        ip,
        allowlisted: true,
        reason,
      });
      expect(mockClient.request.mock.calls).toEqual([
        [{ method: 'GET', url: `${ORIGIN}/v1/allowlists/check/${segment}`, ...COMMON }],
      ]);
    });

    it('reads an empty answer as not allowlisted', async () => {
      answer({});
      await expect(run('checkAllowlist', { ip: '10.7.0.5' })).resolves.toEqual({
        ip: '10.7.0.5',
        allowlisted: false,
      });
    });

    it.each([
      ['<html>Sign in</html>', 'did not return an API response'],
      [[], 'did not say whether 10.6.0.5 is allowlisted'],
      [{ error: 'sign in first' }, 'did not say whether 10.6.0.5 is allowlisted'],
      [{ allowlisted: 'no' }, 'did not say whether 10.6.0.5 is allowlisted'],
    ])('fails on the answer %j, rather than say not allowlisted', async (data, message) => {
      answer(data);
      await expect(run('checkAllowlist', { ip: '10.6.0.5' })).rejects.toThrow(
        `CrowdSec ${message}`
      );
    });
  });

  describe('blockIp', () => {
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-27T20:57:18.000Z') }));
    afterEach(() => jest.useRealTimers());

    it.each([
      ['192.0.2.201', 'Ip', '51'],
      ['203.0.113.0/24', 'Range', '4'],
    ])('blocks %s with the scope %s', async (ip, scope, id) => {
      answer([id], 201);
      const result = await run('blockIp', { ip, durationSeconds: 14400, reason: 'manual test' });
      expect(mockClient.request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${ORIGIN}/v1/alerts`,
            data: [
              {
                scenario: 'manual test',
                scenario_hash: '',
                scenario_version: '',
                message: 'manual test',
                events_count: 1,
                start_at: '2026-12-27T20:57:18.000Z',
                stop_at: '2026-12-27T20:57:18.000Z',
                capacity: 0,
                leakspeed: '0',
                simulated: false,
                events: [],
                source: { scope, value: ip },
                decisions: [
                  {
                    origin: 'cscli',
                    type: 'ban',
                    scope,
                    value: ip,
                    duration: '14400s',
                    scenario: 'manual test',
                  },
                ],
              },
            ],
            ...COMMON,
          },
        ],
      ]);
      expect(result).toEqual({ ip, alertId: Number(id), durationSeconds: 14400 });
    });

    it.each([
      ['an empty list, sent when nothing is blocked', 201, [], 'returned no alert ID'],
      ['a page of a proxy', 200, '<html>Sign in</html>', 'did not return an API response'],
    ])('fails on %s', async (_label, status, data, message) => {
      answer(data, status);
      await expect(
        run('blockIp', { ip: '192.0.2.201', durationSeconds: 60, reason: 'manual test' })
      ).rejects.toThrow(`CrowdSec ${message}`);
      expect(mockClient.request).toHaveBeenCalledTimes(1);
    });
  });

  describe('unblockIp', () => {
    it.each([
      ['10.1.2.3', { ip: '10.1.2.3', contains: false }, '2', 2],
      ['2001:db8:9::1', { ip: '2001:db8:9::1', contains: false }, '1', 1],
      ['10.3.0.0/16', { value: '10.3.0.0/16' }, '1', 1],
      ['10.9.9.9', { ip: '10.9.9.9', contains: false }, '0', 0],
    ])('lifts the blocks of %s only', async (ip, params, nbDeleted, removedCount) => {
      answer({ nbDeleted });
      await expect(run('unblockIp', { ip })).resolves.toEqual({ ip, removedCount });
      expect(mockClient.request.mock.calls).toEqual([
        [{ method: 'DELETE', url: `${ORIGIN}/v1/decisions`, params, ...COMMON }],
      ]);
    });
  });

  describe('test', () => {
    it('reads the allowlists', async () => {
      answer([]);
      await expect(CrowdSecSecurityEngine.test?.handler(mockCtx())).resolves.toEqual({});
      expect(mockClient.request.mock.calls).toEqual([
        [{ method: 'GET', url: `${ORIGIN}/v1/allowlists`, ...COMMON }],
      ]);
    });

    it('fails when the password is wrong', async () => {
      mockClient.post.mockRejectedValueOnce(
        httpError(401, { code: 401, message: 'incorrect Username or Password' })
      );
      await expect(CrowdSecSecurityEngine.test?.handler(mockCtx())).rejects.toThrow(
        'incorrect Username or Password'
      );
    });
  });
});
