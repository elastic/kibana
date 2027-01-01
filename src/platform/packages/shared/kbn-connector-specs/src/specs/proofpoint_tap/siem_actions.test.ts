/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, issues, mockClient, parse, run, sentGetUrl } from './test_helpers';

const SIEM_ACTIONS: Array<[string, string]> = [
  ['fetchAllEvents', 'all'],
  ['fetchDeliveredMessageEvents', 'messages/delivered'],
  ['fetchBlockedMessageEvents', 'messages/blocked'],
  ['fetchPermittedClickEvents', 'clicks/permitted'],
  ['fetchBlockedClickEvents', 'clicks/blocked'],
  ['fetchIssues', 'issues'],
];

const EMPTY_WINDOW = {
  queryEndTime: '2026-12-01T11:00:00Z',
  messagesDelivered: [],
  messagesBlocked: [],
  clicksPermitted: [],
  clicksBlocked: [],
};

describe('Proofpoint TAP SIEM actions', () => {
  it.each(SIEM_ACTIONS)(
    '%s reads /v2/siem/%s as JSON and returns the body unchanged',
    async (name, path) => {
      mockClient.get.mockResolvedValue({ data: EMPTY_WINDOW });

      const result = await run(name, { sinceSeconds: 3600 });

      expect(mockClient.get).toHaveBeenCalledTimes(1);
      expect(sentGetUrl()).toBe(`${API}/v2/siem/${path}?format=JSON&sinceSeconds=3600`);
      expect(result).toEqual(EMPTY_WINDOW);
    }
  );

  it('sends every filter, with one threatStatus key per value', async () => {
    mockClient.get.mockResolvedValue({ data: EMPTY_WINDOW });

    await run('fetchAllEvents', {
      interval: 'PT30M/2026-12-01T11:00:00Z',
      threatType: 'attachment',
      threatStatus: ['active', 'falsePositive'],
    });

    expect(sentGetUrl()).toBe(
      `${API}/v2/siem/all?format=JSON&interval=PT30M%2F2026-12-01T11:00:00Z&threatType=attachment&threatStatus=active&threatStatus=falsePositive`
    );
  });

  it('sends sinceTime as given', async () => {
    mockClient.get.mockResolvedValue({ data: EMPTY_WINDOW });

    await run('fetchIssues', { sinceTime: '2026-12-01T10:00:00+05:30' });

    expect(sentGetUrl()).toBe(
      `${API}/v2/siem/issues?format=JSON&sinceTime=2026-12-01T10:00:00%2B05:30`
    );
  });

  it('throws a 429 with its status after one request and does not retry', async () => {
    mockClient.get.mockRejectedValue(httpError(429));

    await expect(run('fetchAllEvents', { sinceSeconds: 60 })).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('throws a 400 for a window the vendor refuses', async () => {
    mockClient.get.mockRejectedValue(httpError(400, 'The requested interval is too long'));

    await expect(
      run('fetchPermittedClickEvents', { interval: 'PT2H/2026-12-01T11:00:00Z' })
    ).rejects.toMatchObject({
      response: { status: 400 },
    });
  });

  describe('window input', () => {
    it('requires a window', () => {
      expect(issues('fetchAllEvents', {})).toEqual([
        'Give exactly one of interval, sinceSeconds or sinceTime',
      ]);
    });

    it('refuses two windows', () => {
      expect(
        issues('fetchAllEvents', { sinceSeconds: 60, sinceTime: '2026-12-01T10:00:00Z' })
      ).toEqual(['Give exactly one of interval, sinceSeconds or sinceTime']);
    });

    it('accepts sinceSeconds from 1 to 3600', () => {
      expect(parse('fetchAllEvents', { sinceSeconds: 1 }).success).toBe(true);
      expect(parse('fetchAllEvents', { sinceSeconds: 3600 }).success).toBe(true);
      expect(parse('fetchAllEvents', { sinceSeconds: 0 }).success).toBe(false);
      expect(parse('fetchAllEvents', { sinceSeconds: 3601 }).success).toBe(false);
      expect(parse('fetchAllEvents', { sinceSeconds: 1.5 }).success).toBe(false);
    });

    it('accepts an interval up to 100 characters and refuses a blank one', () => {
      expect(parse('fetchAllEvents', { interval: 'x'.repeat(100) }).success).toBe(true);
      expect(parse('fetchAllEvents', { interval: 'x'.repeat(101) }).success).toBe(false);
      expect(parse('fetchAllEvents', { interval: '   ' }).success).toBe(false);
    });

    it('accepts sinceTime only as an ISO date-time with an offset', () => {
      expect(parse('fetchAllEvents', { sinceTime: '2026-12-01T10:00:00Z' }).success).toBe(true);
      expect(parse('fetchAllEvents', { sinceTime: '2026-12-01T10:00:00' }).success).toBe(false);
      expect(parse('fetchAllEvents', { sinceTime: 'yesterday' }).success).toBe(false);
    });
  });

  describe('filters', () => {
    it.each(['url', 'attachment', 'messageText'])('accepts threatType %s', (threatType) => {
      expect(parse('fetchAllEvents', { sinceSeconds: 60, threatType }).success).toBe(true);
    });

    it('refuses an unknown threatType', () => {
      expect(parse('fetchAllEvents', { sinceSeconds: 60, threatType: 'phish' }).success).toBe(
        false
      );
    });

    it('accepts up to three distinct threatStatus values', () => {
      expect(
        parse('fetchAllEvents', {
          sinceSeconds: 60,
          threatStatus: ['active', 'cleared', 'falsePositive'],
        }).success
      ).toBe(true);
      expect(parse('fetchAllEvents', { sinceSeconds: 60, threatStatus: [] }).success).toBe(false);
      expect(parse('fetchAllEvents', { sinceSeconds: 60, threatStatus: ['closed'] }).success).toBe(
        false
      );
    });
  });
});
