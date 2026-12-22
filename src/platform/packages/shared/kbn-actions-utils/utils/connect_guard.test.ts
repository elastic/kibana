/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createServer as createHttpServer, globalAgent, request } from 'http';
import type { Server } from 'http';
import { connect, createServer as createTcpServer } from 'net';
import type { AddressInfo, Socket } from 'net';
import type { Logger } from '@kbn/logging';
import type { ConnectGuard } from './connect_guard';
import { startConnectGuard } from './connect_guard';

const makeLogger = () => {
  const warn = jest.fn();
  return {
    logger: { warn, info: jest.fn(), debug: jest.fn(), error: jest.fn() } as unknown as Logger,
    warn,
  };
};

const sendConnect = (
  guardPort: number,
  target: string
): Promise<{ statusCode: number | undefined; socket: Socket }> =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: guardPort, method: 'CONNECT', path: target });
    req.once('connect', (res, socket) => resolve({ statusCode: res.statusCode, socket }));
    req.once('error', reject);
    req.end();
  });

describe('startConnectGuard', () => {
  let echoServer: ReturnType<typeof createTcpServer>;
  let echoPort: number;
  let echoConnections: number;
  let guard: ConnectGuard | undefined;
  const openSockets: Socket[] = [];

  beforeEach(async () => {
    echoConnections = 0;
    echoServer = createTcpServer((socket) => {
      echoConnections++;
      openSockets.push(socket);
      socket.on('error', () => undefined);
      socket.pipe(socket);
    });
    await new Promise<void>((resolve) => echoServer.listen(0, '127.0.0.1', resolve));
    echoPort = (echoServer.address() as AddressInfo).port;
  });

  afterEach(async () => {
    openSockets.splice(0).forEach((socket) => socket.destroy());
    await guard?.close();
    guard = undefined;
    await new Promise<void>((resolve) => echoServer.close(() => resolve()));
  });

  const start = async (getDenialReason: (hostname: string, port: number) => string | undefined) => {
    const { logger, warn } = makeLogger();
    guard = await startConnectGuard({ getDenialReason, connectTimeout: 1000, logger });
    return { guard, warn };
  };

  it('tunnels to an allowed target', async () => {
    const getDenialReason = jest.fn().mockReturnValue(undefined);
    const { guard: started } = await start(getDenialReason);

    const { statusCode, socket } = await sendConnect(started.port, `127.0.0.1:${echoPort}`);
    openSockets.push(socket);
    expect(statusCode).toBe(200);
    expect(getDenialReason).toHaveBeenCalledWith('127.0.0.1', echoPort);

    const echoed = await new Promise<string>((resolve) => {
      socket.once('data', (data) => resolve(data.toString()));
      socket.write('ping');
    });
    expect(echoed).toBe('ping');
  });

  it('refuses a target the policy denies without opening a socket to it', async () => {
    const { guard: started, warn } = await start(() => 'target is not on the allowed hosts list');

    const { statusCode, socket } = await sendConnect(started.port, `127.0.0.1:${echoPort}`);
    openSockets.push(socket);

    expect(statusCode).toBe(403);
    expect(echoConnections).toBe(0);
    expect(started.getLastDenial()).toBe('target is not on the allowed hosts list');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`127.0.0.1:${echoPort}`));
  });

  it('applies the policy to the host and port it was asked for', async () => {
    const getDenialReason = jest.fn().mockReturnValue('denied');
    const { guard: started } = await start(getDenialReason);

    const { socket } = await sendConnect(started.port, '[::1]:1522');
    openSockets.push(socket);
    const second = await sendConnect(started.port, 'db.example.com:1521');
    openSockets.push(second.socket);

    expect(getDenialReason).toHaveBeenNthCalledWith(1, '::1', 1522);
    expect(getDenialReason).toHaveBeenNthCalledWith(2, 'db.example.com', 1521);
  });

  it.each([
    'db.example.com',
    'db.example.com:0',
    'db.example.com:99999',
    'db.example.com:abc',
    ':1521',
  ])('rejects the malformed target %s without consulting the policy', async (target) => {
    const getDenialReason = jest.fn();
    const { guard: started } = await start(getDenialReason);

    const { statusCode, socket } = await sendConnect(started.port, target);
    openSockets.push(socket);

    expect(statusCode).toBe(400);
    expect(getDenialReason).not.toHaveBeenCalled();
  });

  it('answers 502 when an allowed target cannot be reached', async () => {
    const { guard: started } = await start(() => undefined);
    const unused = createTcpServer();
    await new Promise<void>((resolve) => unused.listen(0, '127.0.0.1', resolve));
    const closedPort = (unused.address() as AddressInfo).port;
    await new Promise<void>((resolve) => unused.close(() => resolve()));

    const { statusCode, socket } = await sendConnect(started.port, `127.0.0.1:${closedPort}`);
    openSockets.push(socket);

    expect(statusCode).toBe(502);
    expect(started.getLastUpstreamError()).toMatchObject({ code: 'ECONNREFUSED' });
    expect(started.getLastDenial()).toBeUndefined();
  });

  it('answers 405 to anything but CONNECT', async () => {
    const { guard: started } = await start(() => undefined);

    const statusCode = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: started.port, method: 'GET', path: '/' },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.once('error', reject);
      req.end();
    });

    expect(statusCode).toBe(405);
  });

  it('drops a client that has sent only part of its CONNECT request when closed', async () => {
    const { guard: started } = await start(() => undefined);
    const partial = connect({ host: '127.0.0.1', port: started.port });
    openSockets.push(partial);
    partial.on('error', () => undefined);
    await new Promise<void>((resolve) => partial.once('connect', () => resolve()));
    partial.write(`CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: guard\r\n`);
    // A request the server has seen only part of must not hold shutdown until the HTTP header timeout.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const dropped = new Promise<void>((resolve) => partial.once('close', () => resolve()));

    await started.close();
    guard = undefined;
    await dropped;

    expect(echoConnections).toBe(0);
  });

  it('stops listening and drops open tunnels when closed', async () => {
    const { guard: started } = await start(() => undefined);
    const { socket } = await sendConnect(started.port, `127.0.0.1:${echoPort}`);
    openSockets.push(socket);
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));

    await started.close();
    guard = undefined;
    await closed;

    await expect(
      new Promise<void>((resolve, reject) => {
        const attempt = connect({ host: '127.0.0.1', port: started.port });
        attempt.once('connect', () => {
          attempt.destroy();
          resolve();
        });
        attempt.once('error', reject);
      })
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});

