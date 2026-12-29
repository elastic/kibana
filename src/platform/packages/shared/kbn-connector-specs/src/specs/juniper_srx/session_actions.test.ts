/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expectInputs, mockCtx, runAction, sentBodies, xmlReply } from './test_helpers';

const NS = 'xmlns="http://xml.juniper.net/junos/23.2R0/junos-flow"';

describe('listActiveSessions', () => {
  it('sends the filters and returns each session with its endpoints', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<flow-session-information ${NS}><flow-session><session-identifier>101</session-identifier><policy>trust/untrust/allow-web</policy><flow-information><source-address>192.0.2.10</source-address><source-port>50000</source-port><destination-address>198.51.100.5</destination-address><destination-port>443</destination-port></flow-information><flow-information><source-address>198.51.100.5</source-address></flow-information></flow-session><flow-session><session-identifier>102</session-identifier></flow-session><displayed-session-count>2</displayed-session-count></flow-session-information>`
          )
        ),
    });
    const result = await runAction('listActiveSessions', ctx, {
      sourceIp: '192.0.2.0/24',
      limit: 1,
    });
    expect(sentBodies(ctx)).toEqual([
      '<get-flow-session-information><source-prefix>192.0.2.0/24</source-prefix></get-flow-session-information>',
    ]);
    expect(result).toEqual({
      count: 1,
      reportedCount: '2',
      truncated: true,
      sessions: [
        {
          sessionId: '101',
          policy: 'trust/untrust/allow-web',
          source: { address: '192.0.2.10', port: '50000' },
          destination: { address: '198.51.100.5', port: '443' },
        },
      ],
    });
  });

  it('needs at least one filter and bounds the limit', () => {
    expectInputs('listActiveSessions', [
      [{}, false],
      [{ destinationIp: '198.51.100.5' }, true],
      [{ sourceIp: '192.0.2.1', limit: 1000 }, true],
      [{ sourceIp: '192.0.2.1', limit: 1001 }, false],
      [{ sourceIp: '0.0.0.0/0' }, false],
      [{ destinationIp: '::/0' }, false],
      [{ sourceIp: '10.0.0.0/8' }, true],
    ]);
  });
});

describe('clearSession', () => {
  it('sends one clear for the chosen side and returns the count', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<clear-flow-session-information ${NS}><cleared-flow-session-count>3</cleared-flow-session-count></clear-flow-session-information>`
          )
        ),
    });
    await expect(
      runAction('clearSession', ctx, { ipAddress: '192.0.2.10', direction: 'destination' })
    ).resolves.toEqual({ direction: 'destination', sessionsCleared: 3, warnings: [] });
    expect(sentBodies(ctx)).toEqual([
      '<clear-flow-session><destination-prefix>192.0.2.10</destination-prefix></clear-flow-session>',
    ]);
  });

  it('refuses a prefix broader than /24 unless the settings allow it', async () => {
    const ctx = mockCtx();
    await expect(runAction('clearSession', ctx, { ipAddress: '10.0.0.0/16' })).rejects.toThrow(
      'broader than /24'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
    const allowed = mockCtx({
      config: { broadSessionClear: 'allow' },
      request: jest.fn().mockResolvedValue(xmlReply('<clear-flow-session-information/>')),
    });
    await expect(
      runAction('clearSession', allowed, { ipAddress: '10.0.0.0/16' })
    ).resolves.toMatchObject({
      sessionsCleared: undefined,
    });
  });

  it('refuses /0 and the removed both direction', () => {
    expectInputs('clearSession', [
      [{ ipAddress: '0.0.0.0/0' }, false],
      [{ ipAddress: '::/0' }, false],
      [{ ipAddress: '192.0.2.1', direction: 'both' }, false],
      [{ ipAddress: '192.0.2.1', direction: 'source' }, true],
    ]);
  });
});
