/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { lookup } from 'dns/promises';
import { createServer, globalAgent, request } from 'http';
import type { IncomingMessage, Server, ServerResponse } from 'http';
import { createServer as createTcpServer } from 'net';
import type { AddressInfo, Socket } from 'net';
import { startNetworkGuard } from './network_guard';
import type { NetworkGuard } from './network_guard';

jest.mock('dns/promises', () => {
  const actual = jest.requireActual('dns/promises');
  return { ...actual, lookup: jest.fn(actual.lookup) };
});

describe('startNetworkGuard', () => {
  let guard: NetworkGuard | undefined;
  let target: Server;
  let targetPort: number;
  let targetRequests: string[];
  let targetConnections: number;
  let respond: (req: IncomingMessage, res: ServerResponse) => void;
  const onDenial = jest.fn();

  const allowAll = [{ allow: true }];
  const denyLoopback = [
    { allow: false, host: '127.0.0.1' },
    { allow: false, host: '::1' },
    ...allowAll,
  ];

  beforeEach(async () => {
    onDenial.mockClear();
    targetRequests = [];
    targetConnections = 0;
    respond = (_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('hello');
    target = createServer((req, res) => {
      targetRequests.push(`${req.method} ${req.url} host=${req.headers.host}`);
      respond(req, res);
    });
    target.on('connection', () => targetConnections++);
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    targetPort = (target.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await guard?.close();
    guard = undefined;
    target.closeAllConnections();
    await new Promise<void>((resolve) => target.close(() => resolve()));
  });

  const start = async (rules: Array<{ allow: boolean; host?: string; protocol?: string }>) => {
    guard = await startNetworkGuard({
      rules,
      onDenial,
      connectTimeout: 1000,
      logger: loggerMock.create(),
    });
    return guard;
  };

  const sendConnect = (
    guardPort: number,
    path: string
  ): Promise<{ status?: number; socket: Socket }> =>
    new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: guardPort, method: 'CONNECT', path });
      req.once('connect', (res, socket) => resolve({ status: res.statusCode, socket }));
      req.once('error', reject);
      req.end();
    });

  const proxiedGet = (guardPort: number, url: string): Promise<{ status?: number; body: string }> =>
    new Promise((resolve, reject) => {
      const { host } = new URL(url);
      const req = request(
        { host: '127.0.0.1', port: guardPort, method: 'GET', path: url, headers: { host } },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body }));
          res.on('error', reject);
        }
      );
      req.on('error', reject);
      req.end();
    });

  describe('tunnels', () => {
    it('refuses a name that resolves to a denied address', async () => {
      const { port } = await start(denyLoopback);

      const { status, socket } = await sendConnect(port, `localhost:${targetPort}`);
      socket.destroy();

      expect(status).toBe(403);
      expect(onDenial).toHaveBeenCalledWith(`localhost:${targetPort}`);
    });

    it('refuses a denied IP literal', async () => {
      const { port } = await start(denyLoopback);

      const { status, socket } = await sendConnect(port, `127.0.0.1:${targetPort}`);
      socket.destroy();

      expect(status).toBe(403);
    });

    it('tunnels to a name whose addresses are all allowed', async () => {
      const { port } = await start(allowAll);

      const { status, socket } = await sendConnect(port, `localhost:${targetPort}`);
      socket.destroy();

      expect(status).toBe(200);
      expect(onDenial).not.toHaveBeenCalled();
    });

    it('refuses an address that is not allowed for every protocol a tunnel can carry', async () => {
      const { port } = await start([
        { allow: true, host: '127.0.0.1', protocol: 'https:' },
        { allow: false, host: '127.0.0.1' },
        ...allowAll,
      ]);

      const { status, socket } = await sendConnect(port, `127.0.0.1:${targetPort}`);
      socket.destroy();

      expect(status).toBe(403);
    });

    it('refuses an address that is denied for https when no rule names the WebSocket protocols', async () => {
      const { port } = await start([
        { allow: false, host: '127.0.0.1', protocol: 'https:' },
        ...allowAll,
      ]);

      const { status, socket } = await sendConnect(port, `localhost:${targetPort}`);
      socket.destroy();

      expect(status).toBe(403);
    });

    it('refuses the hexadecimal IPv4-mapped IPv6 form of a denied address', async () => {
      const { port } = await start(denyLoopback);

      const { status, socket } = await sendConnect(port, `[::ffff:7f00:1]:${targetPort}`);
      socket.destroy();

      expect(status).toBe(403);
    });

    it('answers 400 to a target without a port', async () => {
      const { port } = await start(allowAll);

      const { status, socket } = await sendConnect(port, 'localhost');
      socket.destroy();

      expect(status).toBe(400);
    });
  });

  describe('plain http', () => {
    it('forwards a request to an allowed target', async () => {
      const { port } = await start(allowAll);

      const response = await proxiedGet(port, `http://localhost:${targetPort}/some/path?a=1`);

      expect(response).toEqual({ status: 200, body: 'hello' });
      expect(targetRequests).toEqual([`GET /some/path?a=1 host=localhost:${targetPort}`]);
    });

    it('refuses a name that resolves to a denied address', async () => {
      const { port } = await start(denyLoopback);

      const response = await proxiedGet(port, `http://localhost:${targetPort}/`);

      expect(response.status).toBe(403);
      expect(targetRequests).toEqual([]);
      expect(onDenial).toHaveBeenCalledWith(`localhost:${targetPort}`);
    });

    it('refuses an address that is allowed for https only', async () => {
      const { port } = await start([
        { allow: true, host: '127.0.0.1', protocol: 'https:' },
        { allow: false, host: '127.0.0.1' },
        ...allowAll,
      ]);

      const response = await proxiedGet(port, `http://127.0.0.1:${targetPort}/`);

      expect(response.status).toBe(403);
      expect(targetRequests).toEqual([]);
    });

    it('answers 502 when a name does not resolve', async () => {
      const { port } = await start(allowAll);

      const response = await proxiedGet(port, 'http://does-not-exist.invalid/');

      expect(response.status).toBe(502);
      expect(onDenial).not.toHaveBeenCalled();
    });

    it('answers 400 to a request that is not an absolute http URL', async () => {
      const { port } = await start(allowAll);

      const response = await new Promise<number | undefined>((resolve, reject) => {
        request({ host: '127.0.0.1', port, path: '/not-a-proxy-request' }, (res) =>
          resolve(res.statusCode)
        )
          .on('error', reject)
          .end();
      });

      expect(response).toBe(400);
    });

    it('does not put forwarded connections in the process-wide agent', async () => {
      const { port } = await start(allowAll);

      await proxiedGet(port, `http://localhost:${targetPort}/`);

      const pooled = [...Object.keys(globalAgent.sockets), ...Object.keys(globalAgent.freeSockets)];
      expect(pooled.filter((name) => name.startsWith(`localhost:${targetPort}:`))).toEqual([]);
    });

    it('cuts the response short when the target cuts its response short', async () => {
      respond = (_req, res) => {
        res.writeHead(200, { 'content-length': '100' });
        res.write('partial', () => res.socket?.destroy());
      };
      const { port } = await start(allowAll);

      await expect(proxiedGet(port, `http://localhost:${targetPort}/`)).rejects.toThrow();
    });

    it('answers 502 when the target answers with a status code that cannot be relayed', async () => {
      const raw = createTcpServer((socket) => {
        socket.on('error', () => {});
        socket.once('data', () => socket.end('HTTP/1.1 099 X\r\nContent-Length: 0\r\n\r\n'));
      });
      await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve));
      const { port } = await start(allowAll);

      try {
        const response = await proxiedGet(
          port,
          `http://127.0.0.1:${(raw.address() as AddressInfo).port}/`
        );

        expect(response.status).toBe(502);
      } finally {
        await new Promise<void>((resolve) => raw.close(() => resolve()));
      }
    });

    it('does not connect to the target when the guard closes while the name is resolved', async () => {
      const started = await start(allowAll);
      let finishLookup = () => {};
      const lookupStarted = new Promise<void>((resolve) => {
        (lookup as unknown as jest.Mock).mockImplementationOnce(
          () =>
            new Promise((finish) => {
              finishLookup = () => finish([{ address: '127.0.0.1', family: 4 }]);
              resolve();
            })
        );
      });

      const pending = proxiedGet(started.port, `http://localhost:${targetPort}/`).catch(() => {});
      await lookupStarted;
      await started.close();
      guard = undefined;
      finishLookup();
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(targetConnections).toBe(0);
    });
  });
});
