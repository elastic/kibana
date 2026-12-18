/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  expectInputs,
  httpError,
  jsonReply,
  mockCtx,
  runAction,
  sentBodies,
  xmlReply,
} from './test_helpers';

/** The device answers a clear with a count element, not with the documented sentence. */
const clearReply = (count: number) =>
  xmlReply(
    `<clear-flow-session-information><cleared-flow-session-count>${count}` +
      `</cleared-flow-session-count></clear-flow-session-information>`
  );

/** Operational JSON: every element is an array and every leaf sits under a data key. */
const sessionsReply = (count: number) =>
  jsonReply({
    'flow-session-information': [
      {
        'displayed-session-count': [{ data: String(count) }],
        'flow-session': Array.from({ length: count }, (unused, index) => ({
          'session-identifier': [{ data: String(1000 + index) }],
          policy: [{ data: 'SOAR-BLOCK-IP/5' }],
          // The device files the endpoints under flow-information, one element per direction.
          'flow-information': [
            {
              direction: [{ data: 'In' }],
              'source-address': [{ data: '192.0.2.250' }],
              'source-port': [{ data: '51000' }],
              'destination-address': [{ data: '198.51.100.9' }],
              'destination-port': [{ data: '443' }],
            },
            {
              direction: [{ data: 'Out' }],
              'source-address': [{ data: '198.51.100.9' }],
              'source-port': [{ data: '443' }],
              'destination-address': [{ data: '192.0.2.250' }],
              'destination-port': [{ data: '51000' }],
            },
          ],
        })),
      },
    ],
  });

describe('listActiveSessions', () => {
  it('needs at least one address filter, because the device lists the whole box without one', () => {
    expectInputs('listActiveSessions', [
      [{}, false],
      [{ sourceIp: '192.0.2.250' }, true],
      [{ destinationIp: '192.0.2.250' }, true],
      [{ sourceIp: '192.0.2.0/24', destinationIp: '198.51.100.9' }, true],
      [{ sourceIp: '0.0.0.0/0' }, true],
      [{ sourceIp: 'nonsense' }, false],
      [{ sourceIp: '192.0.2.250', limit: 1 }, true],
      [{ sourceIp: '192.0.2.250', limit: 1000 }, true],
      [{ sourceIp: '192.0.2.250', limit: 1001 }, false],
      [{ sourceIp: '192.0.2.250', limit: 0 }, false],
    ]);
  });

  it('sends only the filters that were given and maps the operational JSON shape', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(sessionsReply(1)) });
    const result = await runAction('listActiveSessions', ctx, { sourceIp: '192.0.2.250' });
    expect(sentBodies(ctx)).toEqual([
      '<get-flow-session-information><source-prefix>192.0.2.250</source-prefix></get-flow-session-information>',
    ]);
    expect(result).toEqual({
      count: 1,
      reportedCount: '1',
      truncated: false,
      sessions: [
        {
          sessionId: '1000',
          policy: 'SOAR-BLOCK-IP/5',
          source: { address: '192.0.2.250', port: '51000' },
          destination: { address: '198.51.100.9', port: '443' },
        },
      ],
    });
  });

  it('sends both filters when both were given', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(sessionsReply(0)) });
    await runAction('listActiveSessions', ctx, {
      sourceIp: '192.0.2.250',
      destinationIp: '198.51.100.9',
    });
    expect(sentBodies(ctx)[0]).toBe(
      '<get-flow-session-information><source-prefix>192.0.2.250</source-prefix>' +
        '<destination-prefix>198.51.100.9</destination-prefix></get-flow-session-information>'
    );
  });

  it('returns an empty list rather than an error when nothing matched', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(sessionsReply(0)) });
    const result = await runAction('listActiveSessions', ctx, { sourceIp: '192.0.2.250' });
    expect(result).toMatchObject({ count: 0, truncated: false, sessions: [] });
  });

  it('cuts the answer at the limit and says it did', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(sessionsReply(3)) });
    const result = await runAction('listActiveSessions', ctx, {
      sourceIp: '192.0.2.250',
      limit: 2,
    });
    expect(result).toMatchObject({ count: 2, truncated: true, reportedCount: '3' });
  });
});

describe('clearSession input rules', () => {
  it('always refuses a prefix that covers every address, whatever the settings say', () => {
    expectInputs('clearSession', [
      [{ ipAddress: '192.0.2.250' }, true],
      [{ ipAddress: '192.0.2.0/24' }, true],
      [{ ipAddress: '0.0.0.0/0' }, false],
      [{ ipAddress: '::/0' }, false],
      [{ ipAddress: '192.0.2.250', direction: 'both' }, true],
      [{ ipAddress: '192.0.2.250', direction: 'sideways' }, false],
      [{ ipAddress: '192.0.2.250', extra: 1 }, false],
    ]);
  });
});

