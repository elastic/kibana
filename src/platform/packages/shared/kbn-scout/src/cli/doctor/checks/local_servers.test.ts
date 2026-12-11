/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Net from 'net';
import { hasIpv6Loopback } from '@kbn/es';
import { localServerChecks } from './local_servers';
import { tryExec } from '../utils';

jest.mock('net');
jest.mock('@kbn/es', () => ({
  ...jest.requireActual('@kbn/es'),
  hasIpv6Loopback: jest.fn(),
}));
jest.mock('../utils', () => ({
  ...jest.requireActual('../utils'),
  tryExec: jest.fn(),
  getScoutServerPids: jest.fn().mockResolvedValue([]),
}));

const createServerMock = Net.createServer as jest.MockedFunction<typeof Net.createServer>;
const hasIpv6LoopbackMock = hasIpv6Loopback as jest.MockedFunction<typeof hasIpv6Loopback>;
const tryExecMock = tryExec as jest.MockedFunction<typeof tryExec>;

/** A Net server that binds every host except the ones named, recording what was tried */
const mockBinds = (unbindable: string[]) => {
  const attempted: string[] = [];
  createServerMock.mockImplementation(() => {
    const handlers: Record<string, () => void> = {};
    const server = {
      once: (event: string, handler: () => void) => {
        handlers[event] = handler;
        return server;
      },
      close: (done: () => void) => done(),
      listen: (_port: number, host: string) => {
        attempted.push(host);
        process.nextTick(() =>
          unbindable.includes(host) ? handlers.error?.() : handlers.listening?.()
        );
        return server;
      },
    };
    return server as unknown as Net.Server;
  });
  return attempted;
};

const kibanaPortCheck = localServerChecks[0];

beforeEach(() => {
  createServerMock.mockReset();
  hasIpv6LoopbackMock.mockReset();
  // no process is listening, so the check falls back to probing the port itself
  tryExecMock.mockReset().mockResolvedValue(undefined);
});

describe('port checks without a listening process', () => {
  it('reports the port as free when both loopbacks bind', async () => {
    const attempted = mockBinds([]);
    hasIpv6LoopbackMock.mockReturnValue(true);

    const result = await kibanaPortCheck.run();

    expect(result?.status).toBe('pass');
    expect(attempted).toEqual(expect.arrayContaining(['127.0.0.1', '::1']));
  });

  it('does not probe ::1 on a host that has no IPv6 loopback', async () => {
    const attempted = mockBinds(['::1']);
    hasIpv6LoopbackMock.mockReturnValue(false);

    const result = await kibanaPortCheck.run();

    // without the guard, the unbindable ::1 would make a free port look used
    expect(result?.status).toBe('pass');
    expect(attempted).toEqual(['127.0.0.1']);
  });

  it('still reports the port as used when the IPv4 loopback is taken', async () => {
    mockBinds(['127.0.0.1']);
    hasIpv6LoopbackMock.mockReturnValue(false);

    const result = await kibanaPortCheck.run();

    expect(result?.status).toBe('fail');
  });
});
