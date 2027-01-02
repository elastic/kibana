/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { answer, API, run, sent } from './test_helpers';

describe('tracking actions', () => {
  it('searchMessages nests the search options and sends the filters', async () => {
    const body = { data: [{ trackedEmails: [{ id: 'msg-1', subject: 'Invoice' }] }], fail: [] };
    answer(body);
    const result = await run('searchMessages', {
      from: 'bad@example.com',
      route: ['inbound'],
      status: ['held', 'rejected'],
      start: '2026-12-01T00:00:00Z',
      searchReason: 'SOC case 42',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/message-finder/search`,
      data: {
        data: [
          {
            advancedTrackAndTraceOptions: { from: 'bad@example.com' },
            start: '2026-12-01T00:00:00+0000',
            route: ['inbound'],
            status: ['held', 'rejected'],
            searchReason: 'SOC case 42',
          },
        ],
      },
    });
    expect(result).toEqual(body);
  });

  it('getMessageInfo posts the id and returns the detail', async () => {
    const detail = { id: 'msg-1', spamInfo: { spamScore: 0 }, recipientInfo: {} };
    answer({ data: [detail], fail: [] });
    const result = await run('getMessageInfo', { id: 'msg-1' });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/message-finder/get-message-info`,
      data: { data: [{ id: 'msg-1' }] },
    });
    expect(result).toEqual({ data: [detail], fail: [] });
  });

  it('decodeUrl posts the rewritten link and returns the original URL', async () => {
    answer({ data: [{ url: 'https://example.com/a', success: true }], fail: [] });
    const result = await run('decodeUrl', { url: 'https://protect-eu.mimecast.com/s/abc' });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/url/decode-url`,
      data: { data: [{ url: 'https://protect-eu.mimecast.com/s/abc' }] },
    });
    expect(result).toEqual({ data: [{ url: 'https://example.com/a', success: true }], fail: [] });
  });
});
