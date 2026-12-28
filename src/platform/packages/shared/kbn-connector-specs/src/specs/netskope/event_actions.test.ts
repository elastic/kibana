/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpError, mockClient, parse, run, TENANT } from './test_helpers';

const page = { result: [{ _id: 'a1', alert_type: 'dlp' }], status: { execution: 'COMPLETED' } };
const issues = (name: string, input: Record<string, unknown>) =>
  parse(name, input).error?.issues.map((issue) => issue.message);

/** A fixed clock for the default time range: now is NOW, 24 hours earlier is DAY_AGO (Unix seconds). */
const NOW = 1_700_100_000;
const DAY_AGO = NOW - 86_400;

describe('event actions', () => {
  let nowSpy: jest.SpyInstance;
  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
  });
  afterEach(() => {
    nowSpy.mockRestore();
  });

  describe('listAlerts', () => {
    it('sends the time range, page and the alert type joined with the query', async () => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      const result = await run('listAlerts', {
        startTime: 1700000000,
        endTime: 1700003600,
        alertType: 'Compromised Credential',
        query: "user eq 'a@example.com'",
        fields: 'user,alert_type',
        limit: 50,
        offset: 100,
      });
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}/api/v2/events/datasearch/alert`, {
        params: {
          starttime: 1700000000,
          endtime: 1700003600,
          limit: 50,
          offset: 100,
          query: "(user eq 'a@example.com') and alert_type eq 'Compromised Credential'",
          fields: 'user,alert_type',
        },
      });
      expect(result).toEqual(page);
    });

    it('sends only the default page size of 25 when no input is given, and no time range', async () => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      await run('listAlerts', {});
      expect(mockClient.get.mock.calls[0][1]).toEqual({ params: { limit: 25 } });
    });

    it('accepts a limit of 1000 and refuses 0 and 1001', () => {
      expect(parse('listAlerts', { limit: 1000 }).success).toBe(true);
      expect(issues('listAlerts', { limit: 0 })).toEqual(['Too small: expected number to be >=1']);
      expect(issues('listAlerts', { limit: 1001 })).toEqual([
        'Too big: expected number to be <=1000',
      ]);
    });

    it('throws a search Netskope reports as FAILED with its status code and message', async () => {
      mockClient.get.mockResolvedValueOnce({
        data: { status: { execution: 'FAILED', status_code: 500, message: 'query timeout' } },
      });
      await expect(run('listAlerts', {})).rejects.toThrow(
        'Netskope listAlerts failed (status 500): query timeout'
      );
    });

    it('throws a rate-limited call once, without a retry', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(429));
      await expect(run('listAlerts', {})).rejects.toThrow('status code 429');
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });

    it('refuses an endTime before startTime and a negative time, and accepts equal times', () => {
      expect(issues('listAlerts', { startTime: 20, endTime: 10 })).toEqual([
        'endTime must not be before startTime',
      ]);
      expect(parse('listAlerts', { startTime: 0, endTime: 0 }).success).toBe(true);
      expect(issues('listAlerts', { startTime: -1 })).toEqual([
        'Too small: expected number to be >=0',
      ]);
    });
  });

  describe('listIncidents', () => {
    it('joins severity, status, policy and query with and, escaping quotes in the policy', async () => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      await run('listIncidents', {
        severity: 'High',
        status: 'new',
        policy: "Bob's DLP",
        query: "user eq 'b@example.com'",
      });
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}/api/v2/events/datasearch/incident`, {
        params: {
          starttime: DAY_AGO,
          endtime: NOW,
          limit: 25,
          query:
            "(user eq 'b@example.com') and severity eq 'High' and status eq 'new' and policy eq 'Bob\\'s DLP'",
        },
      });
    });

    it('throws the platform error of an unknown route', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(404));
      await expect(run('listIncidents', {})).rejects.toThrow('status code 404');
    });

    it('accepts a limit of 40 and refuses 41, so a page of large incidents fits the response limit', () => {
      expect(parse('listIncidents', { limit: 40 }).success).toBe(true);
      expect(issues('listIncidents', { limit: 41 })).toEqual([
        'Too big: expected number to be <=40',
      ]);
    });

    it.each([
      ['no time range', {}, { starttime: DAY_AGO, endtime: NOW }],
      ['only startTime', { startTime: 1_700_000_000 }, { starttime: 1_700_000_000, endtime: NOW }],
      [
        'only endTime',
        { endTime: 1_600_000_000 },
        { starttime: 1_599_913_600, endtime: 1_600_000_000 },
      ],
      [
        'a startTime after now',
        { startTime: NOW + 60 },
        { starttime: NOW + 60, endtime: NOW + 60 },
      ],
      ['both bounds', { startTime: 10, endTime: 20 }, { starttime: 10, endtime: 20 }],
    ])('sends both time bounds with %s, as Netskope requires', async (_name, input, window) => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      await run('listIncidents', { ...input, limit: 5 });
      expect(mockClient.get.mock.calls[0][1]).toEqual({ params: { ...window, limit: 5 } });
    });
  });

  describe('updateIncident', () => {
    const USER = 'analyst@example.com';
    const VALID_UPDATE = {
      incidentId: 'inc-1',
      field: 'status',
      oldValue: 'new',
      newValue: 'resolved',
      user: USER,
    };

    it('patches one field with its old and new value', async () => {
      mockClient.patch.mockResolvedValueOnce({ data: { ok: 1 } });
      const result = await run('updateIncident', {
        incidentId: 'inc-1',
        field: 'status',
        oldValue: 'new',
        newValue: 'resolved',
        user: USER,
      });
      expect(mockClient.patch).toHaveBeenCalledWith(`${TENANT}/api/v2/incidents/update`, {
        payload: [
          {
            object_id: 'inc-1',
            field: 'status',
            old_value: 'new',
            new_value: 'resolved',
            user: USER,
          },
        ],
      });
      expect(result).toEqual({
        incidentId: 'inc-1',
        field: 'status',
        newValue: 'resolved',
        ok: true,
        result: { ok: 1 },
      });
    });

    it('still sends the change when oldValue equals newValue, so Netskope checks the current value', async () => {
      mockClient.patch.mockRejectedValueOnce(httpError(400));
      await expect(
        run('updateIncident', {
          incidentId: 'inc-1',
          field: 'severity',
          oldValue: 'High',
          newValue: 'High',
          user: USER,
        })
      ).rejects.toThrow('status code 400');
      expect(mockClient.patch).toHaveBeenCalledWith(`${TENANT}/api/v2/incidents/update`, {
        payload: [
          {
            object_id: 'inc-1',
            field: 'severity',
            old_value: 'High',
            new_value: 'High',
            user: USER,
          },
        ],
      });
    });

    it('accepts an email or None for the assignee', () => {
      expect(
        parse('updateIncident', {
          incidentId: 'i',
          field: 'assignee',
          oldValue: 'None',
          newValue: 'analyst@example.com',
          user: USER,
        }).success
      ).toBe(true);
    });

    it.each([
      ['status', 'closed'],
      ['severity', 'high'],
      ['assignee', 'not-an-email'],
    ])('refuses %s value %s', (field, value) => {
      expect(
        issues('updateIncident', {
          incidentId: 'i',
          field,
          oldValue: value,
          newValue: value,
          user: USER,
        })
      ).toEqual([
        `oldValue is not a valid ${field} value`,
        `newValue is not a valid ${field} value`,
      ]);
    });

    it('refuses a blank incident id', () => {
      expect(
        parse('updateIncident', {
          incidentId: '   ',
          field: 'status',
          oldValue: 'new',
          newValue: 'resolved',
          user: USER,
        }).success
      ).toBe(false);
    });

    it('accepts a user of 320 characters', () => {
      expect(
        parse('updateIncident', { ...VALID_UPDATE, user: `${'a'.repeat(308)}@example.com` }).success
      ).toBe(true);
    });

    it.each([
      ['missing', undefined, 'Invalid input: expected string, received undefined'],
      ['empty', '', 'Too small: expected string to have >=1 characters'],
      ['whitespace only', '   ', 'Too small: expected string to have >=1 characters'],
      [
        'longer than 320 characters',
        `${'a'.repeat(309)}@example.com`,
        'Too big: expected string to have <=320 characters',
      ],
    ])('refuses a %s user', (_name, user, message) => {
      expect(issues('updateIncident', { ...VALID_UPDATE, user })).toEqual([message]);
    });

    it('throws the platform error when Netskope refuses a mismatched oldValue', async () => {
      mockClient.patch.mockRejectedValueOnce(httpError(400));
      await expect(
        run('updateIncident', {
          incidentId: 'inc-1',
          field: 'status',
          oldValue: 'in_progress',
          newValue: 'resolved',
          user: USER,
        })
      ).rejects.toThrow('status code 400');
    });
  });

  describe('listEvents', () => {
    it.each([
      ['page', '/api/v2/events/datasearch/page'],
      ['application', '/api/v2/events/datasearch/application'],
      ['network', '/api/v2/events/datasearch/network'],
      ['audit', '/api/v2/events/data/audit'],
      ['infrastructure', '/api/v2/events/data/infrastructure'],
    ])('reads %s events from %s', async (eventType, path) => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      await run('listEvents', { eventType, startTime: 10, endTime: 20, limit: 10 });
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}${path}`, {
        params: { starttime: 10, endtime: 20, limit: 10 },
      });
    });

    it.each(['page', 'application', 'network'])(
      'sends no time range for %s events when none is given, with the default page size',
      async (eventType) => {
        mockClient.get.mockResolvedValueOnce({ data: page });
        await run('listEvents', { eventType });
        expect(mockClient.get.mock.calls[0][1]).toEqual({ params: { limit: 25 } });
      }
    );

    it.each(['audit', 'infrastructure'])(
      'sends the last 24 hours for %s events when no time range is given',
      async (eventType) => {
        mockClient.get.mockResolvedValueOnce({ data: page });
        await run('listEvents', { eventType });
        expect(mockClient.get.mock.calls[0][1]).toEqual({
          params: { starttime: DAY_AGO, endtime: NOW, limit: 25 },
        });
      }
    );

    it('sends auditType as the type filter of audit events', async () => {
      mockClient.get.mockResolvedValueOnce({ data: page });
      await run('listEvents', { eventType: 'audit', auditType: 'Admin Login' });
      expect(mockClient.get.mock.calls[0][1]).toEqual({
        params: { starttime: DAY_AGO, endtime: NOW, limit: 25, type: 'Admin Login' },
      });
    });

    it('refuses a query for audit events', () => {
      expect(issues('listEvents', { eventType: 'audit', query: 'x eq 1' })).toEqual([
        'query is not accepted for audit events; use auditType',
      ]);
    });

    it('refuses auditType with another event type', () => {
      expect(issues('listEvents', { eventType: 'page', auditType: 'Admin Login' })).toEqual([
        'auditType is only accepted with eventType audit',
      ]);
    });

    it('accepts an auditType of 128 characters and refuses 129', () => {
      const audit = (length: number) => ({ eventType: 'audit', auditType: 'a'.repeat(length) });
      expect(parse('listEvents', audit(128)).success).toBe(true);
      expect(issues('listEvents', audit(129))).toEqual([
        'Too big: expected string to have <=128 characters',
      ]);
    });

    it('throws a FAILED search naming the action', async () => {
      mockClient.get.mockResolvedValueOnce({
        data: { status: { execution: 'failed', status_code: 400, message: 'bad query' } },
      });
      await expect(run('listEvents', { eventType: 'network' })).rejects.toThrow(
        'Netskope listEvents failed (status 400): bad query'
      );
    });
  });
});