describe('clearSession', () => {
  it('clears the source side in one request and reports the count the device gave', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(clearReply(2)) });
    const result = await runAction('clearSession', ctx, { ipAddress: '192.0.2.250' });
    expect(sentBodies(ctx)).toEqual([
      '<clear-flow-session><source-prefix>192.0.2.250</source-prefix></clear-flow-session>',
    ]);
    expect(result).toEqual({
      results: [{ direction: 'source', status: 'cleared', sessionsCleared: 2, message: undefined }],
      sessionsCleared: 2,
      complete: true,
    });
  });

  it('succeeds and reports zero when the address had no live session', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(clearReply(0)) });
    const result = await runAction('clearSession', ctx, { ipAddress: '192.0.2.250' });
    expect(result).toMatchObject({ sessionsCleared: 0, complete: true });
  });

  it('sends two sequential requests for both sides, source first', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(clearReply(1)) });
    const result = await runAction('clearSession', ctx, {
      ipAddress: '192.0.2.250',
      direction: 'both',
    });
    expect(sentBodies(ctx)).toEqual([
      '<clear-flow-session><source-prefix>192.0.2.250</source-prefix></clear-flow-session>',
      '<clear-flow-session><destination-prefix>192.0.2.250</destination-prefix></clear-flow-session>',
    ]);
    expect(result).toMatchObject({ sessionsCleared: 2, complete: true });
  });

  it('stops at the source side when it fails, leaving the destination side untouched', async () => {
    const request = jest.fn().mockRejectedValueOnce(httpError(500, 'device busy'));
    const ctx = mockCtx({ request });
    await expect(
      runAction('clearSession', ctx, { ipAddress: '192.0.2.250', direction: 'both' })
    ).rejects.toThrow('Request failed with status code 500');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('names both outcomes when the destination side fails after the source side worked', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(clearReply(2))
      .mockRejectedValueOnce(httpError(500, 'device busy'));
    await expect(
      runAction('clearSession', mockCtx({ request }), {
        ipAddress: '192.0.2.250',
        direction: 'both',
      })
    ).rejects.toThrow(
      'the source side was cleared for 192.0.2.250 but the destination side was refused'
    );
  });

  it('throws when the device does not report how many sessions it cleared', async () => {
    const request = jest.fn().mockResolvedValue(xmlReply('<clear-flow-session-information/>'));
    await expect(
      runAction('clearSession', mockCtx({ request }), { ipAddress: '192.0.2.250' })
    ).rejects.toThrow(
      'the device did not report how many sessions it cleared (no cleared-flow-session-count in its answer), so the source side is not reported as cleared. Sent: clear-flow-session source-prefix 192.0.2.250.'
    );
  });

  it('names both outcomes when the destination side is not confirmed after the source side worked', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(clearReply(2))
      .mockResolvedValueOnce(xmlReply('<clear-flow-session-information/>'));
    await expect(
      runAction('clearSession', mockCtx({ request }), {
        ipAddress: '192.0.2.250',
        direction: 'both',
      })
    ).rejects.toThrow(
      'the source side was cleared for 192.0.2.250 but the destination side was refused or not confirmed'
    );
  });

  it('keeps the HTTP response of the failed side on the error it throws', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(clearReply(2))
      .mockRejectedValueOnce(httpError(500, 'device busy'));
    await expect(
      runAction('clearSession', mockCtx({ request }), {
        ipAddress: '192.0.2.250',
        direction: 'both',
      })
    ).rejects.toMatchObject({
      response: { status: 500 },
    });
  });

  it('refuses a prefix broader than a /24 before any request, by default', async () => {
    const request = jest.fn();
    await expect(
      runAction('clearSession', mockCtx({ request }), { ipAddress: '192.0.2.0/23' })
    ).rejects.toThrow('is broader than /24');
    expect(request).not.toHaveBeenCalled();
  });

  it('accepts a /24 exactly', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(clearReply(1)) });
    await expect(
      runAction('clearSession', ctx, { ipAddress: '192.0.2.0/24' })
    ).resolves.toMatchObject({ complete: true });
  });

  it('uses the IPv6 scale for an IPv6 prefix', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(clearReply(1)) });
    await expect(
      runAction('clearSession', ctx, { ipAddress: '2001:db8::/120' })
    ).resolves.toMatchObject({ complete: true });
    await expect(
      runAction('clearSession', mockCtx({ request: jest.fn() }), { ipAddress: '2001:db8::/119' })
    ).rejects.toThrow('is broader than /120');
  });

  it('allows a broad prefix only when the connector settings say so', async () => {
    const ctx = mockCtx({
      config: { broadSessionClear: 'allow' },
      request: jest.fn().mockResolvedValue(clearReply(9)),
    });
    const result = await runAction('clearSession', ctx, { ipAddress: '192.0.2.0/16' });
    expect(result).toMatchObject({ sessionsCleared: 9 });
  });

  it('fails when the device refuses the clear with HTTP 200 and an error element', async () => {
    const request = jest
      .fn()
      .mockResolvedValue(
        xmlReply(
          '<rpc-reply xmlns:xnm="x"><xnm:error><message>permission denied</message></xnm:error></rpc-reply>'
        )
      );
    await expect(
      runAction('clearSession', mockCtx({ request }), { ipAddress: '192.0.2.250' })
    ).rejects.toThrow('Juniper SRX clearSession was refused by the device: permission denied');
  });
});