describe('startConnectGuard with address checks', () => {
  let guard: ConnectGuard | undefined;
  let target: Server;
  let targetPort: number;
  let targetRequests: string[];

  beforeEach(async () => {
    targetRequests = [];
    target = createHttpServer((req, res) => {
      targetRequests.push(`${req.method} ${req.url} host=${req.headers.host}`);
      res.writeHead(200, { 'content-type': 'text/plain' }).end('hello');
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    targetPort = (target.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await guard?.close();
    guard = undefined;
    await new Promise<void>((resolve) => target.close(() => resolve()));
  });

  const onDenial = jest.fn();

  const start = async (
    getAddressDenialReason: (address: string, port: number) => string | undefined
  ) => {
    onDenial.mockClear();
    guard = await startConnectGuard({
      getDenialReason: () => undefined,
      getAddressDenialReason,
      onDenial,
      forwardHttp: true,
      connectTimeout: 1000,
      logger: makeLogger().logger,
    });
    return guard;
  };

  const proxiedGet = (guardPort: number, url: string): Promise<{ status?: number; body: string }> =>
    new Promise((resolve, reject) => {
      const { host } = new URL(url);
      const req = request(
        { host: '127.0.0.1', port: guardPort, method: 'GET', path: url, headers: { host } },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        }
      );
      req.on('error', reject);
      req.end();
    });

  it('refuses a name that resolves to a denied address', async () => {
    const started = await start((address) => (address === '127.0.0.1' ? 'denied' : undefined));

    const { statusCode, socket } = await sendConnect(started.port, `localhost:${targetPort}`);
    socket.destroy();

    expect(statusCode).toBe(403);
    expect(started.getLastDenial()).toBe('denied');
    expect(onDenial).toHaveBeenCalledWith('localhost', targetPort, 'denied');
  });

  it('checks the resolved address of an IP literal', async () => {
    const checked = jest.fn().mockReturnValue('denied');
    const started = await start(checked);

    const { statusCode, socket } = await sendConnect(started.port, `127.0.0.1:${targetPort}`);
    socket.destroy();

    expect(statusCode).toBe(403);
    expect(checked).toHaveBeenCalledWith('127.0.0.1', targetPort);
  });

  it('tunnels to a name whose addresses are all allowed', async () => {
    const started = await start(() => undefined);

    const { statusCode, socket } = await sendConnect(started.port, `localhost:${targetPort}`);
    socket.destroy();

    expect(statusCode).toBe(200);
  });

  it('forwards a plain http request to an allowed target', async () => {
    const started = await start(() => undefined);

    const response = await proxiedGet(started.port, `http://localhost:${targetPort}/some/path?a=1`);

    expect(response).toEqual({ status: 200, body: 'hello' });
    expect(targetRequests).toEqual([`GET /some/path?a=1 host=localhost:${targetPort}`]);
  });

  it('does not put forwarded connections in the process-wide agent', async () => {
    const started = await start(() => undefined);

    await proxiedGet(started.port, `http://localhost:${targetPort}/`);

    const pooled = [...Object.keys(globalAgent.sockets), ...Object.keys(globalAgent.freeSockets)];
    expect(pooled.filter((name) => name.startsWith(`localhost:${targetPort}:`))).toEqual([]);
  });

  it('refuses a plain http request to a name that resolves to a denied address', async () => {
    const started = await start(() => 'denied');

    const response = await proxiedGet(started.port, `http://localhost:${targetPort}/`);

    expect(response.status).toBe(403);
    expect(targetRequests).toEqual([]);
  });

  it('answers 502 when a name does not resolve', async () => {
    const started = await start(() => undefined);

    const response = await proxiedGet(started.port, 'http://does-not-exist.invalid/');

    expect(response.status).toBe(502);
  });
});
